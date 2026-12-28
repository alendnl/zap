import { ENVIRONMENT_HEADER, getEnvironment } from "../services/environment.ts";

export const TOKEN_STORAGE_KEY = "zap.student.token";
export const DEFAULT_TIMEOUT_MS = 30_000;

export class ApiError extends Error {
  status: number;
  detail: unknown;
  retryAfter: number | null;
  /** The whole answer of the server, if it was JSON. */
  body: unknown;

  constructor(
    status: number,
    message: string,
    detail: unknown = null,
    retryAfter: number | null = null,
    body: unknown = null
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
    this.retryAfter = retryAfter;
    this.body = body;
  }
}

interface ValidationDetailItem {
  loc?: Array<string | number>;
  msg?: string;
}

export function formatApiError(body: unknown, status: number, fallback?: string): string {
  const defaultMsg = fallback || `API error: ${status}`;
  if (!body) return defaultMsg;
  if (typeof body === "string") return body.trim() || defaultMsg;
  if (typeof body !== "object") return defaultMsg;

  const record = body as Record<string, unknown>;
  const detail = record.detail ?? record.message ?? record.error;
  if (typeof detail === "string") return detail.trim() || defaultMsg;
  if (Array.isArray(detail)) {
    const parts = detail
      .map((item: unknown) => {
        if (typeof item === "string") return item;
        if (typeof item === "object" && item !== null) {
          const entry = item as ValidationDetailItem;
          if (entry.loc && entry.msg) {
            const field = entry.loc[entry.loc.length - 1];
            return `${field ? `${String(field)}: ` : ""}${entry.msg}`;
          }
          if (entry.msg) return entry.msg;
        }
        return JSON.stringify(item);
      })
      .filter(Boolean);
    return parts.length > 0 ? parts.join("; ") : defaultMsg;
  }
  if (typeof detail === "object" && detail !== null) {
    const nested = detail as Record<string, unknown>;
    if (typeof nested.message === "string" && nested.message.trim()) return nested.message;
    if (typeof nested.msg === "string" && nested.msg.trim()) return nested.msg;
    return JSON.stringify(detail);
  }
  return defaultMsg;
}

function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  return null;
}

function safeReadToken(): string | null {
  if (typeof localStorage === "undefined") return null;
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

function isAuthBypassPath(path: string): boolean {
  const clean = path.split("?")[0];
  return (
    clean === "/api/v1/auth/login" ||
    clean === "/api/v1/auth/signup" ||
    clean === "/api/v1/auth/logout" ||
    clean === "/api/v1/auth/password/code" ||
    clean === "/api/v1/auth/password/reset"
  );
}

export interface ApiRequestOptions {
  body?: unknown;
  headers?: HeadersInit;
  signal?: AbortSignal;
  timeoutMs?: number;
  cache?: RequestCache;
  keepalive?: boolean;
  env?: string;
  skipAuthRedirect?: boolean;
  /** Another service than the API, such as the live quiz. It gets the login, but no environment. */
  baseUrl?: string;
  /** Skip attaching the stored Bearer token when calling public endpoints. */
  skipAuthHeader?: boolean;
}

export interface ApiClientConfig {
  baseUrl?: () => string;
  fetchImpl?: typeof fetch;
  getToken?: () => string | null;
  getEnv?: () => string;
  onUnauthorized?: () => void;
}

export interface ApiClient {
  get<T>(path: string, options?: ApiRequestOptions): Promise<T>;
  getWithHeaders<T>(
    path: string,
    options?: ApiRequestOptions
  ): Promise<{ data: T; headers: Headers }>;
  post<T>(path: string, options?: ApiRequestOptions): Promise<T>;
  put<T>(path: string, options?: ApiRequestOptions): Promise<T>;
  delete<T>(path: string, options?: ApiRequestOptions): Promise<T>;
  setUnauthorizedHandler(handler: (() => void) | null): void;
  resetUnauthorizedGuard(): void;
}

function resolveDefaultBaseUrl(): string {
  const envUrl =
    typeof process !== "undefined" ? process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, "") : "";
  if (envUrl) return envUrl;
  if (typeof process !== "undefined" && process.env.NODE_ENV === "development") {
    return "http://localhost:8000";
  }
  return "";
}

export function createApiClient(config: ApiClientConfig = {}): ApiClient {
  let unauthorizedHandler: (() => void) | null = config.onUnauthorized ?? null;
  let unauthorizedHandled = false;

  const getBaseUrl = config.baseUrl ?? resolveDefaultBaseUrl;
  const doFetch: typeof fetch = config.fetchImpl ?? ((input, init) => fetch(input, init));
  const getToken = config.getToken ?? safeReadToken;
  const getEnv = config.getEnv ?? getEnvironment;

  async function requestWithMeta<T>(
    method: string,
    path: string,
    options: ApiRequestOptions = {}
  ): Promise<{ data: T; headers: Headers }> {
    const base = options.baseUrl ?? getBaseUrl();
    if (!base) {
      throw new ApiError(0, "NEXT_PUBLIC_API_URL is not configured for this deployment.");
    }

    const headers = new Headers(options.headers);
    if (options.body !== undefined && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    } else if (!headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    if (options.baseUrl === undefined) headers.set(ENVIRONMENT_HEADER, options.env ?? getEnv());

    if (!options.skipAuthHeader) {
      const token = getToken();
      if (token && !headers.has("Authorization")) {
        headers.set("Authorization", `Bearer ${token}`);
      }
    }

    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const controller = new AbortController();
    let timedOut = false;

    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, timeoutMs)
        : null;

    const onExternalAbort = () => {
      controller.abort();
    };
    if (options.signal) {
      if (options.signal.aborted) {
        if (timer) clearTimeout(timer);
        throw options.signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
      }
      options.signal.addEventListener("abort", onExternalAbort, { once: true });
    }

    let response: Response;
    try {
      const init: RequestInit = {
        method,
        headers,
        signal: controller.signal,
      };
      if (options.cache !== undefined) {
        init.cache = options.cache;
      }
      if (options.keepalive) {
        init.keepalive = true;
      }
      if (options.body !== undefined) {
        init.body =
          typeof options.body === "string" ? options.body : JSON.stringify(options.body);
      }
      response = await doFetch(`${base}${path}`, init);
    } catch (err: unknown) {
      if (options.signal?.aborted) {
        throw err;
      }
      if (timedOut) {
        throw new ApiError(0, "Request timed out. Please try again.", null, null);
      }
      throw new ApiError(
        0,
        "Could not reach the server. Check your internet connection and try again.",
        null,
        null
      );
    } finally {
      if (timer) clearTimeout(timer);
      if (options.signal) {
        options.signal.removeEventListener("abort", onExternalAbort);
      }
    }

    if (!response.ok) {
      const retryAfter = parseRetryAfter(response.headers.get("Retry-After"));
      const rawText = await response.text().catch(() => "");
      let parsed: unknown = null;
      if (rawText) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      const detail =
        parsed && typeof parsed === "object" && "detail" in parsed
          ? (parsed as { detail?: unknown }).detail
          : parsed;
      const message = formatApiError(
        parsed ?? rawText,
        response.status,
        response.statusText || `API error: ${response.status}`
      );

      if (
        response.status === 401 &&
        !options.skipAuthRedirect &&
        !isAuthBypassPath(path) &&
        unauthorizedHandler &&
        !unauthorizedHandled
      ) {
        unauthorizedHandled = true;
        try {
          unauthorizedHandler();
        } catch {
          // Do not mask the original 401 error.
        }
      }

      throw new ApiError(response.status, message, detail, retryAfter, parsed);
    }

    if (response.status === 204 || response.status === 205) {
      return { data: undefined as T, headers: response.headers };
    }

    const text = await response.text().catch(() => "");
    if (!text.trim()) {
      return { data: undefined as T, headers: response.headers };
    }
    return { data: JSON.parse(text) as T, headers: response.headers };
  }

  async function request<T>(
    method: string,
    path: string,
    options: ApiRequestOptions = {}
  ): Promise<T> {
    const result = await requestWithMeta<T>(method, path, options);
    return result.data;
  }

  return {
    get: <T>(path: string, options?: ApiRequestOptions) => request<T>("GET", path, options),
    getWithHeaders: <T>(path: string, options?: ApiRequestOptions) =>
      requestWithMeta<T>("GET", path, options),
    post: <T>(path: string, options?: ApiRequestOptions) => request<T>("POST", path, options),
    put: <T>(path: string, options?: ApiRequestOptions) => request<T>("PUT", path, options),
    delete: <T>(path: string, options?: ApiRequestOptions) => request<T>("DELETE", path, options),
    setUnauthorizedHandler(handler: (() => void) | null) {
      unauthorizedHandler = handler;
      if (handler) unauthorizedHandled = false;
    },
    resetUnauthorizedGuard() {
      unauthorizedHandled = false;
    },
  };
}

export const api = createApiClient();
