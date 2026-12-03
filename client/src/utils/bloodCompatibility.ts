/**
 * Canonical ABO/Rh blood compatibility lookup for the client.
 * Keep in sync with `server/src/constants/bloodCompatibility.ts` (Section 10 of RaktSetu Blueprint).
 */
export const ALL_BLOOD_GROUPS = [
  'A+',
  'A-',
  'B+',
  'B-',
  'AB+',
  'AB-',
  'O+',
  'O-'
] as const;

export type BloodGroup = (typeof ALL_BLOOD_GROUPS)[number];

export const COMPATIBILITY_MATRIX: Record<BloodGroup, readonly BloodGroup[]> = {
  'O-': ['O-'],
  'O+': ['O-', 'O+'],
  'A-': ['O-', 'A-'],
  'A+': ['O-', 'O+', 'A-', 'A+'],
  'B-': ['O-', 'B-'],
  'B+': ['O-', 'O+', 'B-', 'B+'],
  'AB-': ['O-', 'A-', 'B-', 'AB-'],
  'AB+': ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+']
} as const;

export function isBloodGroup(value: string): value is BloodGroup {
  return (ALL_BLOOD_GROUPS as readonly string[]).includes(value);
}

/**
 * Returns compatible donor groups for a given patient blood group.
 */
export function getCompatibleBloodGroups(
  patientGroup: string,
  exactMatchOnly = false
): BloodGroup[] {
  if (!isBloodGroup(patientGroup)) {
    return [];
  }
  if (exactMatchOnly) {
    return [patientGroup];
  }
  return [...COMPATIBILITY_MATRIX[patientGroup]];
}
