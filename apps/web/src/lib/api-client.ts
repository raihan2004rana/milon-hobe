import { CSRF_HEADER_NAME } from '@milon-hobe/shared';
import { getPublicEnv } from './env';

export class ApiClientError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

export function readCookieValue(cookieString: string, name: string): string | null {
  const prefix = `${name}=`;
  for (const part of cookieString.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length));
    }
  }
  return null;
}

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function apiRequest<TResponse>(
  path: string,
  options: RequestInit = {},
): Promise<TResponse> {
  const { NEXT_PUBLIC_API_URL } = getPublicEnv();
  const method = (options.method ?? 'GET').toUpperCase();
  const headers = new Headers(options.headers);

  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  // Never read session tokens from localStorage; CSRF token comes from non-HttpOnly mh_csrf cookie.
  if (MUTATION_METHODS.has(method) && typeof document !== 'undefined') {
    const csrfToken = readCookieValue(document.cookie, 'mh_csrf');
    if (csrfToken && !headers.has(CSRF_HEADER_NAME)) {
      headers.set(CSRF_HEADER_NAME, csrfToken);
    }
  }

  const response = await fetch(`${NEXT_PUBLIC_API_URL}${path}`, {
    ...options,
    method,
    headers,
    credentials: 'include',
  });

  const isJson = response.headers.get('content-type')?.includes('application/json');
  const payload = isJson ? ((await response.json()) as Record<string, unknown>) : null;

  if (!response.ok) {
    const message =
      payload && typeof payload['message'] === 'string'
        ? payload['message']
        : 'Something went wrong. Please try again.';
    throw new ApiClientError(response.status, message);
  }

  return payload as TResponse;
}
