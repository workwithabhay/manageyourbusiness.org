import { Types } from 'mongoose';
import { ReviewFeedbackModel, IReviewFeedback } from './reviewFeedback.model';
import { ReviewInternalNoteModel, IReviewInternalNote } from './reviewInternalNote.model';
import { BranchModel } from '../branches/branch.model';
import { FeedbackStatus } from '../../shared/enums/review.enum';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { AuditService } from '../../shared/audit/audit.service';
import { NotificationService } from '../notifications/notification.service';
import {
  NotificationCategory,
  NotificationPriority
} from '../notifications/notification.enums';
import { TenantRole } from '../../shared/enums/roles.enum';

export interface ListFeedbackQuery {
  rating?: number;
  status?: FeedbackStatus;
  branchId?: string;
  startDate?: string;
  endDate?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface UpdateFeedbackStatusInput {
  status: FeedbackStatus;
  resolutionNotes?: string;
}

export interface ReviewAnalyticsQuery {
  branchId?: string;
  startDate?: string;
  endDate?: string;
}

export interface ReviewAnalyticsResult {
  totalCount: number;
  averageRating: number;
  ratingDistribution: {
    1: number;
    2: number;
    3: number;
    4: number;
    5: number;
  };
  statusBreakdown: Record<FeedbackStatus, number>;
  resolutionRatePercent: number;
  branchBreakdown: Array<{
    branchId: string | null;
    count: number;
    averageRating: number;
  }>;
  dailyTrends: Array<{
    date: string;
    count: number;
    averageRating: number;
  }>;
}

export class ReviewFeedbackService {
  /**
   * Lists customer feedback for a tenant with pagination and filters.
   */
  public static async listFeedback(
    tenantId: string | Types.ObjectId,
    query: ListFeedbackQuery
  ): Promise<{
    data: IReviewFeedback[];
    pagination: {
      page: number;
      pageSize: number;
      total: number;
      totalPages: number;
    };
  }> {
    const page = Math.max(1, query.page || 1);
    const limit = Math.max(1, Math.min(100, query.limit || 20));
    const skip = (page - 1) * limit;

    const filter: Record<string, unknown> = {
      tenantId: new Types.ObjectId(String(tenantId))
    };

    if (query.rating) {
      filter.rating = query.rating;
    }

    if (query.status) {
      filter.feedbackStatus = query.status;
    }

    if (query.branchId) {
      filter.branchId = new Types.ObjectId(query.branchId);
    }

    if (query.startDate || query.endDate) {
      const dateFilter: Record<string, Date> = {};
      if (query.startDate) dateFilter.$gte = new Date(query.startDate);
      if (query.endDate) dateFilter.$lte = new Date(query.endDate);
      filter.submittedAt = dateFilter;
    }

    if (query.search) {
      const searchRegex = new RegExp(query.search.trim(), 'i');
      filter.$or = [
        { customerName: searchRegex },
        { customerEmail: searchRegex },
        { customerPhone: searchRegex },
        { feedbackText: searchRegex }
      ];
    }

    const [data, total] = await Promise.all([
      ReviewFeedbackModel.find(filter)
        .populate('branchId', 'name isDefault')
        .populate('customerId', 'fullName customerCode phone')
        .populate('resolvedBy', 'name email')
        .sort({ submittedAt: -1 })
        .skip(skip)
        .limit(limit),
      ReviewFeedbackModel.countDocuments(filter)
    ]);

    return {
      data,
      pagination: {
        page,
        pageSize: limit,
        total,
        totalPages: Math.ceil(total / limit)
      }
    };
  }

  /**
   * Retrieves single feedback with internal notes attached.
   */
  public static async getFeedbackById(
    tenantId: string | Types.ObjectId,
    feedbackId: string
  ): Promise<{ feedback: IReviewFeedback; internalNotes: IReviewInternalNote[] }> {
    const feedback = await ReviewFeedbackModel.findOne({
      _id: new Types.ObjectId(feedbackId),
      tenantId: new Types.ObjectId(String(tenantId))
    })
      .populate('branchId', 'name isDefault')
      .populate('customerId', 'fullName customerCode phone')
      .populate('resolvedBy', 'name email');

    if (!feedback) {
      throw new AppError(404, 'Review feedback not found', ErrorCodes.REVIEW_NOT_FOUND);
    }

    const internalNotes = await ReviewInternalNoteModel.find({
      tenantId: new Types.ObjectId(String(tenantId)),
      feedbackId: feedback._id
    })
      .populate('staffId', 'name email')
      .sort({ createdAt: -1 });

    return {
      feedback,
      internalNotes
    };
  }

  /**
   * Updates feedback service recovery status.
   */
  public static async updateFeedbackStatus(
    tenantId: string | Types.ObjectId,
    feedbackId: string,
    staffId: string | Types.ObjectId,
    input: UpdateFeedbackStatusInput,
    clientIp?: string,
    userAgent?: string
  ): Promise<IReviewFeedback> {
    const feedback = await ReviewFeedbackModel.findOne({
      _id: new Types.ObjectId(feedbackId),
      tenantId: new Types.ObjectId(String(tenantId))
    });

    if (!feedback) {
      throw new AppError(404, 'Review feedback not found', ErrorCodes.REVIEW_NOT_FOUND);
    }

    const previousStatus = feedback.feedbackStatus;
    feedback.feedbackStatus = input.status;

    if (input.status === FeedbackStatus.RESOLVED || input.status === FeedbackStatus.CLOSED) {
      feedback.resolvedAt = new Date();
      feedback.resolvedBy = new Types.ObjectId(String(staffId));
      if (input.resolutionNotes) {
        feedback.resolutionNotes = input.resolutionNotes.trim();
      }
    }

    await feedback.save();

    await AuditService.log({
      actorId: staffId,
      actorType: 'USER',
      tenantId,
      action: 'FEEDBACK_STATUS_UPDATED',
      resourceType: 'ReviewFeedback',
      resourceId: feedback._id.toString(),
      metadata: {
        previousStatus,
        newStatus: input.status,
        resolutionNotes: input.resolutionNotes
      },
      ipAddress: clientIp,
      userAgent
    });

    void NotificationService.trigger({
      tenantId,
      branchId: feedback.branchId,
      category: NotificationCategory.REVIEW,
      eventType: 'FEEDBACK_STATUS_UPDATED',
      priority: NotificationPriority.LOW,
      title: `Feedback Status Updated (${input.status})`,
      message: `${feedback.rating}-star feedback moved from ${previousStatus} to ${input.status}.`,
      actionUrl: '/reviews',
      entityType: 'ReviewFeedback',
      entityId: feedback._id.toString(),
      target: {
        type: 'TENANT_STAFF',
        roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER]
      }
    });

    return feedback;
  }

  /**
   * Adds an internal staff note to feedback.
   */
  public static async addInternalNote(
    tenantId: string | Types.ObjectId,
    feedbackId: string,
    staffId: string | Types.ObjectId,
    note: string,
    clientIp?: string,
    userAgent?: string
  ): Promise<IReviewInternalNote> {
    const feedback = await ReviewFeedbackModel.findOne({
      _id: new Types.ObjectId(feedbackId),
      tenantId: new Types.ObjectId(String(tenantId))
    });

    if (!feedback) {
      throw new AppError(404, 'Review feedback not found', ErrorCodes.REVIEW_NOT_FOUND);
    }

    const internalNote = await ReviewInternalNoteModel.create({
      tenantId: new Types.ObjectId(String(tenantId)),
      feedbackId: new Types.ObjectId(feedbackId),
      staffId: new Types.ObjectId(String(staffId)),
      note: note.trim()
    });

    await AuditService.log({
      actorId: staffId,
      actorType: 'USER',
      tenantId,
      action: 'FEEDBACK_INTERNAL_NOTE_ADDED',
      resourceType: 'ReviewInternalNote',
      resourceId: internalNote._id.toString(),
      metadata: {
        feedbackId
      },
      ipAddress: clientIp,
      userAgent
    });

    return internalNote;
  }

  /**
   * Lists internal notes for a feedback record.
   */
  public static async getInternalNotes(
    tenantId: string | Types.ObjectId,
    feedbackId: string
  ): Promise<IReviewInternalNote[]> {
    return ReviewInternalNoteModel.find({
      tenantId: new Types.ObjectId(String(tenantId)),
      feedbackId: new Types.ObjectId(feedbackId)
    })
      .populate('staffId', 'name email')
      .sort({ createdAt: -1 });
  }

  /**
   * MongoDB aggregation pipeline computing review analytics and service recovery rates.
   */
  public static async getReviewAnalytics(
    tenantId: string | Types.ObjectId,
    query: ReviewAnalyticsQuery
  ): Promise<ReviewAnalyticsResult> {
    const matchStage: Record<string, unknown> = {
      tenantId: new Types.ObjectId(String(tenantId))
    };

    if (query.branchId) {
      if (!Types.ObjectId.isValid(query.branchId)) {
        throw new AppError(400, 'Invalid branch ID format', ErrorCodes.VALIDATION_ERROR);
      }
      const branch = await BranchModel.findOne({
        _id: new Types.ObjectId(query.branchId),
        tenantId: new Types.ObjectId(String(tenantId))
      });
      if (!branch) {
        throw new AppError(404, 'Branch not found or belongs to another business', ErrorCodes.RESOURCE_NOT_FOUND);
      }
      matchStage.branchId = new Types.ObjectId(query.branchId);
    }

    if (query.startDate || query.endDate) {
      const dateFilter: Record<string, Date> = {};
      if (query.startDate) dateFilter.$gte = new Date(query.startDate);
      if (query.endDate) dateFilter.$lte = new Date(query.endDate);
      matchStage.submittedAt = dateFilter;
    }

    const [aggregationResult] = await ReviewFeedbackModel.aggregate([
      { $match: matchStage },
      {
        $facet: {
          summary: [
            {
              $group: {
                _id: null,
                totalCount: { $sum: 1 },
                averageRating: { $avg: '$rating' }
              }
            }
          ],
          ratingDistribution: [
            {
              $group: {
                _id: '$rating',
                count: { $sum: 1 }
              }
            },
            { $sort: { _id: 1 } }
          ],
          statusBreakdown: [
            {
              $group: {
                _id: '$feedbackStatus',
                count: { $sum: 1 }
              }
            }
          ],
          branchBreakdown: [
            {
              $group: {
                _id: '$branchId',
                count: { $sum: 1 },
                averageRating: { $avg: '$rating' }
              }
            }
          ],
          dailyTrends: [
            {
              $group: {
                _id: {
                  $dateToString: { format: '%Y-%m-%d', date: '$submittedAt' }
                },
                count: { $sum: 1 },
                averageRating: { $avg: '$rating' }
              }
            },
            { $sort: { _id: 1 } },
            { $limit: 30 }
          ]
        }
      }
    ]);

    const summary = aggregationResult?.summary?.[0] || { totalCount: 0, averageRating: 0 };
    const totalCount: number = summary.totalCount;
    const averageRating: number = Math.round((summary.averageRating || 0) * 100) / 100;

    // Rating distribution initialized to 0
    const ratingDistribution: { 1: number; 2: number; 3: number; 4: number; 5: number } = {
      1: 0,
      2: 0,
      3: 0,
      4: 0,
      5: 0
    };

    for (const item of aggregationResult?.ratingDistribution || []) {
      const r = item._id as 1 | 2 | 3 | 4 | 5;
      if (r >= 1 && r <= 5) {
        ratingDistribution[r] = item.count;
      }
    }

    // Status breakdown initialized to 0
    const statusBreakdown: Record<FeedbackStatus, number> = {
      [FeedbackStatus.NEW]: 0,
      [FeedbackStatus.UNDER_REVIEW]: 0,
      [FeedbackStatus.CONTACTED]: 0,
      [FeedbackStatus.RESOLVED]: 0,
      [FeedbackStatus.CLOSED]: 0
    };

    for (const item of aggregationResult?.statusBreakdown || []) {
      const status = item._id as FeedbackStatus;
      if (status in statusBreakdown) {
        statusBreakdown[status] = item.count;
      }
    }

    // Service recovery resolution rate: (RESOLVED + CLOSED) / totalCount * 100
    const resolvedOrClosedCount = statusBreakdown[FeedbackStatus.RESOLVED] + statusBreakdown[FeedbackStatus.CLOSED];
    const resolutionRatePercent = totalCount > 0
      ? Math.round((resolvedOrClosedCount / totalCount) * 10000) / 100
      : 0;

    const branchBreakdown = (aggregationResult?.branchBreakdown || []).map(
      (b: { _id: Types.ObjectId | null; count: number; averageRating: number }) => ({
        branchId: b._id ? b._id.toString() : null,
        count: b.count,
        averageRating: Math.round((b.averageRating || 0) * 100) / 100
      })
    );

    const dailyTrends = (aggregationResult?.dailyTrends || []).map(
      (d: { _id: string; count: number; averageRating: number }) => ({
        date: d._id,
        count: d.count,
        averageRating: Math.round((d.averageRating || 0) * 100) / 100
      })
    );

    return {
      totalCount,
      averageRating,
      ratingDistribution,
      statusBreakdown,
      resolutionRatePercent,
      branchBreakdown,
      dailyTrends
    };
  }
}
