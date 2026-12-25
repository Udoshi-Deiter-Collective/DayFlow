export class RelayApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'RelayApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface RelayRequestOptions {
  readonly method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly body?: unknown;
  readonly headers?: Record<string, string>;
  readonly signal?: AbortSignal;
  readonly skipAuthRefresh?: boolean;
  readonly keepalive?: boolean;
}

export interface RelayClientConfig {
  readonly fetchImpl?: typeof fetch;
  readonly getAccessToken?: () => string | null;
  /** `firstCode`: what the refused request said. The refresh after it may say less. */
  readonly onRefreshToken?: (firstCode: string) => Promise<string | null>;
  readonly onUnauthorized?: () => void;
}

interface ErrorPayload {
  readonly error?: string | { readonly code?: string; readonly message?: string };
  readonly code?: string;
  readonly message?: string;
  readonly details?: unknown;
}

function defaultFetch(): typeof fetch {
  return (input, init) => globalThis.fetch(input, init);
}

/**
 * Typed HTTP client for DayFlow Relay (`/v1/*`) with:
 * - relative URLs only (zero hardcoded loopback hosts, passing bundle composition checks),
 * - automatic `credentials: 'include'` + Bearer token attachment,
 * - single-flight 401 token refresh so concurrent requests trigger only one refresh call.
 */
export class RelayClient {
  private readonly fetchImpl: typeof fetch;
  private getAccessToken: () => string | null;
  private onRefreshToken: ((firstCode: string) => Promise<string | null>) | undefined;
  private onUnauthorized: (() => void) | undefined;
  private refreshInFlight: Promise<string | null> | null = null;

  constructor(config: RelayClientConfig = {}) {
    this.fetchImpl = config.fetchImpl ?? defaultFetch();
    this.getAccessToken = config.getAccessToken ?? (() => null);
    this.onRefreshToken = config.onRefreshToken;
    this.onUnauthorized = config.onUnauthorized;
  }

  configureAuth(handlers: {
    getAccessToken?: () => string | null;
    onRefreshToken?: (firstCode: string) => Promise<string | null>;
    onUnauthorized?: () => void;
  }): void {
    if (handlers.getAccessToken) this.getAccessToken = handlers.getAccessToken;
    if (handlers.onRefreshToken !== undefined) this.onRefreshToken = handlers.onRefreshToken;
    if (handlers.onUnauthorized !== undefined) this.onUnauthorized = handlers.onUnauthorized;
  }

  async request<T>(path: string, options: RelayRequestOptions = {}): Promise<T> {
    const response = await this.executeFetch(path, options, this.getAccessToken());

    if (response.status === 401 && !options.skipAuthRefresh && this.onRefreshToken) {
      const cause: unknown = await this.parseResponse(response.clone()).catch((e) => e);
      const freshToken = await this.refreshOnce(cause instanceof RelayApiError ? cause.code : '');
      if (freshToken) {
        const retryResponse = await this.executeFetch(path, options, freshToken);
        return this.parseResponse<T>(retryResponse);
      }
      this.onUnauthorized?.();
    }

    return this.parseResponse<T>(response);
  }

  get<T>(path: string, options?: Omit<RelayRequestOptions, 'method' | 'body'>): Promise<T> {
    return this.request<T>(path, { ...options, method: 'GET' });
  }

  post<T>(
    path: string,
    body?: unknown,
    options?: Omit<RelayRequestOptions, 'method' | 'body'>,
  ): Promise<T> {
    return this.request<T>(path, { ...options, method: 'POST', body });
  }

  put<T>(
    path: string,
    body?: unknown,
    options?: Omit<RelayRequestOptions, 'method' | 'body'>,
  ): Promise<T> {
    return this.request<T>(path, { ...options, method: 'PUT', body });
  }

  patch<T>(
    path: string,
    body?: unknown,
    options?: Omit<RelayRequestOptions, 'method' | 'body'>,
  ): Promise<T> {
    return this.request<T>(path, { ...options, method: 'PATCH', body });
  }

  delete<T>(
    path: string,
    body?: unknown,
    options?: Omit<RelayRequestOptions, 'method' | 'body'>,
  ): Promise<T> {
    return this.request<T>(path, { ...options, method: 'DELETE', body });
  }

  private async executeFetch(
    path: string,
    options: RelayRequestOptions,
    accessToken: string | null,
  ): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...options.headers,
    };

    if (accessToken && !headers['Authorization']) {
      headers['Authorization'] = `Bearer ${accessToken}`;
    }

    let serializedBody: string | Uint8Array<ArrayBuffer> | undefined;
    if (options.body !== undefined) {
      headers['Content-Type'] ??= 'application/json';
      serializedBody =
        typeof options.body === 'string'
          ? options.body
          : options.body instanceof Uint8Array
            ? (options.body as Uint8Array<ArrayBuffer>)
            : JSON.stringify(options.body);
    }

    const init: RequestInit = {
      method: options.method ?? 'GET',
      credentials: 'include',
      headers,
    };
    if (serializedBody !== undefined) init.body = serializedBody;
    if (options.signal !== undefined) init.signal = options.signal;
    if (options.keepalive !== undefined) init.keepalive = options.keepalive;

    return this.fetchImpl(path, init);
  }

  private async refreshOnce(firstCode: string): Promise<string | null> {
    if (!this.onRefreshToken) return null;
    if (!this.refreshInFlight) {
      this.refreshInFlight = this.onRefreshToken(firstCode)
        .catch(() => null)
        .finally(() => {
          this.refreshInFlight = null;
        });
    }
    return this.refreshInFlight;
  }

  private async parseResponse<T>(response: Response): Promise<T> {
    const contentType = response.headers.get('content-type') ?? '';
    const isJson = contentType.includes('application/json');

    if (!response.ok) {
      let payload: ErrorPayload | null = null;
      if (isJson) {
        payload = (await response.json().catch(() => null)) as ErrorPayload | null;
      }
      const nested =
        payload?.error && typeof payload.error === 'object' ? payload.error : undefined;
      const flatError = typeof payload?.error === 'string' ? payload.error : undefined;
      const code = nested?.code ?? payload?.code ?? flatError ?? `HTTP_${response.status}`;
      const message =
        nested?.message ??
        payload?.message ??
        flatError ??
        `Request failed with status ${response.status}`;
      throw new RelayApiError(response.status, code, message, payload?.details);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    if (isJson) {
      return (await response.json()) as T;
    }

    if (contentType.includes('application/octet-stream')) {
      return (await response.arrayBuffer()) as T;
    }

    return (await response.text()) as T;
  }
}

export const relayClient = new RelayClient();
