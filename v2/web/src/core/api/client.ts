import { ENV } from '../config/env';
import { isDomainScoped, withRequestDomain } from '../utils/domains';

export class ApiError extends Error {
  status: number;
  data: unknown;

  constructor(status: number, message: string, data?: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

/** The API's own explanation when it wrote one for the user, otherwise the fallback. */
export function apiErrorMessage(error: unknown, fallback: string): string {
  const isForUser = error instanceof ApiError && error.status < 500 && /[\u0600-\u06FF]/.test(error.message);
  return isForUser ? error.message : fallback;
}

const TOKEN_KEY = 'hala_token';

let onUnauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: () => void): void {
  onUnauthorizedHandler = handler;
}

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

interface RequestOptions extends RequestInit {
  params?: Record<string, string | number | undefined>;
  skipAuth?: boolean;
}

export function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  if (!isDomainScoped(options.method, path)) return send<T>(path, options);
  return withRequestDomain((domainId) =>
    send<T>(path, domainId ? { ...options, headers: { 'X-Domain-Id': domainId } } : options),
  );
}

async function send<T>(path: string, options: RequestOptions): Promise<T> {
  const { params, skipAuth = false, headers: customHeaders, ...rest } = options;

  const url = new URL(`${ENV.apiUrl}${path}`);
  if (params) {
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== '') {
        url.searchParams.set(key, String(value));
      }
    });
  }

  const headers = new Headers(customHeaders);
  if (!headers.has('Content-Type') && rest.body && !(rest.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  if (!skipAuth) {
    const token = getStoredToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(url.toString(), {
    ...rest,
    headers,
  });

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!response.ok) {
    if (response.status === 401 && !skipAuth && onUnauthorizedHandler) {
      onUnauthorizedHandler();
    }
    const msg =
      typeof data === 'object' && data !== null && 'message' in data
        ? String((data as { message: unknown }).message)
        : `HTTP ${response.status}`;
    throw new ApiError(response.status, msg, data);
  }

  return data as T;
}

interface DownloadOptions {
  method?: string;
  body?: BodyInit;
  headers?: HeadersInit;
}

export function apiDownloadBlob(path: string, options: DownloadOptions = {}): Promise<Blob> {
  if (!isDomainScoped(options.method, path)) return download(path, options);
  return withRequestDomain((domainId) =>
    download(path, domainId ? { ...options, headers: { 'X-Domain-Id': domainId } } : options),
  );
}

async function download(path: string, options: DownloadOptions): Promise<Blob> {
  const url = new URL(`${ENV.apiUrl}${path}`);
  const headers = new Headers(options.headers);
  const token = getStoredToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    body: options.body,
    headers,
  });

  if (!response.ok) {
    if (response.status === 401 && onUnauthorizedHandler) {
      onUnauthorizedHandler();
    }
    throw new ApiError(response.status, `HTTP ${response.status}`);
  }

  return response.blob();
}
