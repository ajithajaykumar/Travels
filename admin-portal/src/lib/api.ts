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

export async function ensureCsrfToken(): Promise<string> {
  const fromCookie = readCookie('aurelia_csrf');
  if (fromCookie) {
    cachedCsrfToken = fromCookie;
    return fromCookie;
  }
  if (cachedCsrfToken) return cachedCsrfToken;
  const res = await fetch(`${API_BASE}/auth/csrf`, { credentials: 'include' });
  const data = await res.json();
  cachedCsrfToken = data.csrf_token;
  return data.csrf_token;
}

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

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  retryOnAuth = true
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers || {});

  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    const csrf = await ensureCsrfToken();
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

  if (
    res.status === 401 &&
    retryOnAuth &&
    !path.startsWith('/auth/login') &&
    !path.startsWith('/auth/refresh') &&
    !path.startsWith('/auth/mfa-verify')
  ) {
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

  if (!res.ok) {
    throw new ApiError(
      res.status,
      data?.detail || 'Request failed.',
      data?.errors
    );
  }

  return data as T;
}
