import mongoose, { Schema, Document, Types } from 'mongoose';

export interface IAuditEvent extends Document {
  requestId?: Types.ObjectId;
  actor: string;
  type: string;
  payload: Record<string, any>;
  prevHash: string;
  hash: string;
  isDemo: boolean;
  demoScenarioId?: string;
  chainScope: string;
  demoExpiresAt?: Date;
  createdAt: Date;
}

const AuditEventSchema = new Schema<IAuditEvent>(
  {
    requestId: {
      type: Schema.Types.ObjectId,
      ref: 'Request',
      index: true
    },
    actor: {
      type: String,
      required: true
    },
    type: {
      type: String,
      required: true,
      index: true
    },
    payload: {
      type: Schema.Types.Mixed,
      required: true
    },
    prevHash: {
      type: String,
      required: true
    },
    hash: {
      type: String,
      required: true,
      unique: true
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
    chainScope: {
      type: String,
      default: 'prod',
      index: true
    },
    demoExpiresAt: {
      type: Date
    }
  },
  {
    timestamps: { createdAt: true, updatedAt: false }
  }
);

AuditEventSchema.index({ chainScope: 1, createdAt: 1, _id: 1 });
AuditEventSchema.index({ demoExpiresAt: 1 }, { expireAfterSeconds: 0 });

export const AuditEvent = mongoose.model<IAuditEvent>('AuditEvent', AuditEventSchema);
