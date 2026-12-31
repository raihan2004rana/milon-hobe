import { AUTH_LIMITS } from '../constants/auth';

const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface ParsedCalendarDate {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
}

export type AgeEligibilityResult =
  | { eligible: true; ageYears: number; normalizedDate: string }
  | {
      eligible: false;
      reason:
        'INVALID_FORMAT' | 'INVALID_CALENDAR_DATE' | 'FUTURE_DATE' | 'UNDERAGE' | 'OUT_OF_RANGE';
      ageYears?: number;
    };

/**
 * Parses a strict YYYY-MM-DD calendar date and rejects rollovers (e.g., Feb 30).
 */
export function parseStrictIsoDate(value: string): ParsedCalendarDate | null {
  const match = ISO_DATE_REGEX.exec(value);
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day };
}

/**
 * Formats a Date into YYYY-MM-DD strictly using UTC calendar getters.
 * Returns null for invalid Date instances.
 */
export function formatUtcIsoDate(date: Date): string | null {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
    return null;
  }
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Calculates exact completed calendar years in UTC between a validated birth date
 * and a UTC reference date. Returns null if the birth date is in the future.
 * Policy for Feb 29 leap-year birthdays: in non-leap years, the anniversary is
 * treated as March 1 (never Feb 28) to avoid premature adult eligibility.
 */
function calculateCalendarAgeUtc(parsed: ParsedCalendarDate, referenceDate: Date): number | null {
  const refYear = referenceDate.getUTCFullYear();
  const refMonth = referenceDate.getUTCMonth() + 1;
  const refDay = referenceDate.getUTCDate();

  if (
    parsed.year > refYear ||
    (parsed.year === refYear && parsed.month > refMonth) ||
    (parsed.year === refYear && parsed.month === refMonth && parsed.day > refDay)
  ) {
    return null;
  }

  let anniversaryMonth = parsed.month;
  let anniversaryDay = parsed.day;
  if (parsed.month === 2 && parsed.day === 29 && !isLeapYear(refYear)) {
    anniversaryMonth = 3;
    anniversaryDay = 1;
  }

  let ageYears = refYear - parsed.year;
  if (refMonth < anniversaryMonth || (refMonth === anniversaryMonth && refDay < anniversaryDay)) {
    ageYears -= 1;
  }

  return ageYears;
}

/**
 * Computes exact age in completed years using strict UTC calendar dates.
 * Accepts either a strict YYYY-MM-DD string or a Date (e.g., Prisma @db.Date).
 * Returns null for invalid dates, invalid reference dates, or future birth dates.
 */
export function computeExactAgeYearsUtc(
  dateOfBirth: string | Date,
  referenceDate: Date = new Date(),
): number | null {
  if (!(referenceDate instanceof Date) || !Number.isFinite(referenceDate.getTime())) {
    return null;
  }

  const normalized = typeof dateOfBirth === 'string' ? dateOfBirth : formatUtcIsoDate(dateOfBirth);
  if (!normalized) {
    return null;
  }

  const parsed = parseStrictIsoDate(normalized);
  if (!parsed) {
    return null;
  }

  return calculateCalendarAgeUtc(parsed, referenceDate);
}

/**
 * Evaluates 18+ eligibility strictly using UTC calendar dates.
 */
export function evaluateAgeEligibility(
  dateOfBirth: string,
  referenceDate: Date = new Date(),
): AgeEligibilityResult {
  const parsed = parseStrictIsoDate(dateOfBirth);
  if (!parsed) {
    return ISO_DATE_REGEX.test(dateOfBirth)
      ? { eligible: false, reason: 'INVALID_CALENDAR_DATE' }
      : { eligible: false, reason: 'INVALID_FORMAT' };
  }

  if (!(referenceDate instanceof Date) || !Number.isFinite(referenceDate.getTime())) {
    return { eligible: false, reason: 'INVALID_CALENDAR_DATE' };
  }

  const ageYears = calculateCalendarAgeUtc(parsed, referenceDate);
  if (ageYears === null) {
    return { eligible: false, reason: 'FUTURE_DATE' };
  }

  if (ageYears < AUTH_LIMITS.minAgeYears) {
    return { eligible: false, reason: 'UNDERAGE', ageYears };
  }

  if (ageYears > AUTH_LIMITS.maxAgeYears) {
    return { eligible: false, reason: 'OUT_OF_RANGE', ageYears };
  }

  return { eligible: true, ageYears, normalizedDate: dateOfBirth };
}
