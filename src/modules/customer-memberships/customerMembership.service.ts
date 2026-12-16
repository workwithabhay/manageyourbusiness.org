import mongoose, { Types } from 'mongoose';
import {
  CustomerMembershipModel,
  ICustomerMembership,
  IPlanSnapshot,
  IMembershipCustomChargeItem,
  IMembershipBillingPeriod
} from './customerMembership.model';
import { CustomerModel } from '../customers/customer.model';
import { BranchModel } from '../branches/branch.model';
import { MembershipPlanModel } from '../membership-plans/membershipPlan.model';
import { CustomChargeModel } from '../custom-charges/customCharge.model';
import { InvoiceService } from '../invoices/invoice.service';
import { PricingCalculationService } from './pricingCalculation.service';
import { DateArithmetic } from '../../shared/utils/dateArithmetic';
import { NotificationService } from '../notifications/notification.service';
import { ManualUpiService } from '../payments/manualUpi.service';
import {
  NotificationCategory,
  NotificationPriority
} from '../notifications/notification.enums';
import { TenantRole } from '../../shared/enums/roles.enum';
import {
  CreateCustomerMembershipInput,
  RenewMembershipInput,
  HoldMembershipInput,
  CancelMembershipInput,
  ListMembershipsQueryInput
} from './customerMembership.validation';
import { CustomerMembershipStatus } from '../../shared/enums/customerMembership.enum';
import { PlanStatus, PlanDurationUnit, BillingInterval } from '../../shared/enums/membershipPlan.enum';
import { CustomChargeStatus, CustomChargeType } from '../../shared/enums/customCharge.enum';
import { InvoiceLineItemType } from '../../shared/enums/invoice.enum';
import { InvoiceModel } from '../invoices/invoice.model';
import { CustomerStatus } from '../../shared/enums/customerStatus.enum';
import { NotFoundError, ConflictError, ValidationError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';

export class CustomerMembershipService {
  /**
   * Helper to generate unique membership numbers
   */
  private static generateMembershipNumber(customerCode: string): string {
    const randomHex = Math.floor(100000 + Math.random() * 900000).toString();
    return `MEM-${customerCode}-${randomHex}`;
  }

  /**
   * Create a customer membership with atomic invoice generation and overlap validation
   */
  public static async createMembership(
    tenantId: string | Types.ObjectId,
    userId: Types.ObjectId,
    input: CreateCustomerMembershipInput
  ): Promise<{ membership: ICustomerMembership; invoice: any }> {
    const tId = new Types.ObjectId(tenantId.toString());

    // Check idempotency if provided
    if (input.idempotencyKey) {
      const existing = await CustomerMembershipModel.findOne({
        tenantId: tId,
        idempotencyKey: input.idempotencyKey
      });
      if (existing) {
        const invoice = await InvoiceService.listInvoices(tId, {
          membershipId: existing._id.toString(),
          limit: 1,
          page: 1
        });
        return { membership: existing, invoice: invoice.invoices[0] };
      }
    }

    const session = await mongoose.startSession();
    let result: { membership: ICustomerMembership; invoice: any } | undefined;

    try {
      await session.withTransaction(async () => {
        // 1. Validate Customer
        const customer = await CustomerModel.findOne({
          _id: new Types.ObjectId(input.customerId),
          tenantId: tId
        });

        if (!customer) {
          throw new NotFoundError('Customer not found.', ErrorCodes.CUSTOMER_NOT_FOUND);
        }
        if (customer.status !== CustomerStatus.ACTIVE) {
          throw new ValidationError(`Cannot create membership for customer with status '${customer.status}'.`);
        }

        // 2. Validate Branch
        const branch = await BranchModel.findOne({
          _id: new Types.ObjectId(input.branchId),
          tenantId: tId
        });

        if (!branch) {
          throw new NotFoundError('Branch not found.', ErrorCodes.RESOURCE_NOT_FOUND);
        }

        // 3. Validate Membership Plan
        const plan = await MembershipPlanModel.findOne({
          _id: new Types.ObjectId(input.planId),
          tenantId: tId
        });

        if (!plan) {
          throw new NotFoundError('Membership plan not found.', ErrorCodes.PLAN_NOT_FOUND);
        }
        if (plan.status !== PlanStatus.ACTIVE) {
          throw new ValidationError('Selected membership plan is not active.');
        }

        // Check if plan is branch-restricted
        if (
          plan.applicableBranchIds &&
          plan.applicableBranchIds.length > 0 &&
          !plan.applicableBranchIds.some((id) => id.equals(branch._id))
        ) {
          throw new ValidationError('This membership plan is not available at the selected branch.', {
            field: 'branchId'
          });
        }

        // 4. Validate Custom Charges
        const customChargeItems: IMembershipCustomChargeItem[] = [];
        if (input.customChargeIds && input.customChargeIds.length > 0) {
          const chargeObjectIds = input.customChargeIds.map((id) => new Types.ObjectId(id));
          const charges = await CustomChargeModel.find({
            _id: { $in: chargeObjectIds },
            tenantId: tId
          });

          if (charges.length !== chargeObjectIds.length) {
            throw new NotFoundError('One or more custom charges were not found.', ErrorCodes.CHARGE_NOT_FOUND);
          }

          for (const ch of charges) {
            if (ch.status !== CustomChargeStatus.ACTIVE) {
              throw new ValidationError(`Custom charge '${ch.name}' is inactive.`);
            }
            if (
              ch.applicableBranchIds &&
              ch.applicableBranchIds.length > 0 &&
              !ch.applicableBranchIds.some((id) => id.equals(branch._id))
            ) {
              throw new ValidationError(`Custom charge '${ch.name}' is not applicable to the selected branch.`, {
                field: 'customChargeIds'
              });
            }

            customChargeItems.push({
              chargeId: ch._id,
              name: ch.name,
              type: ch.type,
              amount: ch.amount,
              currency: ch.currency
            });
          }
        }

        // 5. Date Calculations & Overlap Detection
        const startDate = input.startDate ? new Date(input.startDate) : new Date();
        const endDate = DateArithmetic.addDuration(startDate, plan.duration, plan.durationUnit);
        const planCategory = plan.category || 'GENERAL';

        // 5b. Recurring Billing Periods Calculation
        const billingInterval = plan.billingInterval || BillingInterval.ONCE;
        const totalPeriods = DateArithmetic.calculateTotalPeriods(startDate, endDate, billingInterval);
        const firstPeriodEnd = DateArithmetic.calculateBillingPeriodEnd(startDate, billingInterval, endDate);
        const currentBillingPeriod: IMembershipBillingPeriod = {
          periodIndex: 1,
          totalPeriods,
          startDate,
          endDate: firstPeriodEnd
        };

        // Check for overlapping active or scheduled memberships for same customer, branch, and category
        const overlappingMembership = await CustomerMembershipModel.findOne({
          tenantId: tId,
          customerId: customer._id,
          branchId: branch._id,
          category: planCategory,
          status: { $in: [CustomerMembershipStatus.ACTIVE, CustomerMembershipStatus.SCHEDULED] },
          $or: [
            {
              startDate: { $lte: endDate },
              endDate: { $gte: startDate }
            }
          ]
        }).session(session);

        if (overlappingMembership) {
          throw new ConflictError(
            `Customer already has an active or scheduled membership (${overlappingMembership.membershipNumber}) covering this period.`,
            ErrorCodes.MEMBERSHIP_OVERLAP_CONFLICT
          );
        }

        // 6. Pricing Calculation
        const pricingResult = PricingCalculationService.calculate({
          basePrice: plan.price,
          customCharges: customChargeItems,
          discount: input.discount,
          currency: plan.currency
        });

        // 7. Determine initial status
        const now = new Date();
        const initialStatus =
          startDate.getTime() > now.getTime()
            ? CustomerMembershipStatus.SCHEDULED
            : CustomerMembershipStatus.ACTIVE;

        // 8. Build Plan Snapshot
        const planSnapshot: IPlanSnapshot = {
          name: plan.name,
          duration: plan.duration,
          durationUnit: plan.durationUnit,
          price: plan.price,
          currency: plan.currency,
          billingInterval,
          category: plan.category,
          includedBenefits: plan.includedBenefits
        };

        const membershipNumber = this.generateMembershipNumber(customer.customerCode);

        // 9. Create Membership Document
        const [membership] = await CustomerMembershipModel.create(
          [
            {
              tenantId: tId,
              customerId: customer._id,
              branchId: branch._id,
              planId: plan._id,
              planSnapshot,
              membershipNumber,
              category: planCategory,
              startDate,
              endDate,
              basePrice: plan.price,
              currency: plan.currency,
              billingInterval,
              currentBillingPeriod,
              discount: input.discount
                ? {
                    type: input.discount.type,
                    value: input.discount.value,
                    amount: pricingResult.discountAmount,
                    reason: input.discount.reason
                  }
                : undefined,
              customCharges: customChargeItems,
              totalAmount: pricingResult.totalAmount,
              status: initialStatus,
              idempotencyKey: input.idempotencyKey,
              createdBy: userId,
              updatedBy: userId
            }
          ],
          { session }
        );

        // 10. Generate Corresponding Invoice Line Items
        const lineItems = [
          {
            description: totalPeriods > 1
              ? `${plan.name} (Period 1/${totalPeriods})`
              : `${plan.name} (${plan.duration} ${plan.durationUnit})`,
            type: InvoiceLineItemType.PLAN,
            quantity: 1,
            unitPrice: plan.price,
            totalPrice: plan.price,
            currency: plan.currency
          },
          ...customChargeItems.map((charge) => ({
            description: charge.name,
            type: InvoiceLineItemType.CUSTOM_CHARGE,
            quantity: 1,
            unitPrice: charge.amount,
            totalPrice: charge.amount,
            currency: charge.currency
          }))
        ];

        const invoiceDueDate = DateArithmetic.calculateDueDate(startDate, 7);

        const invoice = await InvoiceService.createInvoice(
          tId,
          {
            customerId: customer._id,
            membershipId: membership._id,
            billingPeriod: currentBillingPeriod,
            issueDate: new Date(),
            dueDate: invoiceDueDate,
            lineItems,
            subtotal: pricingResult.subtotal,
            discountTotal: pricingResult.discountAmount,
            taxTotal: pricingResult.taxAmount,
            totalAmount: pricingResult.totalAmount,
            currency: plan.currency,
            idempotencyKey: input.idempotencyKey ? `INV-${input.idempotencyKey}` : undefined,
            createdBy: userId
          },
          session
        );

        result = { membership, invoice };
      });

      if (result) {
        const committed = result as { membership: ICustomerMembership; invoice: any };
        const { membership: m, invoice: inv } = committed;
        const amountStr = NotificationService.formatInrFromPaise(m.totalAmount);
        void NotificationService.trigger({
          tenantId: tId,
          branchId: m.branchId,
          category: NotificationCategory.MEMBERSHIP,
          eventType: 'MEMBERSHIP_ASSIGNED',
          priority: NotificationPriority.MEDIUM,
          title: `Membership Assigned: ${m.planSnapshot.name}`,
          message: `Membership ${m.membershipNumber} (${m.planSnapshot.name}, ${amountStr}) assigned with invoice ${inv.invoiceNumber}.`,
          actionUrl: '/memberships',
          entityType: 'Membership',
          entityId: m._id.toString(),
          idempotencyKey: `mem_assign_staff_${m._id.toString()}`,
          target: {
            type: 'TENANT_STAFF',
            roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER, TenantRole.RECEPTIONIST]
          }
        });
        void NotificationService.trigger({
          tenantId: tId,
          branchId: m.branchId,
          category: NotificationCategory.MEMBERSHIP,
          eventType: 'MEMBERSHIP_ASSIGNED',
          priority: NotificationPriority.MEDIUM,
          title: `Membership Activated: ${m.planSnapshot.name}`,
          message: `Your ${m.planSnapshot.name} membership (${m.membershipNumber}) is ${m.status.toLowerCase()}. Invoice ${inv.invoiceNumber} (${amountStr}) has been generated.`,
          actionUrl: '/memberships',
          entityType: 'Membership',
          entityId: m._id.toString(),
          idempotencyKey: `mem_assign_cust_${m._id.toString()}`,
          target: { type: 'CUSTOMER', customerId: m.customerId }
        });
        if (inv && inv.outstandingBalance > 0) {
          void ManualUpiService.autoTriggerForInvoice({
            tenantId: tId,
            branchId: m.branchId,
            invoiceId: inv._id,
            actorId: userId,
            isMembership: true
          });
        }
      }

      return result!;
    } catch (error: any) {
      if (input.idempotencyKey) {
        const existing = await CustomerMembershipModel.findOne({
          tenantId: tId,
          idempotencyKey: input.idempotencyKey
        });
        if (existing) {
          const invoice = await InvoiceService.listInvoices(tId, {
            membershipId: existing._id.toString(),
            limit: 1,
            page: 1
          });
          return { membership: existing, invoice: invoice.invoices[0] };
        }
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  /**
   * Renew an existing membership (idempotent, supports extending active or restarting expired)
   */
  public static async renewMembership(
    tenantId: string | Types.ObjectId,
    membershipId: string,
    userId: Types.ObjectId,
    input: RenewMembershipInput
  ): Promise<{ membership: ICustomerMembership; invoice: any }> {
    const tId = new Types.ObjectId(tenantId.toString());

    if (!Types.ObjectId.isValid(membershipId)) {
      throw new ValidationError('Invalid membership ID format.');
    }

    // Check idempotency if provided
    if (input.idempotencyKey) {
      const existing = await CustomerMembershipModel.findOne({
        tenantId: tId,
        idempotencyKey: input.idempotencyKey
      });
      if (existing) {
        const invoice = await InvoiceService.listInvoices(tId, {
          membershipId: existing._id.toString(),
          limit: 1,
          page: 1
        });
        return { membership: existing, invoice: invoice.invoices[0] };
      }
    }

    const session = await mongoose.startSession();
    let result: { membership: ICustomerMembership; invoice: any } | undefined;

    try {
      await session.withTransaction(async () => {
        const currentMembership = await CustomerMembershipModel.findOne({
          _id: new Types.ObjectId(membershipId),
          tenantId: tId
        }).session(session);

        if (!currentMembership) {
          throw new NotFoundError('Membership not found.', ErrorCodes.MEMBERSHIP_NOT_FOUND);
        }

        if (currentMembership.renewedToMembershipId) {
          throw new ConflictError('This membership has already been renewed.', ErrorCodes.RESOURCE_CONFLICT);
        }

        if (
          currentMembership.status !== CustomerMembershipStatus.ACTIVE &&
          currentMembership.status !== CustomerMembershipStatus.EXPIRED
        ) {
          throw new ValidationError(
            `Cannot renew membership with status '${currentMembership.status}'. Only ACTIVE or EXPIRED memberships can be renewed.`
          );
        }

        // Determine plan to use: either requested planId or previous planId
        const targetPlanId = input.planId
          ? new Types.ObjectId(input.planId)
          : currentMembership.planId;

        if (!targetPlanId) {
          throw new ValidationError('A membership plan must be specified for renewal.');
        }

        const plan = await MembershipPlanModel.findOne({
          _id: targetPlanId,
          tenantId: tId
        });

        if (!plan || plan.status !== PlanStatus.ACTIVE) {
          throw new ValidationError('Membership plan for renewal is inactive or not found.');
        }

        const now = new Date();
        let newStartDate: Date;

        if (currentMembership.status === CustomerMembershipStatus.ACTIVE) {
          newStartDate = new Date(currentMembership.endDate);
        } else {
          newStartDate = input.startDate ? new Date(input.startDate) : now;
        }

        const newEndDate = DateArithmetic.addDuration(newStartDate, plan.duration, plan.durationUnit);
        const planCategory = plan.category || currentMembership.category;

        // Verify no other overlapping active membership exists
        const overlapping = await CustomerMembershipModel.findOne({
          _id: { $ne: currentMembership._id },
          tenantId: tId,
          customerId: currentMembership.customerId,
          branchId: currentMembership.branchId,
          category: planCategory,
          status: { $in: [CustomerMembershipStatus.ACTIVE, CustomerMembershipStatus.SCHEDULED] },
          $or: [
            {
              startDate: { $lte: newEndDate },
              endDate: { $gte: newStartDate }
            }
          ]
        }).session(session);

        if (overlapping) {
          throw new ConflictError(
            `Customer already has an active or scheduled membership (${overlapping.membershipNumber}) covering this period.`,
            ErrorCodes.MEMBERSHIP_OVERLAP_CONFLICT
          );
        }

        // Handle custom charges
        let customChargeItems: IMembershipCustomChargeItem[] = [];
        if (input.customChargeIds && input.customChargeIds.length > 0) {
          const chargeObjectIds = input.customChargeIds.map((id) => new Types.ObjectId(id));
          const charges = await CustomChargeModel.find({
            _id: { $in: chargeObjectIds },
            tenantId: tId,
            status: CustomChargeStatus.ACTIVE
          });

          for (const ch of charges) {
            customChargeItems.push({
              chargeId: ch._id,
              name: ch.name,
              type: ch.type,
              amount: ch.amount,
              currency: ch.currency
            });
          }
        } else if (input.customChargeIds === undefined && currentMembership.customCharges) {
          // Carry forward non-one-time custom charges from previous membership
          customChargeItems = currentMembership.customCharges
            .filter((ch) => ch.type !== CustomChargeType.ONE_TIME)
            .map((ch) => ({
              chargeId: ch.chargeId,
              name: ch.name,
              type: ch.type,
              amount: ch.amount,
              currency: ch.currency
            }));
        }

        // Recurring Billing Periods Calculation for Renewal
        const billingInterval = plan.billingInterval || currentMembership.billingInterval || BillingInterval.ONCE;
        const totalPeriods = DateArithmetic.calculateTotalPeriods(newStartDate, newEndDate, billingInterval);
        const firstPeriodEnd = DateArithmetic.calculateBillingPeriodEnd(newStartDate, billingInterval, newEndDate);
        const currentBillingPeriod: IMembershipBillingPeriod = {
          periodIndex: 1,
          totalPeriods,
          startDate: newStartDate,
          endDate: firstPeriodEnd
        };

        // Pricing calculation
        const pricingResult = PricingCalculationService.calculate({
          basePrice: plan.price,
          customCharges: customChargeItems,
          discount: input.discount,
          currency: plan.currency
        });

        const initialStatus =
          newStartDate.getTime() > now.getTime()
            ? CustomerMembershipStatus.SCHEDULED
            : CustomerMembershipStatus.ACTIVE;

        const customer = await CustomerModel.findById(currentMembership.customerId).session(session);
        if (!customer) {
          throw new NotFoundError('Customer not found.', ErrorCodes.CUSTOMER_NOT_FOUND);
        }

        const membershipNumber = this.generateMembershipNumber(customer.customerCode);

        const planSnapshot: IPlanSnapshot = {
          name: plan.name,
          duration: plan.duration,
          durationUnit: plan.durationUnit,
          price: plan.price,
          currency: plan.currency,
          billingInterval,
          category: plan.category,
          includedBenefits: plan.includedBenefits
        };

        const [newMembership] = await CustomerMembershipModel.create(
          [
            {
              tenantId: tId,
              customerId: currentMembership.customerId,
              branchId: currentMembership.branchId,
              planId: plan._id,
              planSnapshot,
              membershipNumber,
              category: planCategory,
              startDate: newStartDate,
              endDate: newEndDate,
              basePrice: plan.price,
              currency: plan.currency,
              billingInterval,
              currentBillingPeriod,
              discount: input.discount
                ? {
                    type: input.discount.type,
                    value: input.discount.value,
                    amount: pricingResult.discountAmount,
                    reason: input.discount.reason
                  }
                : undefined,
              customCharges: customChargeItems,
              totalAmount: pricingResult.totalAmount,
              status: initialStatus,
              previousMembershipId: currentMembership._id,
              idempotencyKey: input.idempotencyKey,
              createdBy: userId,
              updatedBy: userId
            }
          ],
          { session }
        );

        // Link current membership to renewal
        currentMembership.renewedToMembershipId = newMembership._id;
        currentMembership.updatedBy = userId;
        await currentMembership.save({ session });

        // Generate Invoice
        const lineItems = [
          {
            description: `Renewal: ${plan.name} (${plan.duration} ${plan.durationUnit})`,
            type: InvoiceLineItemType.PLAN,
            quantity: 1,
            unitPrice: plan.price,
            totalPrice: plan.price,
            currency: plan.currency
          },
          ...customChargeItems.map((charge) => ({
            description: charge.name,
            type: InvoiceLineItemType.CUSTOM_CHARGE,
            quantity: 1,
            unitPrice: charge.amount,
            totalPrice: charge.amount,
            currency: charge.currency
          }))
        ];

        const invoice = await InvoiceService.createInvoice(
          tId,
          {
            customerId: currentMembership.customerId,
            membershipId: newMembership._id,
            billingPeriod: currentBillingPeriod,
            issueDate: new Date(),
            dueDate: DateArithmetic.calculateDueDate(newStartDate, 7),
            lineItems,
            subtotal: pricingResult.subtotal,
            discountTotal: pricingResult.discountAmount,
            taxTotal: pricingResult.taxAmount,
            totalAmount: pricingResult.totalAmount,
            currency: plan.currency,
            idempotencyKey: input.idempotencyKey ? `INV-${input.idempotencyKey}` : undefined,
            createdBy: userId
          },
          session
        );

        result = { membership: newMembership, invoice };
      });

      if (result) {
        const committed = result as { membership: ICustomerMembership; invoice: any };
        const { membership: m, invoice: inv } = committed;
        const amountStr = NotificationService.formatInrFromPaise(m.totalAmount);
        void NotificationService.trigger({
          tenantId: tId,
          branchId: m.branchId,
          category: NotificationCategory.MEMBERSHIP,
          eventType: 'MEMBERSHIP_RENEWED',
          priority: NotificationPriority.MEDIUM,
          title: `Membership Renewed: ${m.planSnapshot.name}`,
          message: `Membership ${m.membershipNumber} renewed (${amountStr}). Invoice ${inv.invoiceNumber} created.`,
          actionUrl: '/memberships',
          entityType: 'Membership',
          entityId: m._id.toString(),
          idempotencyKey: `mem_renew_staff_${m._id.toString()}`,
          target: {
            type: 'TENANT_STAFF',
            roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER]
          }
        });
        void NotificationService.trigger({
          tenantId: tId,
          branchId: m.branchId,
          category: NotificationCategory.MEMBERSHIP,
          eventType: 'MEMBERSHIP_RENEWED',
          priority: NotificationPriority.MEDIUM,
          title: `Membership Renewed: ${m.planSnapshot.name}`,
          message: `Your ${m.planSnapshot.name} membership has been renewed (${m.membershipNumber}).`,
          actionUrl: '/memberships',
          entityType: 'Membership',
          entityId: m._id.toString(),
          idempotencyKey: `mem_renew_cust_${m._id.toString()}`,
          target: { type: 'CUSTOMER', customerId: m.customerId }
        });
        if (inv && inv.outstandingBalance > 0) {
          void ManualUpiService.autoTriggerForInvoice({
            tenantId: tId,
            branchId: m.branchId,
            invoiceId: inv._id,
            actorId: userId,
            isMembership: true
          });
        }
      }

      return result!;
    } catch (error: any) {
      if (input.idempotencyKey) {
        const existing = await CustomerMembershipModel.findOne({
          tenantId: tId,
          idempotencyKey: input.idempotencyKey
        });
        if (existing) {
          const invoice = await InvoiceService.listInvoices(tId, {
            membershipId: existing._id.toString(),
            limit: 1,
            page: 1
          });
          return { membership: existing, invoice: invoice.invoices[0] };
        }
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  /**
   * Put an active membership ON_HOLD (pause)
   */
  public static async holdMembership(
    tenantId: string | Types.ObjectId,
    membershipId: string,
    userId: Types.ObjectId,
    input: HoldMembershipInput
  ): Promise<ICustomerMembership> {
    const membership = await this.getMembershipById(tenantId, membershipId);

    if (membership.status !== CustomerMembershipStatus.ACTIVE) {
      throw new ValidationError(
        `Only ACTIVE memberships can be placed on hold. Current status: '${membership.status}'.`
      );
    }

    membership.status = CustomerMembershipStatus.ON_HOLD;
    membership.holdHistory.push({
      holdStartDate: new Date(),
      reason: input.reason,
      heldBy: userId
    });
    membership.updatedBy = userId;

    await membership.save();

    void NotificationService.trigger({
      tenantId,
      branchId: membership.branchId,
      category: NotificationCategory.MEMBERSHIP,
      eventType: 'MEMBERSHIP_ON_HOLD',
      priority: NotificationPriority.MEDIUM,
      title: `Membership Put On Hold: ${membership.membershipNumber}`,
      message: `${membership.planSnapshot.name} membership (${membership.membershipNumber}) was placed on hold.`,
      actionUrl: '/memberships',
      entityType: 'Membership',
      entityId: membership._id.toString(),
      target: { type: 'CUSTOMER', customerId: membership.customerId }
    });
    void NotificationService.trigger({
      tenantId,
      branchId: membership.branchId,
      category: NotificationCategory.MEMBERSHIP,
      eventType: 'MEMBERSHIP_ON_HOLD',
      priority: NotificationPriority.LOW,
      title: `Membership On Hold: ${membership.membershipNumber}`,
      message: `${membership.planSnapshot.name} (${membership.membershipNumber}) placed on hold.`,
      actionUrl: '/memberships',
      entityType: 'Membership',
      entityId: membership._id.toString(),
      target: { type: 'TENANT_STAFF', roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER] }
    });

    return membership;
  }

  /**
   * Reactivate an ON_HOLD membership and automatically extend the endDate by hold duration
   */
  public static async reactivateMembership(
    tenantId: string | Types.ObjectId,
    membershipId: string,
    userId: Types.ObjectId
  ): Promise<ICustomerMembership> {
    const membership = await this.getMembershipById(tenantId, membershipId);

    if (membership.status !== CustomerMembershipStatus.ON_HOLD) {
      throw new ValidationError(
        `Only ON_HOLD memberships can be reactivated. Current status: '${membership.status}'.`
      );
    }

    // Find the latest open hold record
    const latestHold = membership.holdHistory[membership.holdHistory.length - 1];
    if (latestHold && !latestHold.holdEndDate) {
      const now = new Date();
      const holdDurationMs = now.getTime() - latestHold.holdStartDate.getTime();
      const daysOnHold = Math.max(1, Math.round(holdDurationMs / (1000 * 60 * 60 * 24)));

      latestHold.holdEndDate = now;
      latestHold.daysOnHold = daysOnHold;

      // Extend membership end date by exact days on hold
      membership.endDate = DateArithmetic.addDuration(membership.endDate, daysOnHold, PlanDurationUnit.DAYS);
    }

    membership.status = CustomerMembershipStatus.ACTIVE;
    membership.updatedBy = userId;

    await membership.save();

    void NotificationService.trigger({
      tenantId,
      branchId: membership.branchId,
      category: NotificationCategory.MEMBERSHIP,
      eventType: 'MEMBERSHIP_REACTIVATED',
      priority: NotificationPriority.MEDIUM,
      title: `Membership Reactivated: ${membership.membershipNumber}`,
      message: `Your ${membership.planSnapshot.name} membership (${membership.membershipNumber}) has been reactivated.`,
      actionUrl: '/memberships',
      entityType: 'Membership',
      entityId: membership._id.toString(),
      target: { type: 'CUSTOMER', customerId: membership.customerId }
    });

    return membership;
  }

  /**
   * Cancel a membership with audit reason
   */
  public static async cancelMembership(
    tenantId: string | Types.ObjectId,
    membershipId: string,
    userId: Types.ObjectId,
    input: CancelMembershipInput
  ): Promise<ICustomerMembership> {
    const membership = await this.getMembershipById(tenantId, membershipId);

    if (
      membership.status === CustomerMembershipStatus.CANCELLED ||
      membership.status === CustomerMembershipStatus.EXPIRED
    ) {
      throw new ValidationError(`Cannot cancel membership with status '${membership.status}'.`);
    }

    membership.status = CustomerMembershipStatus.CANCELLED;
    membership.cancellation = {
      cancelledAt: new Date(),
      reason: input.reason,
      cancelledBy: userId
    };
    membership.updatedBy = userId;

    await membership.save();

    void NotificationService.trigger({
      tenantId,
      branchId: membership.branchId,
      category: NotificationCategory.MEMBERSHIP,
      eventType: 'MEMBERSHIP_CANCELLED',
      priority: NotificationPriority.HIGH,
      title: `Membership Cancelled: ${membership.membershipNumber}`,
      message: `${membership.planSnapshot.name} (${membership.membershipNumber}) has been cancelled.`,
      actionUrl: '/memberships',
      entityType: 'Membership',
      entityId: membership._id.toString(),
      idempotencyKey: `mem_cancel_cust_${membership._id.toString()}`,
      target: { type: 'CUSTOMER', customerId: membership.customerId }
    });
    void NotificationService.trigger({
      tenantId,
      branchId: membership.branchId,
      category: NotificationCategory.MEMBERSHIP,
      eventType: 'MEMBERSHIP_CANCELLED',
      priority: NotificationPriority.MEDIUM,
      title: `Membership Cancelled: ${membership.membershipNumber}`,
      message: `${membership.planSnapshot.name} (${membership.membershipNumber}) was cancelled.`,
      actionUrl: '/memberships',
      entityType: 'Membership',
      entityId: membership._id.toString(),
      idempotencyKey: `mem_cancel_staff_${membership._id.toString()}`,
      target: { type: 'TENANT_STAFF', roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER] }
    });

    return membership;
  }

  /**
   * Get single membership by ID
   */
  public static async getMembershipById(
    tenantId: string | Types.ObjectId,
    membershipId: string
  ): Promise<ICustomerMembership> {
    if (!Types.ObjectId.isValid(membershipId)) {
      throw new ValidationError('Invalid membership ID format.');
    }

    const membership = await CustomerMembershipModel.findOne({
      _id: new Types.ObjectId(membershipId),
      tenantId: new Types.ObjectId(tenantId.toString())
    })
      .populate('customerId', 'customerCode fullName email phone status')
      .populate('branchId', 'name code city')
      .populate('planId', 'name duration durationUnit price');

    if (!membership) {
      throw new NotFoundError('Customer membership not found.', ErrorCodes.MEMBERSHIP_NOT_FOUND);
    }

    return membership;
  }

  /**
   * List customer memberships with filtering and pagination
   */
  public static async listMemberships(
    tenantId: string | Types.ObjectId,
    query: ListMembershipsQueryInput
  ) {
    const tId = new Types.ObjectId(tenantId.toString());
    const filter: Record<string, any> = { tenantId: tId };

    if (query.customerId) {
      filter.customerId = new Types.ObjectId(query.customerId);
    }
    if (query.branchId) {
      filter.branchId = new Types.ObjectId(query.branchId);
    }
    if (query.planId) {
      filter.planId = new Types.ObjectId(query.planId);
    }
    if (query.status) {
      filter.status = query.status;
    }
    if (query.category) {
      filter.category = query.category.toUpperCase();
    }
    if (query.startDate || query.endDate) {
      filter.startDate = {};
      if (query.startDate) filter.startDate.$gte = query.startDate;
      if (query.endDate) filter.startDate.$lte = query.endDate;
    }
    if (query.search) {
      const searchRegex = new RegExp(query.search.trim(), 'i');
      filter.$or = [
        { membershipNumber: searchRegex },
        { 'planSnapshot.name': searchRegex }
      ];
    }

    const skip = (query.page - 1) * query.limit;

    const [memberships, total] = await Promise.all([
      CustomerMembershipModel.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(query.limit)
        .populate('customerId', 'customerCode fullName email phone')
        .populate('branchId', 'name code city'),
      CustomerMembershipModel.countDocuments(filter)
    ]);

    return {
      memberships,
      pagination: {
        page: query.page,
        pageSize: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit) || 1
      }
    };
  }

  /**
   * Generates an invoice for the next recurring billing period of an active membership.
   * Concurrency-safe, idempotent, and applies only recurring custom charges.
   */
  public static async generateNextBillingPeriodInvoice(
    tenantId: string | Types.ObjectId,
    membershipId: string,
    userId: Types.ObjectId,
    targetPeriodIndex?: number,
    idempotencyKey?: string
  ): Promise<{ membership: ICustomerMembership; invoice: any }> {
    const tId = new Types.ObjectId(tenantId.toString());

    if (!Types.ObjectId.isValid(membershipId)) {
      throw new ValidationError('Invalid membership ID format.');
    }

    const membership = await this.getMembershipById(tId, membershipId);

    if (membership.status !== CustomerMembershipStatus.ACTIVE) {
      throw new ValidationError(
        `Cannot generate recurring invoice for membership with status '${membership.status}'. Membership must be ACTIVE.`
      );
    }

    const currentPeriod = membership.currentBillingPeriod;
    if (!currentPeriod) {
      throw new ValidationError('Membership does not have billing period configuration.');
    }

    const nextPeriodIndex = targetPeriodIndex || currentPeriod.periodIndex + 1;

    // Check if an invoice for this period already exists (idempotency check)
    const existingPeriodInvoice = await InvoiceModel.findOne({
      tenantId: tId,
      membershipId: membership._id,
      'billingPeriod.periodIndex': nextPeriodIndex
    });

    if (existingPeriodInvoice) {
      return { membership, invoice: existingPeriodInvoice };
    }

    if (idempotencyKey) {
      const existingKeyInvoice = await InvoiceModel.findOne({
        tenantId: tId,
        idempotencyKey
      });
      if (existingKeyInvoice) {
        return { membership, invoice: existingKeyInvoice };
      }
    }

    if (nextPeriodIndex > currentPeriod.totalPeriods) {
      throw new ValidationError(
        'All billing periods for this membership have already been invoiced.'
      );
    }

    const periodDates = DateArithmetic.calculatePeriodDates(
      membership.startDate,
      nextPeriodIndex,
      membership.billingInterval,
      membership.endDate
    );

    const nextBillingPeriod: IMembershipBillingPeriod = {
      periodIndex: nextPeriodIndex,
      totalPeriods: currentPeriod.totalPeriods,
      startDate: periodDates.startDate,
      endDate: periodDates.endDate
    };

    // Subsequent recurring invoices only include RECURRING custom charges (e.g. monthly locker)
    const recurringCharges = (membership.customCharges || []).filter(
      (ch) => ch.type === CustomChargeType.RECURRING
    );

    const pricingResult = PricingCalculationService.calculate({
      basePrice: membership.basePrice,
      customCharges: recurringCharges,
      currency: membership.currency
    });

    const lineItems = [
      {
        description: `${membership.planSnapshot.name} (Period ${nextPeriodIndex}/${currentPeriod.totalPeriods})`,
        type: InvoiceLineItemType.PLAN,
        quantity: 1,
        unitPrice: membership.basePrice,
        totalPrice: membership.basePrice,
        currency: membership.currency
      },
      ...recurringCharges.map((ch) => ({
        description: ch.name,
        type: InvoiceLineItemType.CUSTOM_CHARGE,
        quantity: 1,
        unitPrice: ch.amount,
        totalPrice: ch.amount,
        currency: ch.currency
      }))
    ];

    const invoiceDueDate = DateArithmetic.calculateDueDate(periodDates.startDate, 7);
    const periodIdempotencyKey = idempotencyKey || `INV-${membership._id}-P${nextPeriodIndex}`;

    const invoice = await InvoiceService.createInvoice(tId, {
      customerId: (membership.customerId as any)._id || membership.customerId,
      membershipId: membership._id,
      billingPeriod: nextBillingPeriod,
      issueDate: new Date(),
      dueDate: invoiceDueDate,
      lineItems,
      subtotal: pricingResult.subtotal,
      discountTotal: 0,
      taxTotal: pricingResult.taxAmount,
      totalAmount: pricingResult.totalAmount,
      currency: membership.currency,
      idempotencyKey: periodIdempotencyKey,
      createdBy: userId
    });

    // Update current billing period on membership if advancing
    if (nextPeriodIndex > currentPeriod.periodIndex) {
      membership.currentBillingPeriod = nextBillingPeriod;
      membership.updatedBy = userId;
      await membership.save();
    }

    if (invoice && invoice.outstandingBalance > 0) {
      void ManualUpiService.autoTriggerForInvoice({
        tenantId: tId,
        branchId: membership.branchId,
        invoiceId: invoice._id,
        actorId: userId,
        isMembership: true
      });
    }

    return { membership, invoice };
  }
}
