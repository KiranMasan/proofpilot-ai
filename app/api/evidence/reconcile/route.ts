import { NextResponse } from "next/server";

import { getAuthenticatedUser } from "@/lib/auth/current-user";
import { hasTrustedOrigin } from "@/lib/http/request";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { MAX_EVIDENCE_BYTES } from "@/lib/evidence/files";
import { reconcilePendingEvidence } from "@/lib/evidence/reconcile";

export const maxDuration = 60;

export async function POST(request: Request) {
  if (!hasTrustedOrigin(request)) {
    return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  }

  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  }

  const bucket = process.env.SUPABASE_STORAGE_BUCKET;
  if (!bucket) {
    return NextResponse.json({ error: "STORAGE_NOT_CONFIGURED" }, { status: 503 });
  }

  try {
    const supabase = await createSupabaseServerClient();
    const result = await reconcilePendingEvidence(
      user.id,
      async (storagePath) => {
        const downloaded = await supabase.storage.from(bucket).download(storagePath);
        if (downloaded.error || !downloaded.data) {
          const error = downloaded.error;
          if (
            error &&
            "status" in error &&
            typeof error.status === "number" &&
            error.status === 404
          ) {
            return { kind: "missing" as const };
          }
          return { kind: "unavailable" as const };
        }
        if (downloaded.data.size > MAX_EVIDENCE_BYTES) {
          return { kind: "too-large" as const };
        }
        return {
          kind: "found" as const,
          bytes: new Uint8Array(await downloaded.data.arrayBuffer()),
        };
      },
    );
    return NextResponse.json(result, { status: 200, headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json(
      { error: "RECONCILIATION_UNAVAILABLE" },
      { status: 503, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
