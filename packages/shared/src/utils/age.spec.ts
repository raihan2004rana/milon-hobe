import { describe, expect, it } from 'vitest';
import {
  computeExactAgeYearsUtc,
  evaluateAgeEligibility,
  formatUtcIsoDate,
  parseStrictIsoDate,
} from './age';

describe('age eligibility (strict UTC calendar rules)', () => {
  const ref = new Date('2026-12-31T00:00:00.000Z');

  it('parses valid ISO dates and rejects invalid calendar rollovers', () => {
    expect(parseStrictIsoDate('2000-02-29')).toEqual({ year: 2000, month: 2, day: 29 });
    expect(parseStrictIsoDate('2001-02-29')).toBeNull();
    expect(parseStrictIsoDate('2008-02-30')).toBeNull();
    expect(parseStrictIsoDate('2008-13-01')).toBeNull();
    expect(parseStrictIsoDate('31-12-2000')).toBeNull();
  });

  it('allows registration on the exact 18th birthday', () => {
    const res = evaluateAgeEligibility('2008-12-31', ref);
    expect(res).toEqual({ eligible: true, ageYears: 18, normalizedDate: '2008-12-31' });
  });

  it('rejects registration one day before the 18th birthday', () => {
    const res = evaluateAgeEligibility('2009-01-01', ref);
    expect(res).toEqual({ eligible: false, reason: 'UNDERAGE', ageYears: 17 });
  });

  it('handles Feb 29 leap-year birthdays conservatively (March 1 in non-leap years)', () => {
    const feb28NonLeap = new Date('2026-02-28T23:59:59.000Z');
    const mar01NonLeap = new Date('2026-03-01T00:00:00.000Z');
    const feb29Leap = new Date('2024-02-29T00:00:00.000Z');

    expect(evaluateAgeEligibility('2008-02-29', feb28NonLeap)).toEqual({
      eligible: false,
      reason: 'UNDERAGE',
      ageYears: 17,
    });
    expect(evaluateAgeEligibility('2008-02-29', mar01NonLeap)).toEqual({
      eligible: true,
      ageYears: 18,
      normalizedDate: '2008-02-29',
    });
    expect(evaluateAgeEligibility('2004-02-29', feb29Leap)).toEqual({
      eligible: true,
      ageYears: 20,
      normalizedDate: '2004-02-29',
    });
  });

  it('rejects future dates, invalid formats, invalid dates, and out-of-range ages', () => {
    expect(evaluateAgeEligibility('2027-01-01', ref)).toEqual({
      eligible: false,
      reason: 'FUTURE_DATE',
    });
    expect(evaluateAgeEligibility('2008/12/31', ref)).toEqual({
      eligible: false,
      reason: 'INVALID_FORMAT',
    });
    expect(evaluateAgeEligibility('2008-02-30', ref)).toEqual({
      eligible: false,
      reason: 'INVALID_CALENDAR_DATE',
    });
    expect(evaluateAgeEligibility('1890-01-01', ref)).toEqual({
      eligible: false,
      reason: 'OUT_OF_RANGE',
      ageYears: 136,
    });
  });

  it('computes exact UTC age for passed, upcoming, and same-day birthdays', () => {
    const reference = new Date('2026-06-15T12:00:00.000Z');
    // Already passed this year
    expect(computeExactAgeYearsUtc('2000-06-14', reference)).toBe(26);
    // Occurring today
    expect(computeExactAgeYearsUtc('2000-06-15', reference)).toBe(26);
    // Not yet reached this year
    expect(computeExactAgeYearsUtc('2000-06-16', reference)).toBe(25);
    // Accepts UTC Date objects (as returned by Prisma @db.Date)
    expect(computeExactAgeYearsUtc(new Date('2000-06-15T00:00:00.000Z'), reference)).toBe(26);
  });

  it('handles Feb 29 leap-year birthdays in both leap and non-leap years deterministically', () => {
    // Leap year reference: Feb 28 vs Feb 29
    expect(computeExactAgeYearsUtc('2004-02-29', new Date('2024-02-28T23:59:59.999Z'))).toBe(19);
    expect(computeExactAgeYearsUtc('2004-02-29', new Date('2024-02-29T00:00:00.000Z'))).toBe(20);
    // Non-leap year reference: Feb 28 is still 21, March 1 becomes 22
    expect(computeExactAgeYearsUtc('2004-02-29', new Date('2026-02-28T23:59:59.999Z'))).toBe(21);
    expect(computeExactAgeYearsUtc('2004-02-29', new Date('2026-03-01T00:00:00.000Z'))).toBe(22);
  });

  it('handles year boundaries and UTC midnight boundaries independent of local timezone', () => {
    const beforeUtcMidnight = new Date('2026-12-31T23:59:59.999Z');
    const afterUtcMidnight = new Date('2027-01-01T00:00:00.000Z');

    // In Asia/Dhaka (UTC+6), 2026-12-31T23:59:59Z is already 2027-01-01 local,
    // yet UTC age MUST stay 25 until 2027-01-01T00:00:00Z.
    expect(computeExactAgeYearsUtc('2001-01-01', beforeUtcMidnight)).toBe(25);
    expect(computeExactAgeYearsUtc('2001-01-01', afterUtcMidnight)).toBe(26);
    expect(formatUtcIsoDate(beforeUtcMidnight)).toBe('2026-12-31');
    expect(formatUtcIsoDate(afterUtcMidnight)).toBe('2027-01-01');
  });

  it('returns null for invalid birth dates, future dates, and invalid reference dates', () => {
    expect(computeExactAgeYearsUtc('2001-02-29', ref)).toBeNull();
    expect(computeExactAgeYearsUtc('2027-01-01', ref)).toBeNull();
    expect(computeExactAgeYearsUtc('not-a-date', ref)).toBeNull();
    expect(computeExactAgeYearsUtc(new Date('invalid'), ref)).toBeNull();
    expect(computeExactAgeYearsUtc('2000-01-01', new Date('invalid'))).toBeNull();
    expect(formatUtcIsoDate(new Date('invalid'))).toBeNull();
  });
});
