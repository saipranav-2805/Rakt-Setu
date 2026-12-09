import mongoose from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Donor } from '../../src/models/Donor.js';
import { User } from '../../src/models/User.js';
import {
  generateSeedBatchId,
  generateSyntheticSeedPhone,
  isSyntheticSeedPhone,
  seedDonors
} from '../../src/scripts/seedDonors.js';

describe('Unit: Synthetic Seed Generator', () => {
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
});
