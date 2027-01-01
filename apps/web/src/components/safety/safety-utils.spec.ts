import { describe, expect, it } from 'vitest';
import { ApiClientError } from '../../lib/api-client';
import {
  describeSafetyError,
  formatSafetyDate,
  formatSafetyLabel,
  getSafetyStatusTone,
} from './safety-utils';

describe('safety-utils', () => {
  it('formats labels, dates, and status tones neutrally', () => {
    expect(formatSafetyLabel('FAKE_OR_IMPERSONATION_PROFILE')).toBe(
      'Fake Or Impersonation Profile',
    );
    expect(formatSafetyDate(null)).toBe('—');
    expect(formatSafetyDate('2027-01-01T00:00:00.000Z')).toContain('2027');
    expect(getSafetyStatusTone('HIGH')).toContain('#8F3764');
    expect(getSafetyStatusTone('SUBMITTED')).toContain('#5B41B4');
    expect(getSafetyStatusTone('OVERTURNED')).toContain('#1E6B47');
  });

  it('maps API errors cleanly without exposing server internals', () => {
    expect(describeSafetyError(new ApiClientError(401, 'Unauthorized'))).toContain(
      'session has expired',
    );
    expect(describeSafetyError(new ApiClientError(403, 'Forbidden'))).toBe('Forbidden');
    expect(describeSafetyError(new Error('offline'))).toContain('Check your connection');
  });
});
