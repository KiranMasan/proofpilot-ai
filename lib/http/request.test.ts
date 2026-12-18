
import { describe, expect, it } from "vitest";
import {
  hasTrustedOrigin,
  readBoundedJson,
  readBoundedRequest,
} from "./request";

describe("readBoundedJson", () => {
  it("parses valid JSON within the configured limit", async () => {
    const request = new Request("http://localhost/api/test", {
      method: "POST",
      body: JSON.stringify({ hello: "world" }),
    });

    await expect(readBoundedJson(request, 100)).resolves.toEqual({
      hello: "world",
    });
  });

  it("rejects an oversized declared body", async () => {
    const request = new Request("http://localhost/api/test", {
      method: "POST",
      headers: { "content-length": "200" },
      body: "{}",
    });

    await expect(readBoundedJson(request, 100)).rejects.toThrow(
      "BODY_TOO_LARGE",
    );
  });

  it("rejects a body that exceeds the limit while streaming", async () => {
    const request = new Request("http://localhost/api/test", {
      method: "POST",
      body: JSON.stringify({ message: "this is too large" }),
    });

    await expect(readBoundedJson(request, 5)).rejects.toThrow(
      "BODY_TOO_LARGE",
    );
  });

  it("rejects an invalid body limit", async () => {
    const request = new Request("http://localhost/api/test", {
      method: "POST",
      body: "{}",
    });

    await expect(readBoundedJson(request, 0)).rejects.toThrow(
      "INVALID_BODY_LIMIT",
    );
  });

  it("rejects a request without a body", async () => {
    const request = new Request("http://localhost/api/test", {
      method: "POST",
    });

    await expect(readBoundedJson(request)).rejects.toThrow(
      "BODY_REQUIRED",
    );
  });

  it("rejects malformed JSON", async () => {
    const request = new Request("http://localhost/api/test", {
      method: "POST",
      body: "{invalid}",
    });

    await expect(readBoundedJson(request)).rejects.toThrow();
  });

  it("rejects invalid UTF-8", async () => {
    const request = new Request("http://localhost/api/test", {
      method: "POST",
      body: new Uint8Array([0xc3, 0x28]),
    });

    await expect(readBoundedJson(request)).rejects.toThrow();
  });
});

describe("readBoundedRequest", () => {
  it("reconstructs a bounded request and preserves its body", async () => {
    const form = new FormData();
    form.append("description", "Evidence upload");

    const request = new Request("http://localhost/api/evidence", {
      method: "POST",
      body: form,
    });

    const bounded = await readBoundedRequest(request, 10_000);
    const parsed = await bounded.formData();

    expect(parsed.get("description")).toBe("Evidence upload");
    expect(bounded.method).toBe("POST");
    expect(bounded.headers.get("content-type")).toContain(
      "multipart/form-data",
    );
  });

  it("rejects a body that exceeds the streaming limit", async () => {
    const request = new Request("http://localhost/api/evidence", {
      method: "POST",
      body: "x".repeat(100),
    });

    await expect(readBoundedRequest(request, 10)).rejects.toThrow(
      "BODY_TOO_LARGE",
    );
  });

  it("rejects an oversized declared body", async () => {
    const request = new Request("http://localhost/api/evidence", {
      method: "POST",
      headers: { "content-length": "200" },
      body: "x",
    });

    await expect(readBoundedRequest(request, 100)).rejects.toThrow(
      "BODY_TOO_LARGE",
    );
  });

  it("rejects an invalid body limit", async () => {
    const request = new Request("http://localhost/api/evidence", {
      method: "POST",
      body: "x",
    });

    await expect(readBoundedRequest(request, -1)).rejects.toThrow(
      "INVALID_BODY_LIMIT",
    );
  });

  it("rejects a request without a body", async () => {
    const request = new Request("http://localhost/api/evidence", {
      method: "POST",
    });

    await expect(readBoundedRequest(request, 100)).rejects.toThrow(
      "BODY_REQUIRED",
    );
  });
  it("rejects a malformed Content-Length header", async () => {
  const request = new Request("http://localhost/api/evidence", {
    method: "POST",
    headers: { "content-length": "invalid" },
    body: "x",
  });

  await expect(readBoundedRequest(request, 100)).rejects.toThrow(
    "INVALID_CONTENT_LENGTH",
  );
});

it("rejects a Content-Length that does not match the streamed body", async () => {
  const request = new Request("http://localhost/api/evidence", {
    method: "POST",
    headers: { "content-length": "2" },
    body: "actual-body",
  });

  await expect(readBoundedRequest(request, 100)).rejects.toThrow(
    "INVALID_CONTENT_LENGTH",
  );
});
});

describe("hasTrustedOrigin", () => {
  it("accepts a matching origin", () => {
    const request = new Request("https://example.com/api/test", {
      headers: { origin: "https://example.com" },
    });

    expect(hasTrustedOrigin(request)).toBe(true);
  });

  it("rejects a different origin", () => {
    const request = new Request("https://example.com/api/test", {
      headers: { origin: "https://attacker.example" },
    });

    expect(hasTrustedOrigin(request)).toBe(false);
  });

  it("rejects an invalid origin", () => {
    const request = new Request("https://example.com/api/test", {
      headers: { origin: "not a valid origin" },
    });

    expect(hasTrustedOrigin(request)).toBe(false);
  });

  it("requires same-origin fetch metadata when Origin is absent", () => {
    const sameOrigin = new Request("https://example.com/api/test", {
      headers: { "sec-fetch-site": "same-origin" },
    });

    const crossSite = new Request("https://example.com/api/test", {
      headers: { "sec-fetch-site": "cross-site" },
    });

    expect(hasTrustedOrigin(sameOrigin)).toBe(true);
    expect(hasTrustedOrigin(crossSite)).toBe(false);
  });
});
