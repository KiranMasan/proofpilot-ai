import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/current-user";
import { getWorkspaceForUser } from "@/lib/auth/workspace-access";
import { withAuthenticatedDatabase } from "@/lib/db/scoped";
import { uuidParamSchema } from "@/lib/http/params";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { canReadEvidence } from "@/src/domain/evidence-access";

type Context = { params: Promise<{ evidenceId: string }> };

export async function GET(_request: Request, { params }: Context) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { evidenceId } = await params;
  if (!uuidParamSchema.safeParse(evidenceId).success) return NextResponse.json({ error: "EVIDENCE_NOT_FOUND" }, { status: 404 });
  const bucket = process.env.SUPABASE_STORAGE_BUCKET;
  if (!bucket) return NextResponse.json({ error: "STORAGE_NOT_CONFIGURED" }, { status: 503 });
  try {
    const evidence = await withAuthenticatedDatabase(user.id, async (tx) => {
      const membership = await getWorkspaceForUser(tx, user);
      if (!membership) return null;
      const record = await tx.evidence.findUnique({
        where: { id: evidenceId },
        select: { storagePath: true, uploadStatus: true, submission: { select: { task: { select: { workspaceId: true } } } } },
      });
      if (!record || !canReadEvidence({ workspaceId: record.submission.task.workspaceId, uploadStatus: record.uploadStatus }, membership.workspaceId)) return null;
      return record;
    });
    if (!evidence) return NextResponse.json({ error: "EVIDENCE_NOT_FOUND" }, { status: 404 });
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.storage.from(bucket).createSignedUrl(evidence.storagePath, 60, { download: true });
    if (error || !data?.signedUrl) return NextResponse.json({ error: "SIGNED_URL_UNAVAILABLE" }, { status: 503 });
    return NextResponse.redirect(data.signedUrl, { headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
  } catch {
    return NextResponse.json({ error: "EVIDENCE_UNAVAILABLE" }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
}
