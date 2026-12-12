import { AiProviderError } from "./types";

const REQUEST_TIMEOUT_MS = 25_000;
const MAX_ATTEMPTS = 2;

export async function postJson(
  url: string, headers: Record<string, string>, body: unknown, fetcher: typeof fetch = fetch,
  options: { timeoutMs?: number; maxAttempts?: number } = {},
): Promise<unknown> {
  const maxAttempts = options.maxAttempts ?? MAX_ATTEMPTS;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let response: Response;
    try {
      response = await fetcher(url, {
        method: "POST", headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body), signal: AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") throw new AiProviderError("TIMEOUT");
      if (attempt < maxAttempts) continue;
      throw new AiProviderError("UNAVAILABLE");
    }
    if (!response.ok) {
      const code = response.status === 429 ? "QUOTA_EXHAUSTED"
        : response.status === 401 || response.status === 403 ? "AUTHENTICATION"
        : response.status >= 500 || response.status === 408 ? "UNAVAILABLE" : "REQUEST_FAILED";
      if ((response.status === 429 || response.status >= 500 || response.status === 408) && attempt < maxAttempts) {
        const retryMs = Math.min(Number(response.headers.get("retry-after") ?? 0) * 1000, 1000);
        await new Promise((resolve) => setTimeout(resolve, retryMs || 250));
        continue;
      }
      throw new AiProviderError(code);
    }
    try { return await response.json() as unknown; }
    catch { throw new AiProviderError("INVALID_OUTPUT"); }
  }
  throw new AiProviderError("UNAVAILABLE");
}

export function parseJsonText(value: unknown): unknown {
  if (typeof value !== "string") throw new AiProviderError("INVALID_OUTPUT");
  try { return JSON.parse(value) as unknown; }
  catch { throw new AiProviderError("INVALID_OUTPUT"); }
}
