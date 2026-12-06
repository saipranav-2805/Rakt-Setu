import mongoose, { Schema, Document } from 'mongoose';

export type OtpPurpose = 'login' | 'register';

export interface IOtpChallenge extends Document {
  phone: string;
  purpose: OtpPurpose;
  email?: string;
  codeHash: string | null;
  attempts: number;
  lockedUntil: Date | null;
  resendAvailableAt: Date;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const OtpChallengeSchema = new Schema<IOtpChallenge>(
  {
    phone: {
      type: String,
      required: true,
      unique: true,
      index: true,
      trim: true
    },
    purpose: {
      type: String,
      enum: ['login', 'register'],
      required: true
    },
    email: {
      type: String,
      trim: true,
      lowercase: true
    },
    codeHash: {
      type: String,
      default: null,
      required: function (this: IOtpChallenge): boolean {
        return !this.lockedUntil;
      }
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0
    },
    lockedUntil: {
      type: Date,
      default: null
    },
    resendAvailableAt: {
      type: Date,
      required: true
    },
    expiresAt: {
      type: Date,
      required: true
    }
  },
  {
    timestamps: true
  }
);

// MongoDB TTL index: automatically remove expired challenge documents when expiresAt passes
OtpChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const OtpChallenge = mongoose.model<IOtpChallenge>('OtpChallenge', OtpChallengeSchema);
