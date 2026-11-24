import mongoose, { Types } from 'mongoose';
import { RegistrationFormModel, IRegistrationForm } from './registrationForm.model';
import { RegistrationFormVersionModel, IRegistrationFormVersion } from './registrationFormVersion.model';
import { TenantModel } from '../tenants/tenant.model';
import { FormStatus, FormTemplateType } from '../../shared/enums/form.enum';
import { PREDEFINED_TEMPLATES } from './templates/predefinedTemplates';
import { CreateFormInput, UpdateFormInput, PublishFormInput } from './form.validation';
import { IFormFieldDefinition } from './formField.types';
import { CryptoUtil } from '../../shared/utils/crypto';
import { AppError, ValidationError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { AuditService } from '../../shared/audit/audit.service';

export class FormService {
  /**
   * Helper: Validate fields for unique keys and required identifiers
   */
  private static validateFormFields(fields: IFormFieldDefinition[]): void {
    if (!fields || fields.length === 0) {
      throw new ValidationError('A registration form must have at least one field.', {
        code: ErrorCodes.VALIDATION_ERROR
      });
    }

    const seenKeys = new Set<string>();
    let hasFirstName = false;
    let hasPhone = false;

    for (const field of fields) {
      const lowerKey = field.key.toLowerCase();
      if (seenKeys.has(lowerKey)) {
        throw new ValidationError(`Duplicate field key detected: '${field.key}'. Field keys must be unique.`, {
          code: ErrorCodes.FORM_DUPLICATE_KEY,
          duplicateKey: field.key
        });
      }
      seenKeys.add(lowerKey);

      if (field.key === 'firstName' && field.required) {
        hasFirstName = true;
      }
      if (field.key === 'phone' && field.required) {
        hasPhone = true;
      }
    }

    if (!hasFirstName || !hasPhone) {
      throw new ValidationError(
        "A registration form must include 'firstName' and 'phone' marked as required fields to ensure customer records can be generated.",
        { code: ErrorCodes.FORM_VALIDATION_ERROR }
      );
    }
  }

  /**
   * List all forms for a tenant
   */
  public static async listForms(tenantId: string | Types.ObjectId) {
    return RegistrationFormModel.find({
      tenantId: new Types.ObjectId(tenantId.toString()),
      status: { $ne: FormStatus.ARCHIVED }
    }).sort({ createdAt: -1 });
  }

  /**
   * Get form by ID
   */
  public static async getFormById(
    tenantId: string | Types.ObjectId,
    formId: string
  ): Promise<IRegistrationForm> {
    const form = await RegistrationFormModel.findOne({
      _id: new Types.ObjectId(formId),
      tenantId: new Types.ObjectId(tenantId.toString())
    });

    if (!form) {
      throw new AppError(404, 'Registration form not found', ErrorCodes.FORM_NOT_FOUND);
    }

    return form;
  }

  /**
   * Create a new form (from template or custom)
   */
  public static async createForm(
    tenantId: string | Types.ObjectId,
    userId: string | Types.ObjectId,
    input: CreateFormInput,
    metadata?: { ipAddress?: string; userAgent?: string; requestId?: string }
  ): Promise<IRegistrationForm> {
    const tId = new Types.ObjectId(tenantId.toString());
    const uId = new Types.ObjectId(userId.toString());

    let formFields: IFormFieldDefinition[] = input.fields || [];

    // If fields omitted, populate from predefined template
    if (formFields.length === 0 && input.templateType !== FormTemplateType.CUSTOM) {
      const template = PREDEFINED_TEMPLATES[input.templateType];
      if (template) {
        formFields = [...template.fields];
      }
    }

    this.validateFormFields(formFields);

    const publicToken = CryptoUtil.generatePublicToken();

    const form = await RegistrationFormModel.create({
      tenantId: tId,
      name: input.name,
      templateType: input.templateType,
      description: input.description,
      status: FormStatus.DRAFT,
      currentPublishedVersion: 0,
      publicToken,
      fields: formFields,
      submitMessage: input.submitMessage || 'Registration submitted successfully. Welcome to our facility!',
      createdBy: uId,
      updatedBy: uId
    });

    await AuditService.log({
      actorId: uId,
      actorType: 'USER',
      tenantId: tId,
      action: 'REGISTRATION_FORM_CREATED',
      resourceType: 'RegistrationForm',
      resourceId: form._id.toString(),
      requestId: metadata?.requestId,
      ipAddress: metadata?.ipAddress,
      userAgent: metadata?.userAgent
    });

    return form;
  }

  /**
   * Update an existing draft form
   */
  public static async updateForm(
    tenantId: string | Types.ObjectId,
    formId: string,
    userId: string | Types.ObjectId,
    input: UpdateFormInput,
    metadata?: { ipAddress?: string; userAgent?: string; requestId?: string }
  ): Promise<IRegistrationForm> {
    const form = await this.getFormById(tenantId, formId);

    if (form.status === FormStatus.ARCHIVED) {
      throw new AppError(400, 'Cannot modify an archived form', ErrorCodes.VALIDATION_ERROR);
    }

    if (input.fields) {
      this.validateFormFields(input.fields);
      form.fields = input.fields;
    }

    if (input.name !== undefined) form.name = input.name;
    if (input.description !== undefined) form.description = input.description;
    if (input.submitMessage !== undefined) form.submitMessage = input.submitMessage;

    form.updatedBy = new Types.ObjectId(userId.toString());
    await form.save();

    await AuditService.log({
      actorId: new Types.ObjectId(userId.toString()),
      actorType: 'USER',
      tenantId: new Types.ObjectId(tenantId.toString()),
      action: 'REGISTRATION_FORM_UPDATED',
      resourceType: 'RegistrationForm',
      resourceId: form._id.toString(),
      requestId: metadata?.requestId,
      ipAddress: metadata?.ipAddress,
      userAgent: metadata?.userAgent
    });

    return form;
  }

  /**
   * Publish a form version snapshot
   */
  public static async publishForm(
    tenantId: string | Types.ObjectId,
    formId: string,
    userId: string | Types.ObjectId,
    input?: PublishFormInput,
    metadata?: { ipAddress?: string; userAgent?: string; requestId?: string }
  ): Promise<{ form: IRegistrationForm; version: IRegistrationFormVersion }> {
    const form = await this.getFormById(tenantId, formId);

    if (form.status === FormStatus.ARCHIVED) {
      throw new AppError(400, 'Cannot publish an archived form', ErrorCodes.VALIDATION_ERROR);
    }

    this.validateFormFields(form.fields);

    const nextVersion = form.currentPublishedVersion + 1;
    const tId = new Types.ObjectId(tenantId.toString());
    const uId = new Types.ObjectId(userId.toString());

    if (!form.publicToken) {
      form.publicToken = CryptoUtil.generatePublicToken();
    }

    // Create immutable version snapshot
    const versionDoc = await RegistrationFormVersionModel.create({
      tenantId: tId,
      formId: form._id,
      version: nextVersion,
      title: input?.title || form.name,
      description: input?.description || form.description,
      fields: form.fields,
      submitMessage: input?.submitMessage || form.submitMessage,
      publishedAt: new Date(),
      publishedBy: uId
    });

    form.currentPublishedVersion = nextVersion;
    form.updatedBy = uId;
    await form.save();

    await AuditService.log({
      actorId: uId,
      actorType: 'USER',
      tenantId: tId,
      action: 'REGISTRATION_FORM_PUBLISHED',
      resourceType: 'RegistrationFormVersion',
      resourceId: versionDoc._id.toString(),
      metadata: { formId: form._id.toString(), version: nextVersion },
      requestId: metadata?.requestId,
      ipAddress: metadata?.ipAddress,
      userAgent: metadata?.userAgent
    });

    return { form, version: versionDoc };
  }

  /**
   * Activate form (Enforces atomic single-active-form constraint per tenant)
   */
  public static async activateForm(
    tenantId: string | Types.ObjectId,
    formId: string,
    userId: string | Types.ObjectId,
    metadata?: { ipAddress?: string; userAgent?: string; requestId?: string }
  ): Promise<IRegistrationForm> {
    const form = await this.getFormById(tenantId, formId);

    if (form.status === FormStatus.ARCHIVED) {
      throw new AppError(400, 'Cannot activate an archived form', ErrorCodes.VALIDATION_ERROR);
    }

    const tId = new Types.ObjectId(tenantId.toString());
    const uId = new Types.ObjectId(userId.toString());

    // If form has never been published, automatically publish version 1
    if (form.currentPublishedVersion === 0) {
      await this.publishForm(tenantId, formId, userId, undefined, metadata);
    }

    // Atomic transaction or sequence to ensure only one active form
    const mongoSession = await mongoose.startSession();
    try {
      const clientTopologyType = (mongoose.connection as any).client?.topology?.description?.type;
      const canUseTransactions = Boolean(
        clientTopologyType && clientTopologyType !== 'Single'
      );

      const executeActivation = async (sess?: mongoose.ClientSession) => {
        const opts = sess ? { session: sess } : {};

        // 1. Serialize concurrent activations by acquiring lock on tenant document
        await TenantModel.findByIdAndUpdate(
          tId,
          { $set: { activeFormId: form._id } },
          opts
        );

        // 2. Deactivate any currently active forms for this tenant
        await RegistrationFormModel.updateMany(
          { tenantId: tId, status: FormStatus.ACTIVE },
          { $set: { status: FormStatus.INACTIVE, updatedBy: uId } },
          opts
        );

        // 3. Set the target form to ACTIVE
        await RegistrationFormModel.updateOne(
          { _id: form._id, tenantId: tId },
          { $set: { status: FormStatus.ACTIVE, updatedBy: uId } },
          opts
        );
      };

      if (canUseTransactions) {
        await mongoSession.withTransaction(async () => {
          await executeActivation(mongoSession);
        });
      } else {
        await executeActivation();
      }
    } finally {
      await mongoSession.endSession();
    }

    const updatedForm = (await RegistrationFormModel.findById(form._id))!;

    await AuditService.log({
      actorId: uId,
      actorType: 'USER',
      tenantId: tId,
      action: 'REGISTRATION_FORM_ACTIVATED',
      resourceType: 'RegistrationForm',
      resourceId: form._id.toString(),
      requestId: metadata?.requestId,
      ipAddress: metadata?.ipAddress,
      userAgent: metadata?.userAgent
    });

    return updatedForm;
  }

  /**
   * Deactivate form
   */
  public static async deactivateForm(
    tenantId: string | Types.ObjectId,
    formId: string,
    userId: string | Types.ObjectId,
    metadata?: { ipAddress?: string; userAgent?: string; requestId?: string }
  ): Promise<IRegistrationForm> {
    const form = await this.getFormById(tenantId, formId);

    form.status = FormStatus.INACTIVE;
    form.updatedBy = new Types.ObjectId(userId.toString());
    await form.save();

    await AuditService.log({
      actorId: new Types.ObjectId(userId.toString()),
      actorType: 'USER',
      tenantId: new Types.ObjectId(tenantId.toString()),
      action: 'REGISTRATION_FORM_DEACTIVATED',
      resourceType: 'RegistrationForm',
      resourceId: form._id.toString(),
      requestId: metadata?.requestId,
      ipAddress: metadata?.ipAddress,
      userAgent: metadata?.userAgent
    });

    return form;
  }

  /**
   * Archive form
   */
  public static async archiveForm(
    tenantId: string | Types.ObjectId,
    formId: string,
    userId: string | Types.ObjectId,
    metadata?: { ipAddress?: string; userAgent?: string; requestId?: string }
  ): Promise<IRegistrationForm> {
    const form = await this.getFormById(tenantId, formId);

    if (form.status === FormStatus.ACTIVE) {
      throw new AppError(
        400,
        'Cannot archive an active form. Please activate another form or deactivate this form first.',
        ErrorCodes.VALIDATION_ERROR
      );
    }

    form.status = FormStatus.ARCHIVED;
    form.updatedBy = new Types.ObjectId(userId.toString());
    await form.save();

    await AuditService.log({
      actorId: new Types.ObjectId(userId.toString()),
      actorType: 'USER',
      tenantId: new Types.ObjectId(tenantId.toString()),
      action: 'REGISTRATION_FORM_ARCHIVED',
      resourceType: 'RegistrationForm',
      resourceId: form._id.toString(),
      requestId: metadata?.requestId,
      ipAddress: metadata?.ipAddress,
      userAgent: metadata?.userAgent
    });

    return form;
  }

  /**
   * Get version history for a form
   */
  public static async getFormVersions(tenantId: string | Types.ObjectId, formId: string) {
    const tId = new Types.ObjectId(tenantId.toString());
    const fId = new Types.ObjectId(formId);

    return RegistrationFormVersionModel.find({ tenantId: tId, formId: fId }).sort({
      version: -1
    });
  }

  /**
   * Get specific version snapshot
   */
  public static async getFormVersion(
    tenantId: string | Types.ObjectId,
    formId: string,
    version: number
  ): Promise<IRegistrationFormVersion> {
    const tId = new Types.ObjectId(tenantId.toString());
    const fId = new Types.ObjectId(formId);

    const versionDoc = await RegistrationFormVersionModel.findOne({
      tenantId: tId,
      formId: fId,
      version
    });

    if (!versionDoc) {
      throw new AppError(404, 'Form version not found', ErrorCodes.FORM_VERSION_NOT_FOUND);
    }

    return versionDoc;
  }

  /**
   * Get the currently active form for a tenant (with its published version)
   */
  public static async getActiveFormForTenant(tenantId: string | Types.ObjectId) {
    const tId = new Types.ObjectId(tenantId.toString());
    const activeForm = await RegistrationFormModel.findOne({
      tenantId: tId,
      status: FormStatus.ACTIVE
    });

    if (!activeForm) {
      return null;
    }

    const versionDoc = await RegistrationFormVersionModel.findOne({
      tenantId: tId,
      formId: activeForm._id,
      version: activeForm.currentPublishedVersion
    });

    return { form: activeForm, publishedVersion: versionDoc };
  }
}
