export interface Session {
  baseUrl: string;
  token: string;
}

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }

  get isUnauthorized() {
    return this.status === 401;
  }
  get isConflict() {
    return this.status === 409;
  }
}

export const normalizeBaseUrl = (url: string) => url.trim().replace(/\/+$/, "");

/** JSON request against the HomeChore API. Network failures become status 0. */
export async function apiRequest<T>(session: Session, method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${session.baseUrl}${path}`, {
      method,
      headers: {
        ...(session.token ? { Authorization: `Bearer ${session.token}` } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiRequestError(0, "network", "Can't reach the server. Check your connection.");
  }

  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // Non-JSON response (e.g. a proxy error page).
  }
  if (!res.ok) {
    const err = json?.error;
    throw new ApiRequestError(res.status, err?.code ?? "http_error", err?.message ?? `Request failed (${res.status})`);
  }
  return json as T;
}

/** Calls a sign-in endpoint, which needs no token. */
export const publicRequest = <T>(baseUrl: string, method: string, path: string, body?: unknown) =>
  apiRequest<T>({ baseUrl: normalizeBaseUrl(baseUrl), token: "" }, method, path, body);
