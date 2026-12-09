import { Acceptance } from '../../models/Acceptance.js';
import { AuditEvent } from '../../models/AuditEvent.js';
import { Donor } from '../../models/Donor.js';
import { NotificationModel } from '../../models/Notification.js';
import { RequestModel } from '../../models/Request.js';
import { User } from '../../models/User.js';

export interface LiveOverview {
  generatedAt: string;
  collections: Array<{ name: string; count: number; demoCount?: number }>;
  recentRequests: Array<{
    code: string;
    bloodGroup: string;
    state: string;
    unitsConfirmed: number;
    unitsNeeded: number;
    wave: number;
    hospital: string;
    isDemo: boolean;
    createdAt: Date;
  }>;
  recentAudit: Array<{
    seq: string;
    type: string;
    requestCode: string | null;
    hash: string;
    prevHash: string;
    isDemo: boolean;
    createdAt: Date;
  }>;
}

const short = (hash: string) => (hash ? hash.slice(0, 10) : '');

/**
 * Public, read-only snapshot of what the database holds right now. It exists so a visitor can
 * watch records appear while they use the app. Phones, emails and names are never included.
 */
export async function getLiveOverview(): Promise<LiveOverview> {
  const [
    users,
    donors,
    requests,
    demoRequests,
    notifications,
    acceptances,
    audits,
    demoAudits,
    recentRequestDocs,
    recentAuditDocs
  ] = await Promise.all([
    User.estimatedDocumentCount(),
    Donor.estimatedDocumentCount(),
    RequestModel.estimatedDocumentCount(),
    RequestModel.countDocuments({ isDemo: true }),
    NotificationModel.estimatedDocumentCount(),
    Acceptance.estimatedDocumentCount(),
    AuditEvent.estimatedDocumentCount(),
    AuditEvent.countDocuments({ isDemo: true }),
    RequestModel.find({ isDemo: true }).sort({ createdAt: -1 }).limit(8).lean().exec(),
    AuditEvent.find({}).sort({ createdAt: -1, _id: -1 }).limit(14).lean().exec()
  ]);

  const requestCodes = new Map<string, string>();
  const ids = recentAuditDocs.map((a) => a.requestId).filter(Boolean);
  if (ids.length) {
    const rows = await RequestModel.find({ _id: { $in: ids }, isDemo: true }).select('code').lean().exec();
    // Codes of real emergencies are never published here.
    rows.forEach((r) => requestCodes.set(String(r._id), r.code));
  }

  return {
    generatedAt: new Date().toISOString(),
    collections: [
      { name: 'users', count: users },
      { name: 'donors', count: donors },
      { name: 'requests', count: requests, demoCount: demoRequests },
      { name: 'notifications', count: notifications },
      { name: 'acceptances', count: acceptances },
      { name: 'auditevents', count: audits, demoCount: demoAudits }
    ],
    recentRequests: recentRequestDocs.map((r) => ({
      code: r.code,
      bloodGroup: r.patient.bloodGroup,
      state: r.state,
      unitsConfirmed: r.unitsConfirmed,
      unitsNeeded: r.unitsNeeded,
      wave: r.currentWave,
      hospital: r.hospital.name,
      isDemo: Boolean(r.isDemo),
      createdAt: r.createdAt
    })),
    recentAudit: recentAuditDocs.map((a) => ({
      seq: String(a._id).slice(-6),
      type: a.type,
      requestCode: a.requestId ? (requestCodes.get(String(a.requestId)) ?? null) : null,
      hash: short(a.hash),
      prevHash: short(a.prevHash),
      isDemo: Boolean(a.isDemo),
      createdAt: a.createdAt
    }))
  };
}
