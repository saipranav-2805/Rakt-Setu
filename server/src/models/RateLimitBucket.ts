import mongoose, { Schema, Document } from 'mongoose';

export interface IRateLimitBucket extends Document {
  key: string;
  count: number;
  expiresAt: Date;
}

const RateLimitBucketSchema = new Schema<IRateLimitBucket>(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      index: true,
      trim: true
    },
    count: {
      type: Number,
      required: true,
      default: 0,
      min: 0
    },
    expiresAt: {
      type: Date,
      required: true
    }
  },
  {
    timestamps: false
  }
);

// MongoDB TTL index: clean up expired rate-limit buckets automatically
RateLimitBucketSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const RateLimitBucket = mongoose.model<IRateLimitBucket>('RateLimitBucket', RateLimitBucketSchema);

/**
 * Atomically increment a fixed-window rate-limit counter in MongoDB.
 * Resets count to 1 with a fresh window if the previous window already expired
 * before MongoDB's background TTL thread swept the document.
 */
export async function incrementRateLimitBucket(
  key: string,
  windowMs: number
): Promise<{ count: number; expiresAt: Date }> {
  const now = new Date();
  const nextExpiry = new Date(now.getTime() + windowMs);

  const runUpdate = () =>
    RateLimitBucket.findOneAndUpdate(
      { key },
      [
        {
          $set: {
            key,
            count: {
              $cond: [
                {
                  $or: [
                    { $eq: ['$expiresAt', null] },
                    { $lt: ['$expiresAt', now] },
                    { $not: ['$expiresAt'] }
                  ]
                },
                1,
                { $add: ['$count', 1] }
              ]
            },
            expiresAt: {
              $cond: [
                {
                  $or: [
                    { $eq: ['$expiresAt', null] },
                    { $lt: ['$expiresAt', now] },
                    { $not: ['$expiresAt'] }
                  ]
                },
                nextExpiry,
                '$expiresAt'
              ]
            }
          }
        }
      ],
      { upsert: true, new: true }
    ).exec();

  try {
    const doc = await runUpdate();
    return {
      count: doc!.count,
      expiresAt: doc!.expiresAt
    };
  } catch (err: any) {
    // Handle concurrent first-insert duplicate-key race on unique `key`
    if (err?.code === 11000) {
      const doc = await runUpdate();
      return {
        count: doc!.count,
        expiresAt: doc!.expiresAt
      };
    }
    throw err;
  }
}

/**
 * Atomically decrement a rate-limit counter if it exists and is still active.
 */
export async function decrementRateLimitBucket(key: string): Promise<void> {
  const now = new Date();
  await RateLimitBucket.findOneAndUpdate(
    { key, expiresAt: { $gte: now }, count: { $gt: 0 } },
    { $inc: { count: -1 } }
  ).exec();
}
