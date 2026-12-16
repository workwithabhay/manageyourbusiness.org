import { Types } from 'mongoose';
import { NotificationModel, INotification } from './notification.model';
import {
  NotificationPreferenceModel,
  INotificationPreference,
  PreferenceScope,
  buildDefaultCategoryPreferences
} from './notificationPreference.model';
import {
  NotificationDeliveryModel,
  INotificationDelivery
} from './notificationDelivery.model';
import {
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationPriority,
  NotificationRecipientType,
  NON_SUPPRESSIBLE_CATEGORIES,
  NON_SUPPRESSIBLE_EVENT_TYPES,
  ROUTINE_ATTENDANCE_EVENT_TYPES
} from './notification.enums';
import { NotificationChannelDispatcher } from './notification.channel';
import { renderNotificationEmail } from '../../integrations/email/templates/notificationTemplate';
import { TenantModel } from '../tenants/tenant.model';
import { TenantMembershipModel } from '../tenants/tenantMembership.model';
import { UserModel } from '../users/user.model';
import { CustomerModel } from '../customers/customer.model';
import { BranchModel } from '../branches/branch.model';
import { PlatformRole, TenantRole } from '../../shared/enums/roles.enum';
import { ForbiddenError, NotFoundError, ValidationError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { env } from '../../config/env';
import { logger } from '../../observability/logger';

const SENSITIVE_KEY_PATTERN = /password|otp|token|secret|cvv|card|pin|signature|apikey|auth/i;

export interface NotificationTriggerTarget {
  type: 'TENANT_STAFF' | 'SPECIFIC_USER' | 'CUSTOMER' | 'SUPER_ADMIN';
  roles?: TenantRole[];
  userId?: string | Types.ObjectId;
  customerId?: string | Types.ObjectId;
}

export interface NotificationTriggerInput {
  tenantId?: string | Types.ObjectId | null;
  branchId?: string | Types.ObjectId | null;
  category: NotificationCategory;
  eventType: string;
  priority?: NotificationPriority;
  title: string;
  message: string;
  actionUrl?: string;
  entityType?: string;
  entityId?: string;
  metadata?: Record<string, unknown>;
  idempotencyKey?: string;
  emailDetails?: Array<{ label: string; value: string }>;
  ctaLabel?: string;
  channels?: NotificationChannel[];
  target: NotificationTriggerTarget;
}

export interface NotificationActorContext {
  userId: string | Types.ObjectId;
  tenantId?: string | Types.ObjectId | null;
  role?: string;
  isSuperAdmin?: boolean;
  userEmail?: string;
}

export class NotificationService {
  private static indexesReadyPromise: Promise<void> | null = null;

  public static async ensureIndexesReady(): Promise<void> {
    if (!this.indexesReadyPromise) {
      this.indexesReadyPromise = Promise.all([
        NotificationModel.init(),
        NotificationDeliveryModel.init()
      ])
        .then(() => undefined)
        .catch(() => {
          this.indexesReadyPromise = null;
        });
    }
    await this.indexesReadyPromise;
  }

  /**
   * Formats integer paise to human-readable INR without floating-point accumulation.
   */
  public static formatInrFromPaise(amountPaise: number): string {
    const safePaise = Math.round(Number(amountPaise) || 0);
    const sign = safePaise < 0 ? '-' : '';
    const absPaise = Math.abs(safePaise);
    const rupees = Math.floor(absPaise / 100);
    const remainder = absPaise % 100;
    const rupeeFormatted = rupees.toLocaleString('en-IN');
    if (remainder === 0) {
      return `${sign}₹${rupeeFormatted}`;
    }
    return `${sign}₹${rupeeFormatted}.${String(remainder).padStart(2, '0')}`;
  }

  public static formatDateInTenantTimezone(date: Date, timezone: string = 'Asia/Kolkata'): string {
    try {
      return new Intl.DateTimeFormat('en-IN', {
        timeZone: timezone || 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        year: 'numeric'
      }).format(date);
    } catch {
      return date.toISOString().slice(0, 10);
    }
  }

  /**
   * Accepts only safe internal application paths (no protocol, no protocol-relative URLs, no JS URIs).
   */
  public static sanitizeActionUrl(rawUrl?: string): string | undefined {
    if (!rawUrl) return undefined;
    const trimmed = rawUrl.trim();
    if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
      return undefined;
    }
    if (/[\r\n]/.test(trimmed) || /^(?:javascript|data|vbscript|http|https):/i.test(trimmed)) {
      return undefined;
    }
    return trimmed.slice(0, 300);
  }

  public static sanitizeMetadata(raw?: Record<string, unknown>): Record<string, unknown> {
    if (!raw || typeof raw !== 'object') return {};
    const sanitized: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(raw)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) continue;
      if (value === undefined) continue;
      if (typeof value === 'string') {
        sanitized[key] = value.slice(0, 300);
      } else if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
        sanitized[key] = value;
      }
    }
    return sanitized;
  }

  public static isCriticalAlert(category: NotificationCategory, eventType: string, priority?: NotificationPriority): boolean {
    return (
      priority === NotificationPriority.CRITICAL ||
      NON_SUPPRESSIBLE_CATEGORIES.has(category) ||
      NON_SUPPRESSIBLE_EVENT_TYPES.has(eventType.toUpperCase())
    );
  }

  private static toObjectId(id: string | Types.ObjectId): Types.ObjectId {
    return typeof id === 'string' ? new Types.ObjectId(id) : id;
  }

  /**
   * Resolves effective notification preference combining tenant defaults and user/customer overrides.
   */
  public static async getEffectivePreference(
    tenantId: string | Types.ObjectId,
    scope: PreferenceScope,
    userId?: string | Types.ObjectId | null,
    customerId?: string | Types.ObjectId | null
  ): Promise<{
    channels: { inApp: boolean; email: boolean; whatsapp: boolean };
    routineAttendanceAlertsEnabled: boolean;
    categoryPreferences: ReturnType<typeof buildDefaultCategoryPreferences>;
    branchIds: string[];
    quietHours: { enabled: boolean; startHour: number; endHour: number; timezone: string };
  }> {
    const tId = this.toObjectId(tenantId);
    const tenantDefault = await NotificationPreferenceModel.findOne({
      tenantId: tId,
      scope: 'TENANT_DEFAULT'
    }).lean();

    const specific =
      scope !== 'TENANT_DEFAULT'
        ? await NotificationPreferenceModel.findOne({
            tenantId: tId,
            scope,
            ...(userId ? { userId: this.toObjectId(userId) } : {}),
            ...(customerId ? { customerId: this.toObjectId(customerId) } : {})
          }).lean()
        : null;

    const defaults = buildDefaultCategoryPreferences();
    const tenantCats = (tenantDefault?.categoryPreferences || {}) as Record<
      string,
      { inApp?: boolean; email?: boolean }
    >;
    const specificCats = (specific?.categoryPreferences || {}) as Record<
      string,
      { inApp?: boolean; email?: boolean }
    >;

    const mergedCats = { ...defaults };
    for (const cat of Object.values(NotificationCategory)) {
      mergedCats[cat] = {
        inApp:
          specificCats[cat]?.inApp ??
          tenantCats[cat]?.inApp ??
          defaults[cat].inApp,
        email:
          specificCats[cat]?.email ??
          tenantCats[cat]?.email ??
          defaults[cat].email
      };
    }

    return {
      channels: {
        inApp: specific?.channels?.inApp ?? tenantDefault?.channels?.inApp ?? true,
        email: specific?.channels?.email ?? tenantDefault?.channels?.email ?? true,
        whatsapp: specific?.channels?.whatsapp ?? tenantDefault?.channels?.whatsapp ?? false
      },
      routineAttendanceAlertsEnabled:
        specific?.routineAttendanceAlertsEnabled ??
        tenantDefault?.routineAttendanceAlertsEnabled ??
        true,
      categoryPreferences: mergedCats,
      branchIds: (specific?.branchIds || []).map((id) => id.toString()),
      quietHours: {
        enabled: specific?.quietHours?.enabled ?? tenantDefault?.quietHours?.enabled ?? false,
        startHour: specific?.quietHours?.startHour ?? tenantDefault?.quietHours?.startHour ?? 22,
        endHour: specific?.quietHours?.endHour ?? tenantDefault?.quietHours?.endHour ?? 7,
        timezone:
          specific?.quietHours?.timezone ||
          tenantDefault?.quietHours?.timezone ||
          'Asia/Kolkata'
      }
    };
  }

  private static shouldDeliverForChannel(params: {
    channel: 'inApp' | 'email';
    category: NotificationCategory;
    eventType: string;
    priority: NotificationPriority;
    branchId?: string | null;
    preference: Awaited<ReturnType<typeof NotificationService.getEffectivePreference>>;
  }): boolean {
    if (this.isCriticalAlert(params.category, params.eventType, params.priority)) {
      return true;
    }

    // Routine attendance mute control
    if (
      ROUTINE_ATTENDANCE_EVENT_TYPES.has(params.eventType.toUpperCase()) &&
      !params.preference.routineAttendanceAlertsEnabled
    ) {
      return false;
    }

    // Branch subscription filter (when user explicitly subscribed to specific branches)
    if (
      params.branchId &&
      params.preference.branchIds.length > 0 &&
      !params.preference.branchIds.includes(params.branchId)
    ) {
      return false;
    }

    if (!params.preference.channels[params.channel]) {
      return false;
    }

    const catSetting = params.preference.categoryPreferences[params.category];
    if (catSetting && catSetting[params.channel] === false) {
      return false;
    }

    return true;
  }

  private static resolveFrontendBaseUrl(): string {
    return (env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');
  }

  /**
   * Central fail-safe notification dispatch entry point.
   * Never throws into calling transactional/business services.
   */
  public static async trigger(input: NotificationTriggerInput): Promise<{
    inAppCreated: number;
    emailsQueued: number;
  }> {
    let inAppCreated = 0;
    let emailsQueued = 0;

    try {
      await this.ensureIndexesReady();
      const eventType = input.eventType.trim().toUpperCase();
      const priority = input.priority || NotificationPriority.MEDIUM;
      const safeActionUrl = this.sanitizeActionUrl(input.actionUrl);
      const safeMetadata = this.sanitizeMetadata(input.metadata);
      const requestedChannels = input.channels || [
        NotificationChannel.IN_APP,
        NotificationChannel.EMAIL
      ];

      let tenantName = '100Cr Platform';
      let tenantObjectId: Types.ObjectId | null = null;
      if (input.tenantId) {
        tenantObjectId = this.toObjectId(input.tenantId);
        const tenant = await TenantModel.findById(tenantObjectId).select('name').lean();
        if (tenant?.name) tenantName = tenant.name;
      }

      const branchObjectId = input.branchId ? this.toObjectId(input.branchId) : null;
      const branchIdStr = branchObjectId ? branchObjectId.toString() : null;

      interface ResolvedRecipient {
        recipientType: NotificationRecipientType;
        userId?: Types.ObjectId;
        customerId?: Types.ObjectId;
        platformRole?: 'SUPER_ADMIN';
        email?: string;
        name?: string;
        recipientKey: string;
        preferenceScope?: PreferenceScope;
      }

      const recipients: ResolvedRecipient[] = [];

      if (input.target.type === 'TENANT_STAFF' && tenantObjectId) {
        const roles =
          input.target.roles && input.target.roles.length > 0
            ? input.target.roles
            : [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER];

        const memberships = await TenantMembershipModel.find({
          tenantId: tenantObjectId,
          status: 'ACTIVE',
          role: { $in: roles.filter((r) => r !== TenantRole.CUSTOMER) }
        }).lean();

        const userIds = memberships.map((m) => m.userId);
        if (userIds.length > 0) {
          const users = await UserModel.find({
            _id: { $in: userIds },
            status: 'ACTIVE'
          })
            .select('_id name email')
            .lean();

          for (const user of users) {
            recipients.push({
              recipientType: NotificationRecipientType.STAFF_USER,
              userId: user._id,
              email: user.email,
              name: user.name,
              recipientKey: `USER:${user._id.toString()}`,
              preferenceScope: 'USER'
            });
          }
        }
      } else if (input.target.type === 'SPECIFIC_USER' && input.target.userId) {
        const uId = this.toObjectId(input.target.userId);
        const user = await UserModel.findOne({ _id: uId, status: 'ACTIVE' })
          .select('_id name email')
          .lean();
        if (user) {
          recipients.push({
            recipientType: NotificationRecipientType.STAFF_USER,
            userId: user._id,
            email: user.email,
            name: user.name,
            recipientKey: `USER:${user._id.toString()}`,
            preferenceScope: 'USER'
          });
        }
      } else if (
        input.target.type === 'CUSTOMER' &&
        input.target.customerId &&
        tenantObjectId
      ) {
        const cId = this.toObjectId(input.target.customerId);
        const customer = await CustomerModel.findOne({
          _id: cId,
          tenantId: tenantObjectId
        })
          .select('_id fullName email userId')
          .lean();

        if (customer) {
          recipients.push({
            recipientType: NotificationRecipientType.CUSTOMER,
            customerId: customer._id,
            userId: customer.userId || undefined,
            email: customer.email || undefined,
            name: customer.fullName,
            recipientKey: `CUST:${customer._id.toString()}`,
            preferenceScope: 'CUSTOMER'
          });
        }
      } else if (input.target.type === 'SUPER_ADMIN') {
        const rawList = env.SUPER_ADMIN_EMAILS || env.SUPER_ADMIN_EMAIL || '';
        const allowlisted = rawList
          .split(',')
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean);

        const admins = await UserModel.find({
          platformRole: PlatformRole.SUPER_ADMIN,
          status: 'ACTIVE'
        })
          .select('_id name email')
          .lean();

        for (const admin of admins) {
          if (allowlisted.length > 0 && !allowlisted.includes(admin.email.toLowerCase())) {
            continue;
          }
          recipients.push({
            recipientType: NotificationRecipientType.SUPER_ADMIN,
            userId: admin._id,
            platformRole: 'SUPER_ADMIN',
            email: admin.email,
            name: admin.name,
            recipientKey: `SA:${admin._id.toString()}`
          });
        }
      }

      for (const recipient of recipients) {
        let pref: Awaited<ReturnType<typeof NotificationService.getEffectivePreference>> | null =
          null;
        if (tenantObjectId && recipient.preferenceScope) {
          pref = await this.getEffectivePreference(
            tenantObjectId,
            recipient.preferenceScope,
            recipient.recipientType === NotificationRecipientType.STAFF_USER
              ? recipient.userId
              : null,
            recipient.recipientType === NotificationRecipientType.CUSTOMER
              ? recipient.customerId
              : null
          );
        }

        const allowInApp =
          requestedChannels.includes(NotificationChannel.IN_APP) &&
          (!pref ||
            this.shouldDeliverForChannel({
              channel: 'inApp',
              category: input.category,
              eventType,
              priority,
              branchId: branchIdStr,
              preference: pref
            }));

        const allowEmail =
          requestedChannels.includes(NotificationChannel.EMAIL) &&
          Boolean(recipient.email) &&
          (!pref ||
            this.shouldDeliverForChannel({
              channel: 'email',
              category: input.category,
              eventType,
              priority,
              branchId: branchIdStr,
              preference: pref
            }));

        let createdNotificationId: Types.ObjectId | null = null;

        if (allowInApp) {
          if (input.idempotencyKey) {
            const alreadySent = await NotificationModel.exists({
              recipientKey: recipient.recipientKey,
              idempotencyKey: input.idempotencyKey
            });
            if (alreadySent) {
              continue;
            }
          }
          // Customers without login user account still have CUSTOMER scoped inbox record;
          // Super Admin records never hold a tenantId.
          try {
            const notif = await NotificationModel.create({
              tenantId:
                recipient.recipientType === NotificationRecipientType.SUPER_ADMIN
                  ? null
                  : tenantObjectId,
              branchId:
                recipient.recipientType === NotificationRecipientType.SUPER_ADMIN
                  ? null
                  : branchObjectId,
              recipientType: recipient.recipientType,
              recipientUserId: recipient.userId || null,
              recipientCustomerId: recipient.customerId || null,
              recipientPlatformRole: recipient.platformRole || null,
              recipientKey: recipient.recipientKey,
              category: input.category,
              eventType,
              priority,
              title: input.title.trim().slice(0, 180),
              message: input.message.trim().slice(0, 1000),
              actionUrl: safeActionUrl,
              entityType: input.entityType,
              entityId: input.entityId,
              metadata: safeMetadata,
              idempotencyKey: input.idempotencyKey
            });
            createdNotificationId = notif._id;
            inAppCreated += 1;
          } catch (err: unknown) {
            if ((err as { code?: number })?.code === 11000) {
              // Idempotent duplicate prevented cleanly
              continue;
            }
            logger.error(
              { err, eventType, recipientKey: recipient.recipientKey },
              'Failed to create in-app notification'
            );
          }
        }

        if (allowEmail && recipient.email) {
          const rendered = renderNotificationEmail({
            businessName:
              recipient.recipientType === NotificationRecipientType.SUPER_ADMIN
                ? '100Cr Platform'
                : tenantName,
            recipientName: recipient.name,
            categoryLabel: input.category,
            title: input.title,
            message: input.message,
            priority,
            ctaLabel: input.ctaLabel || (safeActionUrl ? 'View Details' : undefined),
            ctaUrl: safeActionUrl
              ? `${this.resolveFrontendBaseUrl()}/dashboard?route=${encodeURIComponent(safeActionUrl)}`
              : undefined,
            details: input.emailDetails
          });

          const delivery = await NotificationChannelDispatcher.enqueueAndSendEmail({
            notificationId: createdNotificationId,
            tenantId:
              recipient.recipientType === NotificationRecipientType.SUPER_ADMIN
                ? null
                : tenantObjectId,
            recipientType: recipient.recipientType,
            recipientEmail: recipient.email,
            category: input.category,
            eventType,
            priority,
            subject: rendered.subject,
            textBody: rendered.text,
            htmlBody: rendered.html,
            templateName: `notif_${eventType.toLowerCase()}`,
            idempotencyKey: input.idempotencyKey
          });
          if (delivery) emailsQueued += 1;
        }
      }
    } catch (err) {
      logger.error({ err, eventType: input.eventType }, 'Non-blocking notification trigger error');
    }

    return { inAppCreated, emailsQueued };
  }

  private static async buildInboxFilter(actor: NotificationActorContext) {
    if (actor.isSuperAdmin) {
      return {
        recipientType: NotificationRecipientType.SUPER_ADMIN,
        recipientUserId: this.toObjectId(actor.userId),
        tenantId: null
      };
    }

    if (!actor.tenantId) {
      throw new ForbiddenError('Business context required', ErrorCodes.TENANT_NOT_FOUND);
    }

    const tId = this.toObjectId(actor.tenantId);
    const uId = this.toObjectId(actor.userId);

    if (actor.role === TenantRole.CUSTOMER) {
      const customer = await CustomerModel.findOne({
        tenantId: tId,
        $or: [
          { userId: uId },
          ...(actor.userEmail ? [{ normalizedEmail: actor.userEmail.toLowerCase().trim() }] : [])
        ]
      })
        .select('_id')
        .lean();

      if (!customer) {
        // Customer profile not linked -> empty safe filter
        return {
          tenantId: tId,
          recipientType: NotificationRecipientType.CUSTOMER,
          recipientCustomerId: new Types.ObjectId('000000000000000000000000')
        };
      }

      return {
        tenantId: tId,
        recipientType: NotificationRecipientType.CUSTOMER,
        recipientCustomerId: customer._id
      };
    }

    return {
      tenantId: tId,
      recipientType: NotificationRecipientType.STAFF_USER,
      recipientUserId: uId
    };
  }

  public static async listNotifications(
    actor: NotificationActorContext,
    query: {
      page?: number;
      pageSize?: number;
      category?: NotificationCategory;
      priority?: NotificationPriority;
      isRead?: boolean;
      branchId?: string;
      search?: string;
    }
  ) {
    const page = query.page || 1;
    const pageSize = query.pageSize || 20;
    const baseFilter = await this.buildInboxFilter(actor);

    const filter: Record<string, unknown> = {
      ...baseFilter,
      isDismissed: false
    };

    if (query.category) filter.category = query.category;
    if (query.priority) filter.priority = query.priority;
    if (typeof query.isRead === 'boolean') filter.isRead = query.isRead;
    if (query.branchId && !actor.isSuperAdmin) {
      filter.branchId = this.toObjectId(query.branchId);
    }
    if (query.search) {
      const escaped = query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { title: { $regex: escaped, $options: 'i' } },
        { message: { $regex: escaped, $options: 'i' } }
      ];
    }

    const [items, total, unreadCount] = await Promise.all([
      NotificationModel.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize),
      NotificationModel.countDocuments(filter),
      NotificationModel.countDocuments({
        ...baseFilter,
        isDismissed: false,
        isRead: false
      })
    ]);

    return {
      items,
      unreadCount,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize))
      }
    };
  }

  public static async getUnreadCount(actor: NotificationActorContext): Promise<number> {
    const baseFilter = await this.buildInboxFilter(actor);
    return NotificationModel.countDocuments({
      ...baseFilter,
      isDismissed: false,
      isRead: false
    });
  }

  public static async getNotificationById(
    id: string,
    actor: NotificationActorContext
  ): Promise<INotification> {
    const baseFilter = await this.buildInboxFilter(actor);
    const notification = await NotificationModel.findOne({
      _id: this.toObjectId(id),
      ...baseFilter,
      isDismissed: false
    });

    if (!notification) {
      throw new NotFoundError('Notification not found', ErrorCodes.RESOURCE_NOT_FOUND);
    }

    return notification;
  }

  public static async markAsRead(
    id: string,
    actor: NotificationActorContext
  ): Promise<INotification> {
    const baseFilter = await this.buildInboxFilter(actor);
    const notification = await NotificationModel.findOneAndUpdate(
      {
        _id: this.toObjectId(id),
        ...baseFilter,
        isDismissed: false
      },
      {
        $set: {
          isRead: true,
          readAt: new Date()
        }
      },
      { returnDocument: 'after' }
    );

    if (!notification) {
      throw new NotFoundError('Notification not found', ErrorCodes.RESOURCE_NOT_FOUND);
    }

    return notification;
  }

  public static async markAllAsRead(
    actor: NotificationActorContext,
    filters?: { category?: NotificationCategory; branchId?: string }
  ): Promise<{ modifiedCount: number }> {
    const baseFilter = await this.buildInboxFilter(actor);
    const query: Record<string, unknown> = {
      ...baseFilter,
      isDismissed: false,
      isRead: false
    };

    if (filters?.category) query.category = filters.category;
    if (filters?.branchId && !actor.isSuperAdmin) {
      query.branchId = this.toObjectId(filters.branchId);
    }

    const res = await NotificationModel.updateMany(query, {
      $set: { isRead: true, readAt: new Date() }
    });

    return { modifiedCount: res.modifiedCount || 0 };
  }

  public static async dismissNotification(
    id: string,
    actor: NotificationActorContext
  ): Promise<{ dismissed: boolean }> {
    const baseFilter = await this.buildInboxFilter(actor);
    const updated = await NotificationModel.findOneAndUpdate(
      {
        _id: this.toObjectId(id),
        ...baseFilter,
        isDismissed: false
      },
      {
        $set: {
          isDismissed: true,
          dismissedAt: new Date()
        }
      },
      { returnDocument: 'after' }
    );

    if (!updated) {
      throw new NotFoundError('Notification not found', ErrorCodes.RESOURCE_NOT_FOUND);
    }

    return { dismissed: true };
  }

  public static async getPreferencesForActor(actor: NotificationActorContext) {
    if (!actor.tenantId) {
      throw new ForbiddenError('Business context required', ErrorCodes.TENANT_NOT_FOUND);
    }
    const tId = this.toObjectId(actor.tenantId);

    const [userEffective, tenantDefaults] = await Promise.all([
      this.getEffectivePreference(
        tId,
        actor.role === TenantRole.CUSTOMER ? 'CUSTOMER' : 'USER',
        actor.role === TenantRole.CUSTOMER ? null : actor.userId,
        null
      ),
      this.getEffectivePreference(tId, 'TENANT_DEFAULT')
    ]);

    return {
      userPreferences: userEffective,
      tenantDefaults,
      nonSuppressibleCategories: Array.from(NON_SUPPRESSIBLE_CATEGORIES),
      nonSuppressibleEventTypes: Array.from(NON_SUPPRESSIBLE_EVENT_TYPES)
    };
  }

  public static async updatePreferences(
    actor: NotificationActorContext,
    payload: {
      scope?: 'USER' | 'TENANT_DEFAULT';
      channels?: { inApp?: boolean; email?: boolean; whatsapp?: boolean };
      routineAttendanceAlertsEnabled?: boolean;
      categoryPreferences?: Partial<
        Record<NotificationCategory, { inApp?: boolean; email?: boolean }>
      >;
      branchIds?: string[];
      quietHours?: {
        enabled?: boolean;
        startHour?: number;
        endHour?: number;
        timezone?: string;
      };
    }
  ) {
    if (!actor.tenantId) {
      throw new ForbiddenError('Business context required', ErrorCodes.TENANT_NOT_FOUND);
    }

    const scope: PreferenceScope = payload.scope === 'TENANT_DEFAULT' ? 'TENANT_DEFAULT' : 'USER';
    if (
      scope === 'TENANT_DEFAULT' &&
      actor.role !== TenantRole.OWNER &&
      actor.role !== TenantRole.ADMIN
    ) {
      throw new ForbiddenError(
        'Only business Owners or Admins can modify business-wide notification defaults.',
        ErrorCodes.AUTH_FORBIDDEN
      );
    }

    const tId = this.toObjectId(actor.tenantId);
    const uId = scope === 'USER' ? this.toObjectId(actor.userId) : null;

    if (payload.branchIds && payload.branchIds.length > 0) {
      const validCount = await BranchModel.countDocuments({
        _id: { $in: payload.branchIds.map((b) => this.toObjectId(b)) },
        tenantId: tId
      });
      if (validCount !== payload.branchIds.length) {
        throw new ValidationError('One or more selected branches do not belong to your business');
      }
    }

    let doc: INotificationPreference | null = await NotificationPreferenceModel.findOne({
      tenantId: tId,
      scope,
      userId: uId,
      customerId: null
    });

    if (!doc) {
      doc = new NotificationPreferenceModel({
        tenantId: tId,
        scope,
        userId: uId,
        customerId: null,
        categoryPreferences: buildDefaultCategoryPreferences()
      });
    }

    if (payload.channels) {
      if (typeof payload.channels.inApp === 'boolean') {
        doc.channels.inApp = payload.channels.inApp;
      }
      if (typeof payload.channels.email === 'boolean') {
        doc.channels.email = payload.channels.email;
      }
      if (typeof payload.channels.whatsapp === 'boolean') {
        doc.channels.whatsapp = payload.channels.whatsapp;
      }
    }

    if (typeof payload.routineAttendanceAlertsEnabled === 'boolean') {
      doc.routineAttendanceAlertsEnabled = payload.routineAttendanceAlertsEnabled;
    }

    if (payload.categoryPreferences) {
      const current = {
        ...buildDefaultCategoryPreferences(),
        ...(doc.categoryPreferences || {})
      };
      for (const [catKey, val] of Object.entries(payload.categoryPreferences)) {
        const cat = catKey as NotificationCategory;
        if (!val) continue;
        // Security category cannot be turned off
        if (NON_SUPPRESSIBLE_CATEGORIES.has(cat)) {
          current[cat] = { inApp: true, email: true };
          continue;
        }
        current[cat] = {
          inApp: typeof val.inApp === 'boolean' ? val.inApp : current[cat].inApp,
          email: typeof val.email === 'boolean' ? val.email : current[cat].email
        };
      }
      doc.categoryPreferences = current;
      doc.markModified('categoryPreferences');
    }

    if (Array.isArray(payload.branchIds)) {
      doc.branchIds = payload.branchIds.map((id) => this.toObjectId(id));
    }

    if (payload.quietHours) {
      if (typeof payload.quietHours.enabled === 'boolean') {
        doc.quietHours.enabled = payload.quietHours.enabled;
      }
      if (typeof payload.quietHours.startHour === 'number') {
        doc.quietHours.startHour = payload.quietHours.startHour;
      }
      if (typeof payload.quietHours.endHour === 'number') {
        doc.quietHours.endHour = payload.quietHours.endHour;
      }
      if (payload.quietHours.timezone) {
        doc.quietHours.timezone = payload.quietHours.timezone;
      }
    }

    doc.updatedBy = this.toObjectId(actor.userId);
    await doc.save();

    return this.getPreferencesForActor(actor);
  }

  public static async listDeliveries(
    tenantId: string | Types.ObjectId | null,
    query: {
      page?: number;
      pageSize?: number;
      status?: NotificationDeliveryStatus | string;
      category?: NotificationCategory;
      isSuperAdmin?: boolean;
    }
  ) {
    const page = query.page || 1;
    const pageSize = query.pageSize || 20;

    const filter: Record<string, unknown> = query.isSuperAdmin
      ? { recipientType: NotificationRecipientType.SUPER_ADMIN }
      : { tenantId: this.toObjectId(tenantId!) };

    if (query.status) filter.status = query.status;
    if (query.category) filter.category = query.category;

    const [items, total] = await Promise.all([
      NotificationDeliveryModel.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize),
      NotificationDeliveryModel.countDocuments(filter)
    ]);

    return {
      items,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize))
      }
    };
  }

  public static async retryDeliveryById(
    deliveryId: string,
    actor: NotificationActorContext
  ): Promise<INotificationDelivery> {
    const filter: Record<string, unknown> = {
      _id: this.toObjectId(deliveryId)
    };

    if (actor.isSuperAdmin) {
      filter.recipientType = NotificationRecipientType.SUPER_ADMIN;
    } else {
      if (!actor.tenantId) {
        throw new ForbiddenError('Business context required', ErrorCodes.TENANT_NOT_FOUND);
      }
      filter.tenantId = this.toObjectId(actor.tenantId);
    }

    const delivery = await NotificationDeliveryModel.findOne(filter);
    if (!delivery) {
      throw new NotFoundError('Delivery record not found', ErrorCodes.RESOURCE_NOT_FOUND);
    }

    if (delivery.status === NotificationDeliveryStatus.SENT) {
      return delivery;
    }

    // Permit manual retry even if maxAttempts was reached
    if (delivery.attempts >= delivery.maxAttempts) {
      delivery.maxAttempts = delivery.attempts + 1;
    }

    return NotificationChannelDispatcher.attemptEmailDelivery(delivery);
  }

  /**
   * Background retry worker for transient email failures.
   */
  public static async processPendingRetries(limit: number = 50): Promise<{
    processed: number;
    succeeded: number;
  }> {
    const now = new Date();
    const pending = await NotificationDeliveryModel.find({
      channel: NotificationChannel.EMAIL,
      status: NotificationDeliveryStatus.RETRYING,
      nextRetryAt: { $lte: now },
      $expr: { $lt: ['$attempts', '$maxAttempts'] }
    })
      .sort({ nextRetryAt: 1 })
      .limit(limit);

    let processed = 0;
    let succeeded = 0;
    for (const delivery of pending) {
      processed += 1;
      const updated = await NotificationChannelDispatcher.attemptEmailDelivery(delivery);
      if (updated.status === NotificationDeliveryStatus.SENT) {
        succeeded += 1;
      }
    }

    return { processed, succeeded };
  }
}
