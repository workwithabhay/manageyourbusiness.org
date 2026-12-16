import { Schema, model, Document, Types } from 'mongoose';
import { PaymentMethodConfigType, PaymentMethodQrMode } from '../../shared/enums/payment.enum';
import { AllowedImageMime } from '../../shared/storage/privateStorage.service';

export interface IPaymentMethodQrConfig {
  mode: PaymentMethodQrMode;
  staticQrStorageKey?: string;
  staticQrMimeType?: AllowedImageMime;
  staticQrUpdatedAt?: Date;
}

export interface IPaymentMethodConfig extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  branchId?: Types.ObjectId | null;
  scopeKey: string; // 'DEFAULT' when branchId is unset, or String(branchId)
  methodType: PaymentMethodConfigType;
  upiId: string;
  displayName: string;
  businessName: string;
  qrConfiguration: IPaymentMethodQrConfig;
  instructions?: string;
  isActive: boolean;
  createdBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const paymentMethodSchema = new Schema<IPaymentMethodConfig>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true
    },
    branchId: {
      type: Schema.Types.ObjectId,
      ref: 'Branch',
      default: null
    },
    scopeKey: {
      type: String,
      required: true,
      trim: true
    },
    methodType: {
      type: String,
      enum: Object.values(PaymentMethodConfigType),
      default: PaymentMethodConfigType.MANUAL_UPI,
      required: true
    },
    upiId: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 320
    },
    displayName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120
    },
    businessName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 150
    },
    qrConfiguration: {
      mode: {
        type: String,
        enum: Object.values(PaymentMethodQrMode),
        default: PaymentMethodQrMode.DYNAMIC
      },
      staticQrStorageKey: { type: String, trim: true },
      staticQrMimeType: { type: String, trim: true },
      staticQrUpdatedAt: { type: Date }
    },
    instructions: {
      type: String,
      trim: true,
      maxlength: 600
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    }
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        delete ret.__v;
        if (ret.qrConfiguration && typeof ret.qrConfiguration === 'object') {
          const qr = { ...(ret.qrConfiguration as Record<string, unknown>) };
          qr.hasStaticQr = Boolean(qr.staticQrStorageKey);
          delete qr.staticQrStorageKey;
          ret.qrConfiguration = qr;
        }
        return ret;
      }
    }
  }
);

// Only one active configuration per (tenant, methodType, scopeKey [DEFAULT or branchId])
paymentMethodSchema.index(
  { tenantId: 1, methodType: 1, scopeKey: 1 },
  {
    unique: true,
    partialFilterExpression: { isActive: true }
  }
);
paymentMethodSchema.index({ tenantId: 1, branchId: 1, isActive: 1 });

export const PaymentMethodModel = model<IPaymentMethodConfig>('PaymentMethod', paymentMethodSchema);

