import { Schema, model, Document } from 'mongoose';
import crypto from 'crypto';

export interface IJobLock extends Document {
  name: string;
  lockedUntil: Date;
  lockedBy: string;
  lastAcquiredAt: Date;
}

const jobLockSchema = new Schema<IJobLock>(
  {
    name: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true
    },
    lockedUntil: {
      type: Date,
      required: true
    },
    lockedBy: {
      type: String,
      required: true
    },
    lastAcquiredAt: {
      type: Date,
      default: Date.now
    }
  },
  {
    timestamps: true
  }
);

export const JobLockModel = model<IJobLock>('JobLock', jobLockSchema);

export class DistributedLock {
  /**
   * Attempts to acquire an atomic distributed lease lock across server instances.
   */
  public static async acquire(
    lockName: string,
    leaseDurationSeconds: number = 300,
    ownerId: string = crypto.randomUUID()
  ): Promise<{ acquired: boolean; ownerId: string }> {
    const now = new Date();
    const lockedUntil = new Date(now.getTime() + leaseDurationSeconds * 1000);

    try {
      const lock = await JobLockModel.findOneAndUpdate(
        {
          name: lockName,
          $or: [
            { lockedUntil: { $exists: false } },
            { lockedUntil: { $lte: now } },
            { lockedBy: ownerId }
          ]
        },
        {
          $set: {
            lockedUntil,
            lockedBy: ownerId,
            lastAcquiredAt: now
          }
        },
        { upsert: true, returnDocument: 'after' }
      );

      return {
        acquired: Boolean(lock && lock.lockedBy === ownerId),
        ownerId
      };
    } catch (err: unknown) {
      const isDuplicate = (err as { code?: number })?.code === 11000;
      if (isDuplicate) {
        // Active lock already held by another server instance
        return { acquired: false, ownerId };
      }
      return { acquired: false, ownerId };
    }
  }

  /**
   * Releases distributed lock
   */
  public static async release(lockName: string, ownerId: string): Promise<void> {
    try {
      await JobLockModel.updateOne(
        { name: lockName, lockedBy: ownerId },
        { $set: { lockedUntil: new Date(0) } }
      );
    } catch {
      // Ignored: expired lease will naturally be reclaimable
    }
  }
}

