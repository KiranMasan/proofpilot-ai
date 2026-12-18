
export async function readBoundedJson(
  request: Request,
  maxBytes = 64 * 1024,
): Promise<unknown> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new Error("INVALID_BODY_LIMIT");
  }

  const contentLength = request.headers.get("content-length");

  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength)) {
      throw new Error("INVALID_CONTENT_LENGTH");
    }

    const declaredLength = Number(contentLength);

    if (!Number.isSafeInteger(declaredLength)) {
      throw new Error("INVALID_CONTENT_LENGTH");
    }

    if (declaredLength > maxBytes) {
      throw new Error("BODY_TOO_LARGE");
    }
  }

  const reader = request.body?.getReader();

  if (!reader) {
    throw new Error("BODY_REQUIRED");
  }

  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();

    if (done) break;
    if (!value) continue;

    total += value.byteLength;

    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        // The size limit has already been enforced.
      }

      throw new Error("BODY_TOO_LARGE");
    }

    chunks.push(value);
  }

  if (contentLength !== null && total !== Number(contentLength)) {
    throw new Error("INVALID_CONTENT_LENGTH");
  }

  const bytes = new Uint8Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const body = new TextDecoder("utf-8", {
    fatal: true,
  }).decode(bytes);

  return JSON.parse(body) as unknown;
}

export function hasTrustedOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");

  if (!origin) {
    return request.headers.get("sec-fetch-site") === "same-origin";
  }

  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export async function readBoundedRequest(
  request: Request,
  maxBytes: number,
): Promise<Request> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new Error("INVALID_BODY_LIMIT");
  }

  const contentLength = request.headers.get("content-length");

  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength)) {
      throw new Error("INVALID_CONTENT_LENGTH");
    }

    const declaredLength = Number(contentLength);

    if (!Number.isSafeInteger(declaredLength)) {
      throw new Error("INVALID_CONTENT_LENGTH");
    }

    if (declaredLength > maxBytes) {
      throw new Error("BODY_TOO_LARGE");
    }
  }

  const reader = request.body?.getReader();

  if (!reader) {
    throw new Error("BODY_REQUIRED");
  }

  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();

    if (done) break;
    if (!value) continue;

    total += value.byteLength;

    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        // The size limit has already been enforced.
      }

      throw new Error("BODY_TOO_LARGE");
    }

    chunks.push(value);
  }

  if (contentLength !== null && total !== Number(contentLength)) {
    throw new Error("INVALID_CONTENT_LENGTH");
  }

  const bytes = new Uint8Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const headers = new Headers(request.headers);

  headers.delete("content-length");
  headers.delete("transfer-encoding");

  return new Request(request.url, {
    method: request.method,
    headers,
    body: bytes,
    signal: request.signal,
  });
}
