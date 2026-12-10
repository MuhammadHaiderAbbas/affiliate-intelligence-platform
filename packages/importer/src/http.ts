// HTTP with a timeout and a few retries for rate limits and server errors.

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function request(url: string, init: RequestInit = {}, attempts = 3, timeoutMs = 30_000): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      if (response.ok) return response;
      const body = (await response.text().catch(() => "")).slice(0, 300);
      const error = new HttpError(response.status, `${init.method ?? "GET"} ${redact(url)} → ${response.status} ${body}`);
      if (response.status !== 429 && response.status < 500) throw error;
      lastError = error;
      const retryAfter = Number(response.headers.get("retry-after"));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 30) * 1000 : 1000 * 2 ** attempt);
    } catch (error) {
      if (error instanceof HttpError && error.status !== 429 && error.status < 500) throw error;
      lastError = error;
      if (attempt < attempts) await sleep(1000 * 2 ** attempt);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function getJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await request(url, { ...init, headers: { accept: "application/json", ...init.headers } });
  return (await response.json()) as T;
}

export async function postJson<T>(url: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  const response = await request(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return (await response.json()) as T;
}

/** Hide keys that networks put in URLs (Awin feed links, YouTube key). */
export function redact(url: string): string {
  return url
    .replace(/(apikey\/)[^/]+/i, "$1***")
    .replace(/([?&](?:key|apikey|api_key|token)=)[^&]+/gi, "$1***");
}
