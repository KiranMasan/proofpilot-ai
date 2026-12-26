import { afterEach, describe, expect, it, vi } from "vitest";
import { postJson } from "./http";

const jsonResponse = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("postJson", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns successfully parsed JSON", async () => {
    const fetcher = vi.fn(async () => jsonResponse({ result: "ok" }));

    await expect(
      postJson("https://example.test", {}, {}, fetcher as unknown as typeof fetch),
    ).resolves.toEqual({ result: "ok" });

    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("classifies authentication errors", async () => {
    for (const status of [401, 403]) {
      const fetcher = vi.fn(async () => jsonResponse({}, status));

      await expect(
        postJson("https://example.test", {}, {}, fetcher as unknown as typeof fetch),
      ).rejects.toMatchObject({ code: "AUTHENTICATION" });

      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it("classifies quota exhaustion", async () => {
    const fetcher = vi.fn(async () => jsonResponse({}, 429));

    await expect(
      postJson("https://example.test", {}, {}, fetcher as unknown as typeof fetch, {
        maxAttempts: 1,
      }),
    ).rejects.toMatchObject({ code: "QUOTA_EXHAUSTED" });
  });

  it("retries server errors only within the configured attempt limit", async () => {
    const fetcher = vi.fn(async () => jsonResponse({}, 503));

    await expect(
      postJson("https://example.test", {}, {}, fetcher as unknown as typeof fetch, {
        maxAttempts: 2,
      }),
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });

    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("does not retry malformed JSON", async () => {
    const fetcher = vi.fn(async () =>
      new Response("{invalid-json", { status: 200 }),
    );

    await expect(
      postJson("https://example.test", {}, {}, fetcher as unknown as typeof fetch),
    ).rejects.toMatchObject({ code: "INVALID_OUTPUT" });

    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("does not retry a timeout", async () => {
    const fetcher = vi.fn(async () => {
      throw new DOMException("timed out", "TimeoutError");
    });

    await expect(
      postJson("https://example.test", {}, {}, fetcher as unknown as typeof fetch, {
        maxAttempts: 2,
      }),
    ).rejects.toMatchObject({ code: "TIMEOUT" });

    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("retries network failures within the configured attempt limit", async () => {
    const fetcher = vi.fn(async () => {
      throw new Error("Network unavailable");
    });

    await expect(
      postJson("https://example.test", {}, {}, fetcher as unknown as typeof fetch, {
        maxAttempts: 2,
      }),
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });

    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("classifies a timeout while reading the response body", async () => {
    const response = new Response(null, { status: 200 });

    vi.spyOn(response, "json").mockRejectedValue(
      new DOMException("body timed out", "TimeoutError"),
    );

    const fetcher = vi.fn(async () => response);

    await expect(
      postJson("https://example.test", {}, {}, fetcher as unknown as typeof fetch),
    ).rejects.toMatchObject({ code: "TIMEOUT" });

    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
