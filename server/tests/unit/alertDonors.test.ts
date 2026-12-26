import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  find: vi.fn(),
  updateMany: vi.fn(),
  insertMany: vi.fn(),
  updateOne: vi.fn(),
  email: vi.fn(),
  mockSend: vi.fn()
}));
vi.mock('../../src/models/Donor.js', () => ({ Donor: { find: mocks.find, updateMany: mocks.updateMany } }));
vi.mock('../../src/models/Notification.js', () => ({
  NotificationModel: { insertMany: mocks.insertMany, updateOne: mocks.updateOne }
}));
vi.mock('../../src/services/email/notify.js', () => ({ emailDonorAlert: mocks.email }));
vi.mock('../../src/services/notifications/index.js', () => ({
  getMockNotificationProvider: () => ({ sendBloodRequestAlert: mocks.mockSend })
}));

import { ALERT_BATCH_SIZE, alertDonors } from '../../src/services/alerts/alertDonors.js';

function makeDonors(count: number, overrides: Record<string, unknown> = {}) {
  return Array.from({ length: count }, (_, i) => ({
    distanceKm: i,
    donor: {
      _id: new Types.ObjectId(),
      bloodGroup: 'O+',
      isSeeded: false,
      userId: { _id: new Types.ObjectId(), name: `Donor${i} Test`, phone: '+919800000000', email: `d${i}@example.com` },
      ...overrides
    }
  })) as any[];
}

const bloodRequest = {
  _id: new Types.ObjectId(),
  code: 'RS-TEST01',
  patient: { bloodGroup: 'A+' },
  hospital: { name: 'Test Hospital' },
  urgency: 'critical',
  isDemo: false
} as any;

describe('Unit: alerting a wave of donors', () => {
  let donors: any[];

  function use(list: any[]) {
    donors = list;
    mocks.find.mockReturnValue({ populate: async () => donors.map((d) => d.donor) });
  }

  beforeEach(() => {
    Object.values(mocks).forEach((m) => m.mockReset());
    mocks.insertMany.mockImplementation(async (rows: any[]) =>
      rows.map((r) => ({ ...r, _id: new Types.ObjectId(), response: null }))
    );
    mocks.updateMany.mockResolvedValue({});
    mocks.updateOne.mockResolvedValue({});
    mocks.email.mockResolvedValue({ success: true, providerMessageId: 'm1' });
    mocks.mockSend.mockResolvedValue({ success: true });
  });

  const statuses = () => mocks.updateOne.mock.calls.map(([, update]) => update.$set.status);

  it('emails every donor in order, a batch at a time, reading donors once', async () => {
    use(makeDonors(12));
    let active = 0;
    let peak = 0;
    mocks.email.mockImplementation(async () => {
      peak = Math.max(peak, ++active);
      await new Promise((r) => setTimeout(r, 5));
      active -= 1;
      return { success: true };
    });

    const result = await alertDonors(bloodRequest, 1, donors);

    expect(mocks.email).toHaveBeenCalledTimes(12);
    expect(peak).toBe(ALERT_BATCH_SIZE);
    expect(mocks.find).toHaveBeenCalledTimes(1);
    expect(mocks.insertMany).toHaveBeenCalledTimes(3);
    expect(result.notifications.map((n) => n.distanceKm)).toEqual(donors.map((d) => d.distanceKm));
  });

  it('records each batch only when it is about to be sent', async () => {
    use(makeDonors(ALERT_BATCH_SIZE + 1));
    const emailsSentAtInsert: number[] = [];
    const store = mocks.insertMany.getMockImplementation()!;
    mocks.insertMany.mockImplementation(async (rows: any[]) => {
      emailsSentAtInsert.push(mocks.email.mock.calls.length);
      return store(rows);
    });
    await alertDonors(bloodRequest, 1, donors);
    expect(emailsSentAtInsert).toEqual([0, ALERT_BATCH_SIZE]);
  });

  it('still alerts the rest of the batch when one donor was already recorded', async () => {
    use(makeDonors(3));
    mocks.insertMany.mockImplementation(async (rows: any[]) => {
      const insertedDocs = rows.slice(1).map((r) => ({ ...r, _id: new Types.ObjectId() }));
      throw Object.assign(new Error('E11000 duplicate key'), { code: 11000, insertedDocs });
    });
    const result = await alertDonors(bloodRequest, 1, donors);
    expect(mocks.email.mock.calls.map(([a]) => a.to)).toEqual(['d1@example.com', 'd2@example.com']);
    expect(result.notifications).toHaveLength(2);
  });

  it('marks a failed or crashed alert as FAILED without stopping the others', async () => {
    use(makeDonors(3));
    mocks.email.mockResolvedValueOnce({ success: false }).mockRejectedValueOnce(new Error('boom'));
    const result = await alertDonors(bloodRequest, 1, donors);
    expect(statuses().sort()).toEqual(['FAILED', 'FAILED', 'SENT']);
    expect(result.notifications).toHaveLength(2);
  });

  it('never emails synthetic donors', async () => {
    use(makeDonors(2, { isSeeded: true }));
    await alertDonors(bloodRequest, 1, donors);
    expect(mocks.email).not.toHaveBeenCalled();
    expect(mocks.mockSend).toHaveBeenCalledTimes(2);
  });

  it('never emails anyone for a demo request, and returns the donors for the demo script', async () => {
    use(makeDonors(2));
    const result = await alertDonors({ ...bloodRequest, isDemo: true }, 1, donors);
    expect(mocks.email).not.toHaveBeenCalled();
    expect(result.demoDonors.map((d) => String(d.donor._id))).toEqual(donors.map((d) => String(d.donor._id)));
  });
});
