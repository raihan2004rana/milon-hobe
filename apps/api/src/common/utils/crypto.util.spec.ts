import { generateOpaqueToken, safeEqualHex, sha256Hex } from './crypto.util';

describe('crypto util', () => {
  it('generates distinct high-entropy opaque tokens', () => {
    const a = generateOpaqueToken(32);
    const b = generateOpaqueToken(32);
    expect(a.length).toBeGreaterThanOrEqual(42);
    expect(a).not.toBe(b);
  });

  it('computes SHA-256 hex digest and compares in constant time', () => {
    const digest = sha256Hex('sample-token');
    expect(digest).toHaveLength(64);
    expect(safeEqualHex(digest, digest)).toBe(true);
    expect(safeEqualHex(digest, sha256Hex('other-token'))).toBe(false);
    expect(safeEqualHex(digest, 'short')).toBe(false);
  });
});
