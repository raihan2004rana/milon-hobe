import { describe, expect, it } from 'vitest';
import { readCookieValue } from './api-client';

describe('readCookieValue', () => {
  it('extracts the requested cookie value safely', () => {
    const header = 'foo=bar; mh_csrf=abc123token; other=1';
    expect(readCookieValue(header, 'mh_csrf')).toBe('abc123token');
    expect(readCookieValue(header, 'missing')).toBeNull();
  });
});
