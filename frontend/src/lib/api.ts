const API_BASE = '/api/v1';

let cachedCsrfToken: string | null = null;
let refreshInFlight: Promise<boolean> | null = null;

export function clearCachedCsrfToken(): void {
  cachedCsrfToken = null;
}

function readCookie(name: string): string | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = document.cookie.match(new RegExp(`(?:^|; )${escaped}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

/** Get the anti-forgery token. `fresh` asks the server for a new one (it replaces an invalid cookie). */
export async function ensureCsrfToken(fresh = false): Promise<string> {
  if (!fresh) {
    const fromCookie = readCookie('aurelia_csrf');
    if (fromCookie) {
      cachedCsrfToken = fromCookie;
      return fromCookie;
    }
    if (cachedCsrfToken) return cachedCsrfToken;
  }
  const res = await fetch(`${API_BASE}/auth/csrf`, { credentials: 'include' });
  const data = res.ok && (res.headers.get('content-type') || '').includes('application/json') ? await res.json() : null;
  if (!data?.csrf_token) {
    throw new ApiError(res.status, friendlyStatusMessage(res.status));
  }
  cachedCsrfToken = data.csrf_token;
  return data.csrf_token;
}

/** Message for a failed response that carried no JSON (for example an nginx 429 or 502 page). */
function friendlyStatusMessage(status: number): string {
  if (status === 429) return 'Too many requests. Please wait a minute and try again.';
  if (status >= 500) return 'The server is busy right now. Please try again in a moment.';
  return 'Request failed. Please try again.';
}

// Paths where a 401 means "wrong password or code", not "session expired": never refresh and repeat them.
const NO_REFRESH_PATHS = ['/auth/login', '/auth/refresh', '/auth/mfa-verify', '/auth/admin-reauth'];

export class ApiError extends Error {
  status: number;
  detail: string;
  errors?: Array<{ field: string; message: string }>;

  constructor(status: number, detail: string, errors?: Array<{ field: string; message: string }>) {
    super(detail);
    this.status = status;
    this.detail = detail;
    this.errors = errors;
  }
}

/** A short message for the visitor: the first field problem, else the server's detail, else the fallback. */
export function apiErrorMessage(err: unknown, fallback: string): string {
  if (!(err instanceof ApiError)) return fallback;
  const first = err.errors?.[0]?.message?.replace(/^Value error, /, '');
  return first || err.detail || fallback;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  retryOnAuth = true,
  csrfRetried = false
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers || {});

  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    const csrf = await ensureCsrfToken(csrfRetried);
    headers.set('X-CSRF-Token', csrf);
  }

  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    method,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && retryOnAuth && !NO_REFRESH_PATHS.some((p) => path.startsWith(p))) {
    if (!refreshInFlight) {
      refreshInFlight = (async () => {
        try {
          const refreshRes = await fetch(`${API_BASE}/auth/refresh`, {
            method: 'POST',
            headers: { 'X-CSRF-Token': await ensureCsrfToken() },
            credentials: 'include',
          });
          if (refreshRes.ok) {
            cachedCsrfToken = readCookie('aurelia_csrf') || cachedCsrfToken;
            return true;
          }
          return false;
        } catch {
          return false;
        } finally {
          refreshInFlight = null;
        }
      })();
    }
    const refreshed = await refreshInFlight;
    if (refreshed) {
      return apiRequest<T>(path, options, false);
    }
    if (path.startsWith('/admin') || path === '/auth/me') {
      window.dispatchEvent(new CustomEvent('kgr:auth-required'));
    }
  } else if (res.status === 401 && (path.startsWith('/admin') || path === '/auth/me')) {
    window.dispatchEvent(new CustomEvent('kgr:auth-required'));
  }

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;

  // A stale token (old cookie, or the server's key changed): get a fresh one and try once more.
  if (res.status === 403 && data?.detail === 'CSRF validation failed.' && !csrfRetried) {
    cachedCsrfToken = null;
    return apiRequest<T>(path, options, retryOnAuth, true);
  }

  if (!res.ok) {
    throw new ApiError(
      res.status,
      data?.detail || friendlyStatusMessage(res.status),
      data?.errors
    );
  }

  return data as T;
}
