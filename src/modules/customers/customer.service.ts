import { Types } from 'mongoose';
import { CustomerModel, ICustomer } from './customer.model';
import { BranchModel } from '../branches/branch.model';
import { CustomerStatus, RegistrationSource } from '../../shared/enums/customerStatus.enum';
import { CreateCustomerInput, UpdateCustomerInput, ListCustomersQuery } from './customer.validation';
import { CryptoUtil } from '../../shared/utils/crypto';
import { AppError, ValidationError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { AuditService } from '../../shared/audit/audit.service';
import { NotificationService } from '../notifications/notification.service';
import {
  NotificationCategory,
  NotificationPriority
} from '../notifications/notification.enums';
import { TenantRole } from '../../shared/enums/roles.enum';

export class CustomerService {
  /**
   * Helper: Generate unique customer code for tenant
   */
  public static async generateCustomerCode(tenantId: Types.ObjectId): Promise<string> {
    const count = await CustomerModel.countDocuments({ tenantId });
    const padded = String(count + 1).padStart(5, '0');
    let candidate = `CUST-${padded}`;

    const existing = await CustomerModel.findOne({ tenantId, customerCode: candidate });
    if (existing) {
      const randomSuffix = Math.floor(100 + Math.random() * 900);
      candidate = `CUST-${padded}-${randomSuffix}`;
    }

    return candidate;
  }

  /**
   * Create Customer (Shared between manual dashboard creation & public submission)
   */
  public static async createCustomer(
    tenantId: string | Types.ObjectId,
    data: CreateCustomerInput & {
      registrationSource?: RegistrationSource;
      registrationFormId?: Types.ObjectId;
      registrationFormVersion?: number;
      createdBy?: Types.ObjectId;
      userId?: Types.ObjectId;
    },
    metadata?: { ipAddress?: string; userAgent?: string; requestId?: string }
  ): Promise<ICustomer> {
    const tId = new Types.ObjectId(tenantId.toString());

    // Normalize phone & email
    const normalizedPhone = CryptoUtil.normalizePhone(data.phone);
    if (!normalizedPhone || normalizedPhone.length < 7) {
      throw new ValidationError('A valid phone number is required.', {
        code: ErrorCodes.VALIDATION_ERROR
      });
    }

    const email = data.email && data.email.trim() ? data.email.trim() : undefined;
    const normalizedEmail = email ? CryptoUtil.normalizeEmail(email) : undefined;

    // Duplicate detection: Phone (within tenant)
    const existingByPhone = await CustomerModel.findOne({
      tenantId: tId,
      normalizedPhone,
      status: { $ne: CustomerStatus.ARCHIVED }
    });

    if (existingByPhone) {
      throw new AppError(
        409,
        `A customer with phone number '${data.phone}' already exists in your organization.`,
        ErrorCodes.CUSTOMER_DUPLICATE_PHONE,
        { existingCustomerId: existingByPhone._id, customerCode: existingByPhone.customerCode }
      );
    }

    // Duplicate detection: Email (within tenant)
    if (normalizedEmail) {
      const existingByEmail = await CustomerModel.findOne({
        tenantId: tId,
        normalizedEmail,
        status: { $ne: CustomerStatus.ARCHIVED }
      });

      if (existingByEmail) {
        throw new AppError(
          409,
          `A customer with email '${email}' already exists in your organization.`,
          ErrorCodes.CUSTOMER_DUPLICATE_EMAIL,
          { existingCustomerId: existingByEmail._id, customerCode: existingByEmail.customerCode }
        );
      }
    }

    // Validate branch if supplied
    let branchId: Types.ObjectId | undefined;
    if (data.branchId) {
      const branch = await BranchModel.findOne({
        _id: new Types.ObjectId(data.branchId),
        tenantId: tId
      });
      if (!branch) {
        throw new AppError(400, 'Invalid branch ID for this organization', ErrorCodes.VALIDATION_ERROR);
      }
      branchId = branch._id;
    } else {
      // Assign default branch if available
      const defaultBranch = await BranchModel.findOne({ tenantId: tId, isDefault: true });
      if (defaultBranch) {
        branchId = defaultBranch._id;
      }
    }

    const customerCode = await this.generateCustomerCode(tId);
    const fullName = (data.firstName.trim() + (data.lastName ? ' ' + data.lastName.trim() : '')).trim();

    let customer: ICustomer;
    try {
      customer = await CustomerModel.create({
        tenantId: tId,
        branchId,
        userId: data.userId,
        customerCode,
        firstName: data.firstName.trim(),
        lastName: data.lastName?.trim() || '',
        fullName,
        email,
        normalizedEmail,
        phone: data.phone.trim(),
        normalizedPhone,
        countryCallingCode: data.countryCallingCode || '+91',
        gender: data.gender,
        dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : undefined,
        address: data.address,
        emergencyContact: data.emergencyContact,
        customFields: data.customFields || {},
        status: CustomerStatus.ACTIVE,
        registrationSource: data.registrationSource || RegistrationSource.MANUAL,
        registrationFormId: data.registrationFormId,
        registrationFormVersion: data.registrationFormVersion,
        registeredAt: new Date(),
        createdBy: data.createdBy,
        updatedBy: data.createdBy
      });
    } catch (err: any) {
      if (err.code === 11000) {
        if (err.keyPattern?.normalizedPhone || (err.message && err.message.includes('normalizedPhone'))) {
          const existing = await CustomerModel.findOne({ tenantId: tId, normalizedPhone });
          throw new AppError(
            409,
            `A customer with phone number '${data.phone}' already exists in your organization.`,
            ErrorCodes.CUSTOMER_DUPLICATE_PHONE,
            existing ? { existingCustomerId: existing._id, customerCode: existing.customerCode } : undefined
          );
        }
        if (err.keyPattern?.normalizedEmail || (err.message && err.message.includes('normalizedEmail'))) {
          const existing = await CustomerModel.findOne({ tenantId: tId, normalizedEmail });
          throw new AppError(
            409,
            `A customer with email '${email}' already exists in your organization.`,
            ErrorCodes.CUSTOMER_DUPLICATE_EMAIL,
            existing ? { existingCustomerId: existing._id, customerCode: existing.customerCode } : undefined
          );
        }
      }
      throw err;
    }

    await AuditService.log({
      actorId: data.createdBy,
      actorType: data.createdBy ? 'USER' : 'SYSTEM',
      tenantId: tId,
      action: 'CUSTOMER_CREATED',
      resourceType: 'Customer',
      resourceId: customer._id.toString(),
      metadata: {
        customerCode: customer.customerCode,
        registrationSource: customer.registrationSource
      },
      requestId: metadata?.requestId,
      ipAddress: metadata?.ipAddress,
      userAgent: metadata?.userAgent
    });

    if (customer.registrationSource !== RegistrationSource.PUBLIC_QR) {
      void NotificationService.trigger({
        tenantId: tId,
        branchId: customer.branchId,
        category: NotificationCategory.CUSTOMER,
        eventType: 'CUSTOMER_REGISTERED',
        priority: NotificationPriority.LOW,
        title: `New Customer Registered: ${customer.fullName}`,
        message: `${customer.fullName} (${customer.customerCode}) was added via ${customer.registrationSource}.`,
        actionUrl: '/customers',
        entityType: 'Customer',
        entityId: customer._id.toString(),
        idempotencyKey: `cust_created_${customer._id.toString()}`,
        target: {
          type: 'TENANT_STAFF',
          roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER, TenantRole.RECEPTIONIST]
        }
      });
    }

    return customer;
  }

  /**
   * List customers with server-side pagination, search, and filtering
   */
  public static async listCustomers(
    tenantId: string | Types.ObjectId,
    query: ListCustomersQuery
  ) {
    const tId = new Types.ObjectId(tenantId.toString());
    const filter: Record<string, any> = { tenantId: tId };

    // Status filter (defaults to non-archived if not explicitly specified)
    if (query.status) {
      filter.status = query.status;
    } else {
      filter.status = { $ne: CustomerStatus.ARCHIVED };
    }

    // Branch filter
    if (query.branchId) {
      filter.branchId = new Types.ObjectId(query.branchId);
    }

    // Source filter
    if (query.source) {
      filter.registrationSource = query.source;
    }

    // Search query
    if (query.search && query.search.trim()) {
      const searchRegex = new RegExp(query.search.trim(), 'i');
      const normalizedSearchPhone = CryptoUtil.normalizePhone(query.search.trim());

      filter.$or = [
        { fullName: searchRegex },
        { customerCode: searchRegex },
        { normalizedEmail: searchRegex },
        { phone: searchRegex },
        ...(normalizedSearchPhone ? [{ normalizedPhone: new RegExp(normalizedSearchPhone) }] : [])
      ];
    }

    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;

    const sortOrder = query.sortOrder === 'asc' ? 1 : -1;
    const sortField = query.sortBy || 'createdAt';
    const sortOptions: Record<string, 1 | -1> = { [sortField]: sortOrder };

    const [customers, total] = await Promise.all([
      CustomerModel.find(filter)
        .populate('branchId', 'name isDefault')
        .sort(sortOptions)
        .skip(skip)
        .limit(limit)
        .lean(),
      CustomerModel.countDocuments(filter)
    ]);

    return {
      customers,
      pagination: {
        page,
        pageSize: limit,
        total,
        totalPages: Math.ceil(total / limit) || 1
      }
    };
  }

  /**
   * Get single customer by ID
   */
  public static async getCustomerById(
    tenantId: string | Types.ObjectId,
    customerId: string
  ): Promise<ICustomer> {
    const customer = await CustomerModel.findOne({
      _id: new Types.ObjectId(customerId),
      tenantId: new Types.ObjectId(tenantId.toString())
    }).populate('branchId', 'name isDefault');

    if (!customer) {
      throw new AppError(404, 'Customer record not found', ErrorCodes.CUSTOMER_NOT_FOUND);
    }

    return customer;
  }

  /**
   * Safe partial update of customer profile
   */
  public static async updateCustomer(
    tenantId: string | Types.ObjectId,
    customerId: string,
    userId: string | Types.ObjectId,
    data: UpdateCustomerInput,
    metadata?: { ipAddress?: string; userAgent?: string; requestId?: string }
  ): Promise<ICustomer> {
    const customer = await this.getCustomerById(tenantId, customerId);

    if (customer.status === CustomerStatus.ARCHIVED) {
      throw new AppError(400, 'Cannot update an archived customer', ErrorCodes.CUSTOMER_ARCHIVED);
    }

    const tId = new Types.ObjectId(tenantId.toString());
    const cId = customer._id;

    // Check phone uniqueness if changing phone
    if (data.phone && data.phone.trim()) {
      const normalizedPhone = CryptoUtil.normalizePhone(data.phone);
      if (normalizedPhone !== customer.normalizedPhone) {
        const duplicate = await CustomerModel.findOne({
          _id: { $ne: cId },
          tenantId: tId,
          normalizedPhone,
          status: { $ne: CustomerStatus.ARCHIVED }
        });
        if (duplicate) {
          throw new AppError(
            409,
            `A customer with phone number '${data.phone}' already exists.`,
            ErrorCodes.CUSTOMER_DUPLICATE_PHONE
          );
        }
        customer.phone = data.phone.trim();
        customer.normalizedPhone = normalizedPhone;
      }
    }

    // Check email uniqueness if changing email
    if (data.email !== undefined) {
      if (data.email && data.email.trim()) {
        const normalizedEmail = CryptoUtil.normalizeEmail(data.email);
        if (normalizedEmail !== customer.normalizedEmail) {
          const duplicate = await CustomerModel.findOne({
            _id: { $ne: cId },
            tenantId: tId,
            normalizedEmail,
            status: { $ne: CustomerStatus.ARCHIVED }
          });
          if (duplicate) {
            throw new AppError(
              409,
              `A customer with email '${data.email}' already exists.`,
              ErrorCodes.CUSTOMER_DUPLICATE_EMAIL
            );
          }
          customer.email = data.email.trim();
          customer.normalizedEmail = normalizedEmail;
        }
      } else {
        // Clearing email
        customer.email = undefined;
        customer.normalizedEmail = undefined;
      }
    }

    // Branch update
    if (data.branchId !== undefined) {
      if (data.branchId) {
        const branch = await BranchModel.findOne({
          _id: new Types.ObjectId(data.branchId),
          tenantId: tId
        });
        if (!branch) {
          throw new AppError(400, 'Invalid branch ID', ErrorCodes.VALIDATION_ERROR);
        }
        customer.branchId = branch._id;
      } else {
        customer.branchId = undefined;
      }
    }

    // Core profile updates
    if (data.firstName !== undefined) customer.firstName = data.firstName.trim();
    if (data.lastName !== undefined) customer.lastName = data.lastName.trim();
    customer.fullName = (customer.firstName + (customer.lastName ? ' ' + customer.lastName : '')).trim();

    if (data.countryCallingCode !== undefined) customer.countryCallingCode = data.countryCallingCode;
    if (data.gender !== undefined) customer.gender = data.gender || undefined;
    if (data.dateOfBirth !== undefined) {
      customer.dateOfBirth = data.dateOfBirth ? new Date(data.dateOfBirth) : undefined;
    }

    // Address
    if (data.address) {
      customer.address = {
        ...customer.address,
        ...data.address
      };
    }

    // Emergency Contact
    if (data.emergencyContact) {
      customer.emergencyContact = {
        ...customer.emergencyContact,
        ...data.emergencyContact
      };
    }

    // Custom Fields: safe shallow merge
    if (data.customFields) {
      customer.customFields = {
        ...(customer.customFields || {}),
        ...data.customFields
      };
    }

    customer.updatedBy = new Types.ObjectId(userId.toString());
    await customer.save();

    await AuditService.log({
      actorId: new Types.ObjectId(userId.toString()),
      actorType: 'USER',
      tenantId: tId,
      action: 'CUSTOMER_UPDATED',
      resourceType: 'Customer',
      resourceId: customer._id.toString(),
      requestId: metadata?.requestId,
      ipAddress: metadata?.ipAddress,
      userAgent: metadata?.userAgent
    });

    return customer;
  }

  /**
   * Transition customer status (ACTIVE <-> INACTIVE)
   */
  public static async updateCustomerStatus(
    tenantId: string | Types.ObjectId,
    customerId: string,
    userId: string | Types.ObjectId,
    status: CustomerStatus.ACTIVE | CustomerStatus.INACTIVE,
    metadata?: { ipAddress?: string; userAgent?: string; requestId?: string }
  ): Promise<ICustomer> {
    const customer = await this.getCustomerById(tenantId, customerId);

    if (customer.status === CustomerStatus.ARCHIVED) {
      throw new AppError(400, 'Cannot change status of an archived customer', ErrorCodes.CUSTOMER_ARCHIVED);
    }

    customer.status = status;
    customer.updatedBy = new Types.ObjectId(userId.toString());
    await customer.save();

    await AuditService.log({
      actorId: new Types.ObjectId(userId.toString()),
      actorType: 'USER',
      tenantId: new Types.ObjectId(tenantId.toString()),
      action: 'CUSTOMER_STATUS_UPDATED',
      resourceType: 'Customer',
      resourceId: customer._id.toString(),
      metadata: { newStatus: status },
      requestId: metadata?.requestId,
      ipAddress: metadata?.ipAddress,
      userAgent: metadata?.userAgent
    });

    void NotificationService.trigger({
      tenantId: tenantId.toString(),
      branchId: customer.branchId,
      category: NotificationCategory.CUSTOMER,
      eventType: `CUSTOMER_${status}`,
      priority: NotificationPriority.LOW,
      title: `Customer ${status === CustomerStatus.ACTIVE ? 'Activated' : 'Deactivated'}: ${customer.fullName}`,
      message: `${customer.fullName} (${customer.customerCode}) status is now ${status}.`,
      actionUrl: '/customers',
      entityType: 'Customer',
      entityId: customer._id.toString(),
      target: {
        type: 'TENANT_STAFF',
        roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER]
      }
    });

    return customer;
  }

  /**
   * Archive customer
   */
  public static async archiveCustomer(
    tenantId: string | Types.ObjectId,
    customerId: string,
    userId: string | Types.ObjectId,
    metadata?: { ipAddress?: string; userAgent?: string; requestId?: string }
  ): Promise<ICustomer> {
    const customer = await this.getCustomerById(tenantId, customerId);

    customer.status = CustomerStatus.ARCHIVED;
    customer.archivedAt = new Date();
    customer.updatedBy = new Types.ObjectId(userId.toString());
    await customer.save();

    await AuditService.log({
      actorId: new Types.ObjectId(userId.toString()),
      actorType: 'USER',
      tenantId: new Types.ObjectId(tenantId.toString()),
      action: 'CUSTOMER_ARCHIVED',
      resourceType: 'Customer',
      resourceId: customer._id.toString(),
      requestId: metadata?.requestId,
      ipAddress: metadata?.ipAddress,
      userAgent: metadata?.userAgent
    });

    void NotificationService.trigger({
      tenantId: tenantId.toString(),
      branchId: customer.branchId,
      category: NotificationCategory.CUSTOMER,
      eventType: 'CUSTOMER_ARCHIVED',
      priority: NotificationPriority.MEDIUM,
      title: `Customer Archived: ${customer.fullName}`,
      message: `${customer.fullName} (${customer.customerCode}) has been archived.`,
      actionUrl: '/customers',
      entityType: 'Customer',
      entityId: customer._id.toString(),
      idempotencyKey: `cust_archived_${customer._id.toString()}`,
      target: {
        type: 'TENANT_STAFF',
        roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER]
      }
    });

    return customer;
  }
}
