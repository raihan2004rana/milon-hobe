import { describe, expect, it } from 'vitest';
import { BRAND, HealthResponseSchema, LIGHT_THEME_COLORS } from './index';

describe('shared brand and schemas', () => {
  it('enforces the 18+ minimum age requirement and light theme palette', () => {
    expect(BRAND.name).toBe('Milon Hobe');
    expect(BRAND.minimumAge).toBe(18);
    expect(LIGHT_THEME_COLORS.backgroundPrimary).toBe('#FFFFFF');
    expect(LIGHT_THEME_COLORS.accentViolet).toBe('#8064D8');
  });

  it('validates a compliant health response payload', () => {
    const parsed = HealthResponseSchema.safeParse({
      status: 'ok',
      service: 'milon-hobe-api',
      timestamp: '2026-12-31T07:00:00.000Z',
      environment: 'test',
      uptimeSeconds: 12.5,
    });

    expect(parsed.success).toBe(true);
  });

  it('rejects an invalid health response status', () => {
    const parsed = HealthResponseSchema.safeParse({
      status: 'unknown',
      service: 'milon-hobe-api',
      timestamp: '2026-12-31T07:00:00.000Z',
      environment: 'test',
      uptimeSeconds: -1,
    });

    expect(parsed.success).toBe(false);
  });
});
