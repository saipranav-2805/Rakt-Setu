import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import type { AnyBulkWriteOperation, Document as MongoDocument } from 'mongodb';
import { env } from '../config/env.js';
import { Donor } from '../models/Donor.js';
import { User } from '../models/User.js';
import { isSyntheticSeedPhone } from './seedDonors.js';

const LEGACY_SEEDED_NAME_REGEX = /^Donor \d+$/;

interface RawDonorDoc extends MongoDocument {
  _id: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  isSeeded?: boolean;
  whatsappVerified?: boolean;
  whatsappOptInAt?: Date;
  seedBatchId?: string;
  consent?: {
    contact?: boolean;
    whatsapp?: boolean;
    version?: string;
    at?: Date;
  };
}

export interface BackfillSeededDonorsResult {
  seededUpdated: number;
  realUpdated: number;
}

export async function backfillSeededDonors(): Promise<BackfillSeededDonorsResult> {
  const rawDonors = (await Donor.collection
    .find(
      {},
      {
        projection: {
          _id: 1,
          userId: 1,
          isSeeded: 1,
          whatsappVerified: 1,
          whatsappOptInAt: 1,
          seedBatchId: 1,
          consent: 1
        }
      }
    )
    .toArray()) as RawDonorDoc[];

  if (rawDonors.length === 0) {
    return { seededUpdated: 0, realUpdated: 0 };
  }

  const userIds = Array.from(
    new Set(rawDonors.map((d) => String(d.userId)).filter(Boolean))
  ).map((id) => new mongoose.Types.ObjectId(id));

  const users = await User.find({ _id: { $in: userIds } })
    .select('_id name phone phoneVerifiedAt')
    .lean();

  const userById = new Map(users.map((u) => [String(u._id), u]));

  const seededOps: AnyBulkWriteOperation<MongoDocument>[] = [];
  const realOps: AnyBulkWriteOperation<MongoDocument>[] = [];

  for (const donor of rawDonors) {
    const user = userById.get(String(donor.userId));
    const hasLegacySeedName = Boolean(user?.name && LEGACY_SEEDED_NAME_REGEX.test(user.name));
    const missingIsSeeded = donor.isSeeded === undefined;

    const isSeededDonor =
      donor.isSeeded === true ||
      ((missingIsSeeded || donor.isSeeded === false) && hasLegacySeedName) ||
      (missingIsSeeded && (!user || isSyntheticSeedPhone(user.phone)));

    if (isSeededDonor) {
      const targetSeedBatchId = donor.seedBatchId || 'legacy-backfill';
      const needsUpdate =
        donor.isSeeded !== true ||
        donor.whatsappVerified !== false ||
        donor.seedBatchId !== targetSeedBatchId;

      if (needsUpdate) {
        seededOps.push({
          updateOne: {
            filter: { _id: donor._id },
            update: {
              $set: {
                isSeeded: true,
                whatsappVerified: false,
                seedBatchId: targetSeedBatchId
              }
            }
          }
        });
      }
      continue;
    }

    const hasWhatsappConsent = Boolean(donor.consent?.whatsapp);
    const targetWhatsappVerified = Boolean(user?.phoneVerifiedAt && hasWhatsappConsent);
    const targetWhatsappOptInAt = hasWhatsappConsent
      ? donor.whatsappOptInAt || donor.consent?.at
      : undefined;

    const existingOptInMs = donor.whatsappOptInAt ? new Date(donor.whatsappOptInAt).getTime() : null;
    const targetOptInMs = targetWhatsappOptInAt ? new Date(targetWhatsappOptInAt).getTime() : null;

    const needsUpdate =
      donor.isSeeded !== false ||
      donor.whatsappVerified !== targetWhatsappVerified ||
      (targetOptInMs !== null && existingOptInMs !== targetOptInMs);

    if (needsUpdate) {
      const updateSet: Record<string, unknown> = {
        isSeeded: false,
        whatsappVerified: targetWhatsappVerified
      };
      if (targetWhatsappOptInAt) {
        updateSet.whatsappOptInAt = targetWhatsappOptInAt;
      }

      realOps.push({
        updateOne: {
          filter: { _id: donor._id },
          update: { $set: updateSet }
        }
      });
    }
  }

  let seededUpdated = 0;
  let realUpdated = 0;

  if (seededOps.length > 0) {
    const res = await Donor.collection.bulkWrite(seededOps, { ordered: false });
    seededUpdated = res.modifiedCount;
  }

  if (realOps.length > 0) {
    const res = await Donor.collection.bulkWrite(realOps, { ordered: false });
    realUpdated = res.modifiedCount;
  }

  return { seededUpdated, realUpdated };
}

function isMainScript(metaUrl: string): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return path.resolve(entry) === path.resolve(fileURLToPath(metaUrl));
  } catch {
    return false;
  }
}

if (isMainScript(import.meta.url)) {
  const run = async () => {
    await mongoose.connect(env.mongodbUri);
    try {
      const result = await backfillSeededDonors();
      console.log(
        `[Migrate Seeded Donors] Backfill complete: seededUpdated=${result.seededUpdated}, realUpdated=${result.realUpdated}`
      );
    } finally {
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
      }
    }
  };

  run()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[Migrate Seeded Donors Error]', err);
      process.exit(1);
    });
}
