import { describe, expect, it } from 'vitest';
import {
  ALL_BLOOD_GROUPS,
  COMPATIBILITY_MATRIX,
  getCompatibleBloodGroups
} from '../bloodCompatibility';

describe('Client bloodCompatibility lookup (blueprint parity)', () => {
  it('matches the blueprint ABO/Rh donor compatibility table for all 8 patient groups', () => {
    expect(ALL_BLOOD_GROUPS).toEqual(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']);

    expect(getCompatibleBloodGroups('O-')).toEqual(['O-']);
    expect(getCompatibleBloodGroups('O+')).toEqual(['O-', 'O+']);
    expect(getCompatibleBloodGroups('A-')).toEqual(['O-', 'A-']);
    expect(getCompatibleBloodGroups('A+')).toEqual(['O-', 'O+', 'A-', 'A+']);
    expect(getCompatibleBloodGroups('B-')).toEqual(['O-', 'B-']);
    expect(getCompatibleBloodGroups('B+')).toEqual(['O-', 'O+', 'B-', 'B+']);
    expect(getCompatibleBloodGroups('AB-')).toEqual(['O-', 'A-', 'B-', 'AB-']);
    expect(getCompatibleBloodGroups('AB+')).toEqual([
      'O-',
      'O+',
      'A-',
      'A+',
      'B-',
      'B+',
      'AB-',
      'AB+'
    ]);

    expect(Object.keys(COMPATIBILITY_MATRIX)).toHaveLength(8);
  });

  it('supports exactMatchOnly and rejects unknown groups safely', () => {
    expect(getCompatibleBloodGroups('B+', true)).toEqual(['B+']);
    expect(getCompatibleBloodGroups('')).toEqual([]);
    expect(getCompatibleBloodGroups('X+')).toEqual([]);
  });
});
