import mongoose from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Donor } from '../../src/models/Donor.js';
import { User } from '../../src/models/User.js';
import { backfillSeededDonors } from '../../src/scripts/backfillSeededDonors.js';
import {
  generateSeedBatchId,
  generateSyntheticSeedPhone,
  isSyntheticSeedPhone,
  seedDonors
} from '../../src/scripts/seedDonors.js';

describe('Unit: Synthetic Seed Generator & Legacy Donor Backfill Migration', () => {
  const MONGODB_TEST_URI = process.env.MONGODB_TEST_URI || 'mongodb://localhost:27017/raktsetu_test';

  const createdUserIds: mongoose.Types.ObjectId[] = [];
  const createdDonorIds: mongoose.Types.ObjectId[] = [];
  const createdSeedBatches: string[] = [];

  beforeAll(async () => {
    await mongoose.connect(MONGODB_TEST_URI);
  });

  afterEach(async () => {
    if (createdDonorIds.length > 0) {
      await Donor.deleteMany({ _id: { $in: createdDonorIds } });
      createdDonorIds.length = 0;
    }
    if (createdUserIds.length > 0) {
      await User.deleteMany({ _id: { $in: createdUserIds } });
      createdUserIds.length = 0;
    }
    if (createdSeedBatches.length > 0) {
      const batchDonors = await Donor.find({ seedBatchId: { $in: createdSeedBatches } }).select('_id userId').lean();
      const batchUserIds = batchDonors.map((d) => d.userId);
      const batchDonorIds = batchDonors.map((d) => d._id);
      await Promise.all([
        Donor.deleteMany({ _id: { $in: batchDonorIds } }),
        User.deleteMany({ _id: { $in: batchUserIds } })
      ]);
      createdSeedBatches.length = 0;
    }
  });

  afterAll(async () => {
    await mongoose.disconnect();
  });

  describe('Synthetic Phone Generator & Batch Tagging', () => {
    it('generates reserved/invalid non-mobile Indian numbers (+910000...) outside valid mobile prefixes 6-9', () => {
      const batchA = generateSeedBatchId();
      const batchB = generateSeedBatchId();
      expect(batchA).not.toBe(batchB);

      const phonesA = Array.from({ length: 15 }, (_, idx) => generateSyntheticSeedPhone(batchA, idx + 1));
      const phonesB = Array.from({ length: 15 }, (_, idx) => generateSyntheticSeedPhone(batchB, idx + 1));

      for (const phone of [...phonesA, ...phonesB]) {
        expect(phone).toMatch(/^\+910000\d{8,}$/);
        // Must NOT match real Indian mobile prefix (+91[6-9]...)
        expect(phone).not.toMatch(/^\+91[6-9]/);
        expect(isSyntheticSeedPhone(phone)).toBe(true);
      }

      // Unique within batch and across distinct batches
      expect(new Set(phonesA).size).toBe(phonesA.length);
      expect(new Set([...phonesA, ...phonesB]).size).toBe(phonesA.length + phonesB.length);

      // Real Indian mobile numbers are NOT classified as synthetic
      expect(isSyntheticSeedPhone('+919876543210')).toBe(false);
      expect(isSyntheticSeedPhone('+916000000000')).toBe(false);
    });

    it('seedDonors tags every seeded donor with seedBatchId, isSeeded=true, whatsappVerified=false, and synthetic phone', async () => {
      const customBatch = generateSeedBatchId();
      createdSeedBatches.push(customBatch);

      const result = await seedDonors(5, { seedBatchId: customBatch });
      expect(result.totalSeeded).toBe(5);
      expect(result.seedBatchId).toBe(customBatch);

      const donors = await Donor.find({ seedBatchId: customBatch }).lean();
      expect(donors).toHaveLength(5);

      const userIds = donors.map((d) => d.userId);
      const users = await User.find({ _id: { $in: userIds } }).lean();
      expect(users).toHaveLength(5);

      for (const donor of donors) {
        expect(donor.isSeeded).toBe(true);
        expect(donor.whatsappVerified).toBe(false);
        expect(donor.whatsappOptInAt).toBeUndefined();
        expect(donor.seedBatchId).toBe(customBatch);
      }

      for (const user of users) {
        expect(user.phone).toMatch(/^\+910000\d{8,}$/);
        expect(user.phone).not.toMatch(/^\+91[6-9]/);
        expect(user.name).toMatch(/^Donor \d+$/);
      }
    });
  });

  describe('backfillSeededDonors() Migration', () => {
    it('sets isSeeded=true on legacy seeded donors (User.name = "Donor 123") and keeps verified real donors isSeeded=false with whatsappVerified=true', async () => {
      const optInAt = new Date('2026-06-01T10:00:00.000Z');

      const legacySeedUserId = new mongoose.Types.ObjectId();
      const legacySeedDonorId = new mongoose.Types.ObjectId();
      const realVerifiedUserId = new mongoose.Types.ObjectId();
      const realVerifiedDonorId = new mongoose.Types.ObjectId();
      const realUnverifiedUserId = new mongoose.Types.ObjectId();
      const realUnverifiedDonorId = new mongoose.Types.ObjectId();

      createdUserIds.push(legacySeedUserId, realVerifiedUserId, realUnverifiedUserId);
      createdDonorIds.push(legacySeedDonorId, realVerifiedDonorId, realUnverifiedDonorId);

      await User.insertMany([
        {
          _id: legacySeedUserId,
          phone: '+919900112201',
          name: 'Donor 123',
          role: 'donor',
          status: 'active',
          trustScore: 95
        },
        {
          _id: realVerifiedUserId,
          phone: '+919900112202',
          name: 'Aarav Sharma',
          role: 'donor',
          status: 'active',
          phoneVerifiedAt: new Date('2026-06-01T09:55:00.000Z'),
          trustScore: 95
        },
        {
          _id: realUnverifiedUserId,
          phone: '+919900112203',
          name: 'Priya Nair',
          role: 'donor',
          status: 'active',
          trustScore: 90
        }
      ]);

      // Insert raw documents missing Phase 3 fields to simulate legacy production rows
      await Donor.collection.insertMany([
        {
          _id: legacySeedDonorId,
          userId: legacySeedUserId,
          bloodGroup: 'O+',
          gender: 'male',
          dob: new Date('1995-05-10'),
          weightKg: 70,
          location: { type: 'Point', coordinates: [78.486, 17.385] },
          city: 'Hyderabad',
          pincode: '500001',
          maxTravelKm: 15,
          nextEligibleAt: new Date(Date.now() - 86400000),
          availability: 'available',
          consent: { contact: true, whatsapp: true, version: '1.0', at: optInAt },
          stats: { notified: 0, accepted: 0, declined: 0, noResponse: 0, donated: 0 },
          responseScore: 0.9
        },
        {
          _id: realVerifiedDonorId,
          userId: realVerifiedUserId,
          bloodGroup: 'A+',
          gender: 'male',
          dob: new Date('1994-03-15'),
          weightKg: 68,
          location: { type: 'Point', coordinates: [78.486, 17.385] },
          city: 'Hyderabad',
          pincode: '500001',
          maxTravelKm: 15,
          nextEligibleAt: new Date(Date.now() - 86400000),
          availability: 'available',
          consent: { contact: true, whatsapp: true, version: '1.0', at: optInAt },
          stats: { notified: 0, accepted: 0, declined: 0, noResponse: 0, donated: 0 },
          responseScore: 0.95
        },
        {
          _id: realUnverifiedDonorId,
          userId: realUnverifiedUserId,
          bloodGroup: 'B+',
          gender: 'female',
          dob: new Date('1996-08-20'),
          weightKg: 58,
          location: { type: 'Point', coordinates: [78.486, 17.385] },
          city: 'Hyderabad',
          pincode: '500001',
          maxTravelKm: 15,
          nextEligibleAt: new Date(Date.now() - 86400000),
          availability: 'available',
          consent: { contact: true, whatsapp: false, version: '1.0', at: optInAt },
          stats: { notified: 0, accepted: 0, declined: 0, noResponse: 0, donated: 0 },
          responseScore: 0.85
        }
      ]);

      const firstRun = await backfillSeededDonors();
      expect(firstRun.seededUpdated).toBeGreaterThanOrEqual(1);
      expect(firstRun.realUpdated).toBeGreaterThanOrEqual(2);

      const [legacySeedDonor, realVerifiedDonor, realUnverifiedDonor] = await Promise.all([
        Donor.findById(legacySeedDonorId).lean(),
        Donor.findById(realVerifiedDonorId).lean(),
        Donor.findById(realUnverifiedDonorId).lean()
      ]);

      expect(legacySeedDonor).toBeTruthy();
      expect(legacySeedDonor?.isSeeded).toBe(true);
      expect(legacySeedDonor?.whatsappVerified).toBe(false);
      expect(legacySeedDonor?.seedBatchId).toBe('legacy-backfill');

      expect(realVerifiedDonor).toBeTruthy();
      expect(realVerifiedDonor?.isSeeded).toBe(false);
      expect(realVerifiedDonor?.whatsappVerified).toBe(true);
      expect(realVerifiedDonor?.whatsappOptInAt?.toISOString()).toBe(optInAt.toISOString());

      expect(realUnverifiedDonor).toBeTruthy();
      expect(realUnverifiedDonor?.isSeeded).toBe(false);
      expect(realUnverifiedDonor?.whatsappVerified).toBe(false);
      expect(realUnverifiedDonor?.whatsappOptInAt).toBeUndefined();

      // Idempotent when executed again
      const secondRun = await backfillSeededDonors();
      expect(secondRun.seededUpdated).toBe(0);
      expect(secondRun.realUpdated).toBe(0);
    });
  });
});
