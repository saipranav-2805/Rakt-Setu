import mongoose, { Schema, Document, Types } from 'mongoose';
import { BloodGroup, Gender, GeoPoint, RequestState, UrgencyLevel } from '../types/index.js';

export interface IPatient {
  age: number;
  gender: Gender;
  bloodGroup: BloodGroup;
}

export interface IHospital {
  name: string;
  address: string;
  location: GeoPoint;
}

export interface IRequest extends Document {
  code: string;
  requesterId: Types.ObjectId;
  patient: IPatient;
  unitsNeeded: number;
  unitsConfirmed: number;
  hospital: IHospital;
  urgency: UrgencyLevel;
  compatibleGroups: BloodGroup[];
  state: RequestState;
  currentWave: number;
  radiusKm: number;
  expiresAt: Date;
  nextWaveAt?: Date;
  lastWaveDispatchedAt?: Date;
  scheduledWaveKey?: string;
  scheduledExpiryKey?: string;
  message: string;
  riskScore: number;
  version: number;
  idempotencyKey?: string;
  isDemo: boolean;
  demoScenarioId?: string;
  demoExpiresAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const PointSchema = new Schema(
  {
    type: {
      type: String,
      enum: ['Point'],
      required: true,
      default: 'Point'
    },
    coordinates: {
      type: [Number], // [longitude, latitude]
      required: true
    }
  },
  { _id: false }
);

const RequestSchema = new Schema<IRequest>(
  {
    code: {
      type: String,
      required: true,
      unique: true,
      index: true
    },
    requesterId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    patient: {
      age: { type: Number, required: true },
      gender: { type: String, enum: ['male', 'female', 'other'], required: true },
      bloodGroup: {
        type: String,
        enum: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'],
        required: true
      }
    },
    unitsNeeded: {
      type: Number,
      required: true,
      min: 1
    },
    unitsConfirmed: {
      type: Number,
      required: true,
      default: 0
    },
    hospital: {
      name: { type: String, required: true, trim: true },
      address: { type: String, required: true, trim: true },
      location: { type: PointSchema, required: true }
    },
    urgency: {
      type: String,
      enum: ['critical', 'urgent', 'planned'],
      required: true,
      default: 'urgent'
    },
    compatibleGroups: [
      {
        type: String,
        enum: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
      }
    ],
    state: {
      type: String,
      enum: [
        'DRAFT',
        'VERIFYING',
        'OPEN',
        'MATCHING',
        'PARTIALLY_FULFILLED',
        'FULFILLED',
        'EXPIRED',
        'CANCELLED',
        'REJECTED'
      ],
      default: 'DRAFT',
      index: true
    },
    currentWave: {
      type: Number,
      default: 0
    },
    radiusKm: {
      type: Number,
      default: 5
    },
    expiresAt: {
      type: Date,
      required: true
    },
    nextWaveAt: {
      type: Date
    },
    lastWaveDispatchedAt: {
      type: Date
    },
    scheduledWaveKey: {
      type: String
    },
    scheduledExpiryKey: {
      type: String
    },
    message: {
      type: String,
      default: ''
    },
    riskScore: {
      type: Number,
      default: 0
    },
    version: {
      type: Number,
      default: 1
    },
    // Sent by the browser so a repeated submission finds the first request instead of adding one.
    idempotencyKey: {
      type: String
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

// Required index:
// requests.state + expiresAt for the expiry sweeps
RequestSchema.index({ state: 1, expiresAt: 1 });
// In-process scheduler reconciliation & backup cron sweep
RequestSchema.index({ state: 1, nextWaveAt: 1 });
// One request per submission, even when two copies arrive together
RequestSchema.index(
  { requesterId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);
// Demo TTL auto-expiry (real records without demoExpiresAt are skipped by MongoDB)
RequestSchema.index({ demoExpiresAt: 1 }, { expireAfterSeconds: 0 });

export const RequestModel = mongoose.model<IRequest>('Request', RequestSchema);
