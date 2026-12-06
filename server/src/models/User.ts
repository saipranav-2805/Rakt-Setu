import mongoose, { Schema, Document } from 'mongoose';
import { UserRole, UserStatus } from '../types/index.js';

export interface IUser extends Document {
  phone: string;
  email?: string;
  role: UserRole;
  name: string;
  phoneVerifiedAt?: Date;
  status: UserStatus;
  trustScore: number;
  isDemo: boolean;
  demoScenarioId?: string;
  demoExpiresAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    phone: {
      type: String,
      required: true,
      unique: true,
      index: true,
      trim: true
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      unique: true,
      sparse: true
    },
    role: {
      type: String,
      enum: ['requester', 'donor'],
      default: 'donor'
    },
    name: {
      type: String,
      required: true,
      trim: true
    },
    phoneVerifiedAt: {
      type: Date
    },
    status: {
      type: String,
      enum: ['active', 'banned'],
      default: 'active',
      index: true
    },
    trustScore: {
      type: Number,
      default: 100
    },
    isDemo: {
      type: Boolean,
      default: false,
      index: true
    },
    demoScenarioId: {
      type: String,
      index: true
    },
    demoExpiresAt: {
      type: Date
    }
  },
  {
    timestamps: true
  }
);

UserSchema.index({ demoExpiresAt: 1 }, { expireAfterSeconds: 0 });

export const User = mongoose.model<IUser>('User', UserSchema);
