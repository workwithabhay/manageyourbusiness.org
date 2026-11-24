import { Schema, model, Document, Types } from 'mongoose';
import { PlatformRole } from '../../shared/enums/roles.enum';

export interface IUser extends Document {
  _id: Types.ObjectId;
  name: string;
  email: string;
  phone?: string;
  isEmailVerified: boolean;
  platformRole?: PlatformRole | null;
  status: 'PENDING' | 'ACTIVE' | 'SUSPENDED';
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 100
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true
    },
    phone: {
      type: String,
      trim: true
    },
    isEmailVerified: {
      type: Boolean,
      default: false,
      index: true
    },
    platformRole: {
      type: String,
      enum: Object.values(PlatformRole),
      default: null,
      index: true
    },
    status: {
      type: String,
      enum: ['PENDING', 'ACTIVE', 'SUSPENDED'],
      default: 'PENDING',
      index: true
    },
    lastLoginAt: {
      type: Date
    }
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        delete ret.__v;
        return ret;
      }
    }
  }
);

userSchema.index({ email: 1, status: 1 });

export const UserModel = model<IUser>('User', userSchema);

