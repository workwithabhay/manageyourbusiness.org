import { Types } from 'mongoose';
import { RegistrationFormModel } from '../forms/registrationForm.model';
import { RegistrationFormVersionModel } from '../forms/registrationFormVersion.model';
import { RegistrationSubmissionModel } from '../forms/registrationSubmission.model';
import { TenantModel } from '../tenants/tenant.model';
import { SaasSubscriptionModel } from '../subscriptions/subscription.model';
import { CustomerModel, ICustomer } from '../customers/customer.model';
import { CustomerService } from '../customers/customer.service';
import { FormStatus, FormFieldType } from '../../shared/enums/form.enum';
import { TenantStatus } from '../../shared/enums/tenantStatus.enum';
import { SubscriptionStatus } from '../../shared/enums/subscriptionStatus.enum';
import { RegistrationSource } from '../../shared/enums/customerStatus.enum';
import { EmailService } from '../../integrations/email/email.service';
import { renderCustomerRegistrationEmail } from '../../integrations/email/templates/customerRegistrationTemplate';
import { AppError, ValidationError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { logger } from '../../observability/logger';
import { IFormFieldDefinition } from '../forms/formField.types';
import { NotificationService } from '../notifications/notification.service';
import {
  NotificationCategory,
  NotificationPriority
} from '../notifications/notification.enums';
import { TenantRole } from '../../shared/enums/roles.enum';

export interface IPublicFormSchemaResponse {
  title: string;
  description?: string;
  businessName: string;
  category: string;
  version: number;
  fields: IFormFieldDefinition[];
  submitMessage: string;
}

export interface IPublicSubmitResult {
  customer: {
    id: string;
    customerCode: string;
    firstName: string;
    lastName?: string;
    fullName: string;
    phone: string;
    email?: string;
  };
  whatsappUrl: string;
  submissionId: string;
  isIdempotentReplay?: boolean;
}

export class PublicRegistrationService {
  /**
   * Helper: Resolve form and verify active tenant and subscription eligibility
   */
  private static async resolveActiveFormByToken(token: string) {
    if (!token || typeof token !== 'string') {
      throw new AppError(400, 'Invalid registration token', ErrorCodes.QR_INVALID_TOKEN);
    }

    const form = await RegistrationFormModel.findOne({
      publicToken: token,
      status: FormStatus.ACTIVE
    });

    if (!form) {
      throw new AppError(
        404,
        'Registration form not found or is no longer active.',
        ErrorCodes.QR_INVALID_TOKEN
      );
    }

    const tenant = await TenantModel.findById(form.tenantId);
    if (!tenant) {
      throw new AppError(404, 'Organization not found.', ErrorCodes.TENANT_NOT_FOUND);
    }

    if (tenant.status !== TenantStatus.ACTIVE) {
      throw new AppError(
        403,
        'This organization is currently unavailable for registrations.',
        ErrorCodes.TENANT_SUSPENDED
      );
    }

    // Verify tenant has an active or trialing subscription
    const subscription = await SaasSubscriptionModel.findOne({
      tenantId: tenant._id,
      status: { $in: [SubscriptionStatus.ACTIVE, SubscriptionStatus.TRIAL] }
    });

    if (!subscription || new Date() > subscription.currentPeriodEnd) {
      throw new AppError(
        403,
        'This facility is currently not accepting new online registrations. Please contact management directly.',
        ErrorCodes.SUBSCRIPTION_EXPIRED
      );
    }

    const versionDoc = await RegistrationFormVersionModel.findOne({
      tenantId: tenant._id,
      formId: form._id,
      version: form.currentPublishedVersion
    });

    if (!versionDoc) {
      throw new AppError(
        500,
        'Published form version schema not found.',
        ErrorCodes.FORM_VERSION_NOT_FOUND
      );
    }

    return { form, tenant, versionDoc };
  }

  /**
   * Get public form schema by token
   */
  public static async getPublicFormSchema(token: string): Promise<IPublicFormSchemaResponse> {
    const { tenant, versionDoc } = await this.resolveActiveFormByToken(token);

    return {
      title: versionDoc.title,
      description: versionDoc.description,
      businessName: tenant.name,
      category: tenant.category,
      version: versionDoc.version,
      fields: versionDoc.fields,
      submitMessage: versionDoc.submitMessage
    };
  }

  /**
   * Validate raw submitted data against dynamic form version schema
   */
  private static validateDynamicPayload(
    fields: IFormFieldDefinition[],
    data: Record<string, unknown>
  ): void {
    const errors: Array<{ field: string; message: string }> = [];

    for (const field of fields) {
      const val = data[field.key];

      // Required check
      const isEmpty =
        val === undefined ||
        val === null ||
        (typeof val === 'string' && val.trim() === '') ||
        (Array.isArray(val) && val.length === 0);

      if (field.required && isEmpty) {
        errors.push({
          field: field.key,
          message: `'${field.label}' is required.`
        });
        continue;
      }

      // If optional and not provided, skip type checks
      if (isEmpty) {
        continue;
      }

      // Type-specific validation
      switch (field.type) {
        case FormFieldType.TEXT:
        case FormFieldType.TEXTAREA: {
          if (typeof val !== 'string') {
            errors.push({ field: field.key, message: `'${field.label}' must be a string.` });
            break;
          }
          if (field.validation?.min !== undefined && val.length < field.validation.min) {
            errors.push({
              field: field.key,
              message: `'${field.label}' must be at least ${field.validation.min} characters.`
            });
          }
          if (field.validation?.max !== undefined && val.length > field.validation.max) {
            errors.push({
              field: field.key,
              message: `'${field.label}' must not exceed ${field.validation.max} characters.`
            });
          }
          if (field.validation?.pattern) {
            try {
              const regex = new RegExp(field.validation.pattern);
              if (!regex.test(val)) {
                errors.push({
                  field: field.key,
                  message: `'${field.label}' has an invalid format.`
                });
              }
            } catch {
              // Ignore invalid regex in config
            }
          }
          break;
        }

        case FormFieldType.NUMBER: {
          const num = typeof val === 'number' ? val : Number(val);
          if (isNaN(num)) {
            errors.push({ field: field.key, message: `'${field.label}' must be a valid number.` });
            break;
          }
          if (field.validation?.min !== undefined && num < field.validation.min) {
            errors.push({
              field: field.key,
              message: `'${field.label}' must be at least ${field.validation.min}.`
            });
          }
          if (field.validation?.max !== undefined && num > field.validation.max) {
            errors.push({
              field: field.key,
              message: `'${field.label}' must not exceed ${field.validation.max}.`
            });
          }
          break;
        }

        case FormFieldType.EMAIL: {
          if (typeof val !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.trim())) {
            errors.push({ field: field.key, message: `'${field.label}' must be a valid email address.` });
          }
          break;
        }

        case FormFieldType.PHONE: {
          const str = String(val).replace(/[\s\-\(\)\.]/g, '');
          if (!/^\+?\d{7,15}$/.test(str)) {
            errors.push({
              field: field.key,
              message: `'${field.label}' must be a valid phone number with 7 to 15 digits.`
            });
          }
          break;
        }

        case FormFieldType.DATE: {
          const parsed = Date.parse(String(val));
          if (isNaN(parsed)) {
            errors.push({ field: field.key, message: `'${field.label}' must be a valid date.` });
          }
          break;
        }

        case FormFieldType.SELECT:
        case FormFieldType.RADIO: {
          if (field.options && field.options.length > 0) {
            if (!field.options.includes(String(val))) {
              errors.push({
                field: field.key,
                message: `'${val}' is not a valid selection for '${field.label}'.`
              });
            }
          }
          break;
        }

        case FormFieldType.MULTI_SELECT: {
          if (!Array.isArray(val)) {
            errors.push({ field: field.key, message: `'${field.label}' must be an array of selected options.` });
            break;
          }
          if (field.options && field.options.length > 0) {
            for (const item of val) {
              if (!field.options.includes(String(item))) {
                errors.push({
                  field: field.key,
                  message: `'${item}' is not a valid option for '${field.label}'.`
                });
              }
            }
          }
          break;
        }
      }
    }

    if (errors.length > 0) {
      throw new ValidationError('Form validation failed.', {
        code: ErrorCodes.FORM_VALIDATION_ERROR,
        fieldErrors: errors
      });
    }
  }

  /**
   * Submit public registration
   */
  public static async submitRegistration(
    token: string,
    payload: {
      idempotencyKey?: string;
      branchId?: string;
      data: Record<string, unknown>;
    },
    metadata?: { ipAddress?: string; userAgent?: string; requestId?: string }
  ): Promise<IPublicSubmitResult> {
    const { form, tenant, versionDoc } = await this.resolveActiveFormByToken(token);

    // 1. Idempotency Check
    if (payload.idempotencyKey && payload.idempotencyKey.trim()) {
      const existingSubmission = await RegistrationSubmissionModel.findOne({
        tenantId: tenant._id,
        idempotencyKey: payload.idempotencyKey.trim()
      });

      if (existingSubmission) {
        const existingCustomer = await CustomerModel.findById(existingSubmission.customerId);
        if (existingCustomer) {
          const cleanPhone = existingCustomer.normalizedPhone;
          const messageText = `Hi ${existingCustomer.firstName}, thank you for registering with ${tenant.name}! Your Customer ID is ${existingCustomer.customerCode}.`;
          const whatsappUrl = `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(messageText)}`;

          return {
            customer: {
              id: existingCustomer._id.toString(),
              customerCode: existingCustomer.customerCode,
              firstName: existingCustomer.firstName,
              lastName: existingCustomer.lastName,
              fullName: existingCustomer.fullName,
              phone: existingCustomer.phone,
              email: existingCustomer.email
            },
            whatsappUrl,
            submissionId: existingSubmission._id.toString(),
            isIdempotentReplay: true
          };
        }
      }
    }

    // 2. Validate dynamic payload against published schema
    this.validateDynamicPayload(versionDoc.fields, payload.data || {});

    // 3. Separate System Fields from Custom Fields
    const rawData = payload.data || {};
    const firstName = String(rawData.firstName || '').trim();
    const lastName = rawData.lastName !== undefined ? String(rawData.lastName).trim() : undefined;
    const phone = String(rawData.phone || '').trim();
    const email = rawData.email !== undefined && rawData.email !== null ? String(rawData.email).trim() : undefined;
    const gender = rawData.gender as any;
    const dateOfBirth = rawData.dateOfBirth ? String(rawData.dateOfBirth) : undefined;

    // Address
    let address = rawData.address as any;
    if (!address && (rawData.street || rawData.city || rawData.state || rawData.postalCode)) {
      address = {
        street: rawData.street ? String(rawData.street) : undefined,
        city: rawData.city ? String(rawData.city) : undefined,
        state: rawData.state ? String(rawData.state) : undefined,
        postalCode: rawData.postalCode ? String(rawData.postalCode) : undefined,
        country: rawData.country ? String(rawData.country) : 'India'
      };
    }

    // Emergency Contact
    let emergencyContact = rawData.emergencyContact as any;
    if (!emergencyContact && (rawData.emergencyContactName || rawData.emergencyContactPhone)) {
      emergencyContact = {
        name: rawData.emergencyContactName ? String(rawData.emergencyContactName) : undefined,
        phone: rawData.emergencyContactPhone ? String(rawData.emergencyContactPhone) : undefined,
        relation: rawData.emergencyContactRelation ? String(rawData.emergencyContactRelation) : undefined
      };
    }

    // Collect custom fields (all fields not part of core customer document)
    const systemFieldKeys = new Set([
      'firstName',
      'lastName',
      'phone',
      'email',
      'gender',
      'dateOfBirth',
      'address',
      'emergencyContact',
      'street',
      'city',
      'state',
      'postalCode',
      'country',
      'emergencyContactName',
      'emergencyContactPhone',
      'emergencyContactRelation'
    ]);

    const customFields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rawData)) {
      if (!systemFieldKeys.has(k)) {
        customFields[k] = v;
      }
    }

    // 4. Create Customer
    let customer: ICustomer;
    try {
      customer = await CustomerService.createCustomer(
        tenant._id,
        {
          firstName,
          lastName,
          phone,
          email,
          countryCallingCode: '+91',
          gender,
          dateOfBirth,
          address,
          emergencyContact,
          customFields,
          branchId: payload.branchId,
          registrationSource: RegistrationSource.PUBLIC_QR,
          registrationFormId: form._id,
          registrationFormVersion: versionDoc.version
        },
        metadata
      );
    } catch (err: any) {
      if (payload.idempotencyKey && payload.idempotencyKey.trim()) {
        const replay = await RegistrationSubmissionModel.findOne({
          tenantId: tenant._id,
          idempotencyKey: payload.idempotencyKey.trim()
        });
        if (replay) {
          const existingCustomer = await CustomerModel.findById(replay.customerId);
          if (existingCustomer) {
            const cleanPhone = existingCustomer.normalizedPhone;
            const messageText = `Hi ${existingCustomer.firstName}, thank you for registering with ${tenant.name}! Your Customer ID is ${existingCustomer.customerCode}.`;
            const whatsappUrl = `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(messageText)}`;

            return {
              customer: {
                id: existingCustomer._id.toString(),
                customerCode: existingCustomer.customerCode,
                firstName: existingCustomer.firstName,
                lastName: existingCustomer.lastName,
                fullName: existingCustomer.fullName,
                phone: existingCustomer.phone,
                email: existingCustomer.email
              },
              whatsappUrl,
              submissionId: replay._id.toString(),
              isIdempotentReplay: true
            };
          }
        }
      }
      throw err;
    }

    // 5. Create Submission Record
    let submission;
    try {
      submission = await RegistrationSubmissionModel.create({
        tenantId: tenant._id,
        formId: form._id,
        formVersion: versionDoc.version,
        customerId: customer._id,
        idempotencyKey: payload.idempotencyKey ? payload.idempotencyKey.trim() : undefined,
        submissionSource: 'PUBLIC_QR',
        ipAddress: metadata?.ipAddress,
        userAgent: metadata?.userAgent,
        submittedAt: new Date()
      });
    } catch (err: any) {
      if (err.code === 11000 && payload.idempotencyKey) {
        const replay = await RegistrationSubmissionModel.findOne({
          tenantId: tenant._id,
          idempotencyKey: payload.idempotencyKey.trim()
        });
        if (replay) {
          const existingCustomer = await CustomerModel.findById(replay.customerId);
          if (existingCustomer) {
            const cleanPhone = existingCustomer.normalizedPhone;
            const messageText = `Hi ${existingCustomer.firstName}, thank you for registering with ${tenant.name}! Your Customer ID is ${existingCustomer.customerCode}.`;
            const whatsappUrl = `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(messageText)}`;

            return {
              customer: {
                id: existingCustomer._id.toString(),
                customerCode: existingCustomer.customerCode,
                firstName: existingCustomer.firstName,
                lastName: existingCustomer.lastName,
                fullName: existingCustomer.fullName,
                phone: existingCustomer.phone,
                email: existingCustomer.email
              },
              whatsappUrl,
              submissionId: replay._id.toString(),
              isIdempotentReplay: true
            };
          }
        }
      }
      throw err;
    }

    // 6. Registration Confirmation Email Dispatch (Non-blocking on error)
    void NotificationService.trigger({
      tenantId: tenant._id,
      branchId: customer.branchId,
      category: NotificationCategory.CUSTOMER,
      eventType: 'CUSTOMER_REGISTRATION_SUBMITTED',
      priority: NotificationPriority.MEDIUM,
      title: `New Registration Submitted: ${customer.fullName}`,
      message: `${customer.fullName} (${customer.customerCode}) submitted public registration via "${form.name}".`,
      actionUrl: '/customers',
      entityType: 'Customer',
      entityId: customer._id.toString(),
      idempotencyKey: `pub_reg_${submission._id.toString()}`,
      target: {
        type: 'TENANT_STAFF',
        roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER, TenantRole.RECEPTIONIST]
      }
    });

    if (customer.email && customer.email.trim()) {
      try {
        const emailContent = renderCustomerRegistrationEmail({
          customerName: customer.fullName,
          customerCode: customer.customerCode,
          businessName: tenant.name,
          submitMessage: versionDoc.submitMessage
        });

        await EmailService.send(
          {
            to: customer.email,
            subject: emailContent.subject,
            html: emailContent.html,
            text: emailContent.text
          },
          'CUSTOMER_REGISTRATION_CONFIRMATION'
        );
      } catch (err) {
        logger.warn({ err, customerId: customer._id }, 'Customer registration confirmation email delivery failed');
      }
    }

    // 7. Generate WhatsApp Click-to-Chat Handoff URL
    const cleanPhone = customer.normalizedPhone;
    const messageText = `Hi ${customer.firstName}, thank you for registering with ${tenant.name}! Your Customer ID is ${customer.customerCode}.`;
    const whatsappUrl = `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(messageText)}`;

    return {
      customer: {
        id: customer._id.toString(),
        customerCode: customer.customerCode,
        firstName: customer.firstName,
        lastName: customer.lastName,
        fullName: customer.fullName,
        phone: customer.phone,
        email: customer.email
      },
      whatsappUrl,
      submissionId: submission._id.toString(),
      isIdempotentReplay: false
    };
  }
}
