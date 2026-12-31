import { describe, expect, it } from 'vitest';
import { getPublicEnv } from './env';

describe('getPublicEnv', () => {
  it('defaults NEXT_PUBLIC_API_URL for local development', () => {
    expect(getPublicEnv({})).toEqual({
      NEXT_PUBLIC_API_URL: 'http://localhost:4000/api/v1',
    });
  });

  it('throws on invalid URL', () => {
    expect(() => getPublicEnv({ NEXT_PUBLIC_API_URL: 'invalid-url' })).toThrow(
      /Invalid public environment/,
    );
  });
});
