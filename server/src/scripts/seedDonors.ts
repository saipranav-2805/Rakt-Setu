import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { Donor } from '../models/Donor.js';
import { BloodGroup, Gender } from '../types/index.js';

// Major Indian cities and coordinates for realistic synthetic seeding
const HUBS = [
  { city: 'Hyderabad', lat: 17.385, lng: 78.486, pincode: '500001' },
  { city: 'Bengaluru', lat: 12.971, lng: 77.594, pincode: '560001' },
  { city: 'Delhi', lat: 28.613, lng: 77.209, pincode: '110001' },
  { city: 'Mumbai', lat: 19.076, lng: 72.877, pincode: '400001' }
];

const BLOOD_GROUPS: BloodGroup[] = ['O+', 'O+', 'O+', 'B+', 'B+', 'A+', 'A+', 'AB+', 'O-', 'A-', 'B-', 'AB-'];
const GENDERS: Gender[] = ['male', 'male', 'female', 'female', 'other'];

let batchSequence = 0;

export function generateSeedBatchId(): string {
  const counterDigits = String(batchSequence++ % 100).padStart(2, '0');
  const randomDigits = String(crypto.randomInt(0, 100)).padStart(2, '0');
  const suffix = crypto.randomBytes(2).toString('hex');
  return `seed_${Date.now()}_${randomDigits}${counterDigits}_${suffix}`;
}

function deriveBatchDigits(seedBatchIdOrPrefix: string): string {
  const trimmed = seedBatchIdOrPrefix.trim();
  if (/^\d{4}$/.test(trimmed)) {
    return trimmed;
  }
  const embeddedMatch = trimmed.match(/^seed_\d+_(\d{4})_[a-f0-9]+$/i);
  if (embeddedMatch) {
    return embeddedMatch[1];
  }
  const digest = crypto.createHash('sha256').update(trimmed).digest();
  return String(digest.readUInt32BE(0) % 10000).padStart(4, '0');
}

/**
 * Generates deterministic, collision-free synthetic phone numbers in a reserved/invalid
 * Indian range (+910000...) that cannot collide with real Indian mobile numbers (which start with 6-9).
 */
export function generateSyntheticSeedPhone(seedBatchIdOrPrefix: string, index: number): string {
  const batchDigits = deriveBatchDigits(seedBatchIdOrPrefix);
  const seqDigits = String(index).padStart(4, '0');
  return `+910000${batchDigits}${seqDigits}`;
}

/**
 * Returns true if a phone number falls in the synthetic/invalid Indian non-mobile range (+910..+915).
 */
export function isSyntheticSeedPhone(phone?: string | null): boolean {
  if (!phone) return false;
  return /^\+91[0-5]/.test(phone.trim());
}

export interface SeedDonorsResult {
  totalSeeded: number;
  seedBatchId: string;
}

export async function seedDonors(
  count = 5000,
  options?: { seedBatchId?: string }
): Promise<SeedDonorsResult> {
  const shouldManageConnection = mongoose.connection.readyState === 0;
  const mongoUri = env.mongodbUri;

  if (shouldManageConnection) {
    await mongoose.connect(mongoUri);
    console.log(`[Seeder] Connected to MongoDB at ${mongoUri}`);
  }

  try {
    const seedBatchId = options?.seedBatchId || generateSeedBatchId();
    console.log(
      `[Seeder] Seeding ${count} synthetic donors across Indian metro hubs (batch=${seedBatchId})...`
    );

    const batchSize = 1000;
    let totalSeeded = 0;

    for (let b = 0; b < count; b += batchSize) {
      const currentBatchCount = Math.min(batchSize, count - b);
      const userDocs = [];
      const donorDocs = [];

      for (let i = 0; i < currentBatchCount; i++) {
        const donorIndex = b + i + 1;
        const hub = HUBS[Math.floor(Math.random() * HUBS.length)];
        // Add realistic jitter (+- ~10 km)
        const latJitter = (Math.random() - 0.5) * 0.18;
        const lngJitter = (Math.random() - 0.5) * 0.18;

        const userId = new mongoose.Types.ObjectId();
        const phone = generateSyntheticSeedPhone(seedBatchId, donorIndex);

        userDocs.push({
          _id: userId,
          phone,
          name: `Donor ${donorIndex}`,
          role: 'donor',
          status: 'active',
          trustScore: 90 + Math.floor(Math.random() * 10)
        });

        const bg = BLOOD_GROUPS[Math.floor(Math.random() * BLOOD_GROUPS.length)];
        const gender = GENDERS[Math.floor(Math.random() * GENDERS.length)];
        const ageYears = 19 + Math.floor(Math.random() * 45);
        const dob = new Date(Date.now() - ageYears * 365.25 * 24 * 3600 * 1000);

        donorDocs.push({
          userId,
          bloodGroup: bg,
          gender,
          dob,
          weightKg: 50 + Math.floor(Math.random() * 35),
          location: {
            type: 'Point',
            coordinates: [hub.lng + lngJitter, hub.lat + latJitter]
          },
          city: hub.city,
          pincode: hub.pincode,
          maxTravelKm: 15,
          nextEligibleAt: new Date(Date.now() - 30 * 24 * 3600 * 1000), // currently eligible
          availability: 'available',
          isSeeded: true,
          whatsappVerified: false,
          seedBatchId,
          consent: { contact: true, whatsapp: false, version: '1.0', at: new Date() },
          stats: {
            notified: Math.floor(Math.random() * 10),
            accepted: Math.floor(Math.random() * 5),
            declined: Math.floor(Math.random() * 2),
            noResponse: Math.floor(Math.random() * 2),
            donated: Math.floor(Math.random() * 3)
          },
          responseScore: Number((0.6 + Math.random() * 0.4).toFixed(2))
        });
      }

      await User.insertMany(userDocs);
      await Donor.insertMany(donorDocs);
      totalSeeded += currentBatchCount;
      console.log(`[Seeder] Seeded ${totalSeeded}/${count} donors...`);
    }

    console.log(`[Seeder] Seeding completed successfully. Total: ${totalSeeded} donors.`);
    return { totalSeeded, seedBatchId };
  } finally {
    if (shouldManageConnection && mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  }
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
  const targetCount = parseInt(process.argv[2] || '5000', 10);
  seedDonors(targetCount)
    .then(() => {
      process.exit(0);
    })
    .catch((err) => {
      console.error('[Seeder Error]', err);
      process.exit(1);
    });
}
