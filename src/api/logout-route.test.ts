
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createSupabaseServerClient: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: mocks.createSupabaseServerClient,
}));

import { POST } from "@/app/auth/logout/route";

beforeEach(() => {
  vi.resetAllMocks();

  mocks.signOut.mockResolvedValue({ error: null });
  mocks.createSupabaseServerClient.mockResolvedValue({
    auth: { signOut: mocks.signOut },
  });
});

describe("POST /auth/logout", () => {
  it("rejects an untrusted origin", async () => {
    const request = new Request("http://localhost/auth/logout", {
      method: "POST",
      headers: {
        origin: "https://attacker.example",
      },
    });

    const response = await POST(request);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "UNTRUSTED_ORIGIN",
    });

    expect(mocks.createSupabaseServerClient).not.toHaveBeenCalled();
    expect(mocks.signOut).not.toHaveBeenCalled();
  });

  it("signs out and redirects for a same-origin request", async () => {
    const request = new Request("http://localhost/auth/logout", {
      method: "POST",
      headers: {
        origin: "http://localhost",
      },
    });

    const response = await POST(request);

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      "http://localhost/auth/login",
    );

    expect(mocks.createSupabaseServerClient).toHaveBeenCalledTimes(1);
    expect(mocks.signOut).toHaveBeenCalledTimes(1);
  });

  it("rejects requests without Origin or same-origin Fetch Metadata", async () => {
    const request = new Request("http://localhost/auth/logout", {
      method: "POST",
    });

    const response = await POST(request);

    expect(response.status).toBe(403);
    expect(mocks.signOut).not.toHaveBeenCalled();
  });
});
