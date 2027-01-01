import { describe, expect, it } from 'vitest';
import { formatMeetingLabel, getMeetingStatusTone, meetingTypeOptions } from './meetings-utils';

describe('meetings-utils', () => {
  it('formats enum labels into readable copy', () => {
    expect(formatMeetingLabel('SAFETY_CANCELLED')).toBe('Safety Cancelled');
    expect(formatMeetingLabel('COFFEE_OR_TEA')).toBe('Coffee Or Tea');
  });

  it('returns distinct accessible light-theme badge tones', () => {
    expect(getMeetingStatusTone('SCHEDULED')).toContain('#1E6B47');
    expect(getMeetingStatusTone('SAFETY_CANCELLED')).toContain('#8F3764');
    expect(getMeetingStatusTone('PENDING')).toContain('#5B41B4');
  });

  it('provides public meeting type options', () => {
    const opts = meetingTypeOptions();
    expect(opts.length).toBeGreaterThanOrEqual(5);
    expect(opts.some((o) => o.value === 'COFFEE_OR_TEA')).toBe(true);
  });
});
