import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { generateOpaqueToken, sha256Hex } from '../utils/crypto.util';
import { CsrfGuard } from './csrf.guard';

function makeContext(
  method: string,
  headers: Record<string, string>,
  csrfTokenHash?: string,
): ExecutionContext {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () => ({
        method,
        headers,
        auth: csrfTokenHash ? { csrfTokenHash } : undefined,
      }),
    }),
  } as unknown as ExecutionContext;
}

describe('CsrfGuard', () => {
  const reflector = {
    getAllAndOverride: jest.fn().mockReturnValue(false),
  } as unknown as Reflector;
  const config = {
    get: jest.fn().mockReturnValue('http://localhost:3000'),
  } as unknown as ConfigService;
  const guard = new CsrfGuard(reflector, config);

  it('allows safe GET requests', () => {
    expect(guard.canActivate(makeContext('GET', {}))).toBe(true);
  });

  it('blocks mutations from mismatched Origin', () => {
    const token = generateOpaqueToken(32);
    expect(() =>
      guard.canActivate(
        makeContext(
          'POST',
          { origin: 'https://evil.example', 'x-csrf-token': token },
          sha256Hex(token),
        ),
      ),
    ).toThrow(ForbiddenException);
  });

  it('blocks authenticated mutations missing or mismatching CSRF token', () => {
    const realToken = generateOpaqueToken(32);
    const wrongToken = generateOpaqueToken(32);
    expect(() =>
      guard.canActivate(
        makeContext('PATCH', { origin: 'http://localhost:3000' }, sha256Hex(realToken)),
      ),
    ).toThrow(ForbiddenException);
    expect(() =>
      guard.canActivate(
        makeContext(
          'PATCH',
          { origin: 'http://localhost:3000', 'x-csrf-token': wrongToken },
          sha256Hex(realToken),
        ),
      ),
    ).toThrow(ForbiddenException);
  });

  it('allows authenticated mutations with matching Origin and CSRF token', () => {
    const token = generateOpaqueToken(32);
    expect(
      guard.canActivate(
        makeContext(
          'PATCH',
          { origin: 'http://localhost:3000', 'x-csrf-token': token },
          sha256Hex(token),
        ),
      ),
    ).toBe(true);
  });
});
