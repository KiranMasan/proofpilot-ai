import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/current-user";
import { getWorkspaceForUser } from "@/lib/auth/workspace-access";
import { getPrismaClient } from "@/lib/db/client";
import { hasTrustedOrigin } from "@/lib/http/request";
import { extractEvidenceText, getVerifiedEvidenceType } from "@/lib/evidence/files";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { uuidParamSchema } from "@/lib/http/params";

export const maxDuration = 30;
const MAX_SUBMISSION_EVIDENCE_COUNT = 10;
const MAX_SUBMISSION_BYTES = 8 * 1024 * 1024;

type Context = { params: Promise<{ taskId: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!hasTrustedOrigin(request)) return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const maxBytes = Number(process.env.MAX_UPLOAD_BYTES ?? 4 * 1024 * 1024);
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 4 * 1024 * 1024 || declaredLength > maxBytes + 64 * 1024) {
    return NextResponse.json({ error: "UPLOAD_TOO_LARGE" }, { status: 413 });
  }

  const { taskId } = await params;
  if (!uuidParamSchema.safeParse(taskId).success) return NextResponse.json({ error: "TASK_NOT_FOUND" }, { status: 404 });
  let form: FormData;
  try { form = await request.formData(); }
  catch { return NextResponse.json({ error: "INVALID_MULTIPART" }, { status: 400 }); }
  const candidate = form.get("file");
  if (!(candidate instanceof File) || candidate.size < 1 || candidate.size > maxBytes) {
    return NextResponse.json({ error: "INVALID_FILE_SIZE" }, { status: 400 });
  }
  if (form.getAll("file").length !== 1) return NextResponse.json({ error: "ONE_FILE_PER_UPLOAD" }, { status: 400 });

  const bytes = new Uint8Array(await candidate.arrayBuffer());
  const type = getVerifiedEvidenceType(bytes, candidate.type);
  if (!type) return NextResponse.json({ error: "UNSUPPORTED_OR_MISMATCHED_FILE" }, { status: 415 });
  const bucket = process.env.SUPABASE_STORAGE_BUCKET;
  if (!bucket) return NextResponse.json({ error: "STORAGE_NOT_CONFIGURED" }, { status: 503 });

  try {
    const membership = await getWorkspaceForUser(user);
    if (!membership) return NextResponse.json({ error: "WORKSPACE_REQUIRED" }, { status: 403 });
    const prisma = getPrismaClient();
    const task = await prisma.task.findFirst({
      where: { id: taskId, workspaceId: membership.workspaceId, archivedAt: null },
      select: { id: true, status: true, currentRevision: true },
    });
    if (!task || !["DRAFT", "IN_PROGRESS", "NEEDS_CHANGES"].includes(task.status)) return NextResponse.json({ error: "TASK_NOT_AVAILABLE" }, { status: 404 });
    const pendingSubmission = await prisma.submission.findFirst({
      where: { taskId: task.id, criteriaRevision: task.currentRevision, verificationRuns: { none: {} } },
      orderBy: { version: "desc" }, include: { evidence: { select: { fileSize: true } } },
    });
    if (pendingSubmission && (pendingSubmission.evidence.length >= MAX_SUBMISSION_EVIDENCE_COUNT || pendingSubmission.evidence.reduce((sum, item) => sum + item.fileSize, 0) + bytes.byteLength > MAX_SUBMISSION_BYTES)) {
      return NextResponse.json({ error: "SUBMISSION_EVIDENCE_LIMIT" }, { status: 413 });
    }

    const path = `${membership.workspaceId}/${task.id}/${user.id}/${randomUUID()}`;
    const supabase = await createSupabaseServerClient();
    const { error: storageError } = await supabase.storage.from(bucket).upload(path, bytes, { contentType: type, upsert: false });
    if (storageError) return NextResponse.json({ error: "STORAGE_UPLOAD_FAILED" }, { status: 502 });

    try {
      const extractedText = await extractEvidenceText(bytes, type);
      const record = await prisma.$transaction(async (tx) => {
        const latest = await tx.submission.findFirst({
          where: { taskId: task.id, criteriaRevision: task.currentRevision, verificationRuns: { none: {} } },
          orderBy: { version: "desc" }, include: { evidence: { select: { fileSize: true } } },
        });
        if (latest && (latest.evidence.length >= MAX_SUBMISSION_EVIDENCE_COUNT || latest.evidence.reduce((sum, item) => sum + item.fileSize, 0) + bytes.byteLength > MAX_SUBMISSION_BYTES)) throw new Error("SUBMISSION_EVIDENCE_LIMIT");
        const submission = latest ?? await tx.submission.create({ data: {
          taskId: task.id,
          version: ((await tx.submission.findFirst({ where: { taskId: task.id }, orderBy: { version: "desc" }, select: { version: true } }))?.version ?? 0) + 1,
          criteriaRevision: task.currentRevision,
          submittedByUserId: user.id,
        } });
        const evidence = await tx.evidence.create({ data: {
          submissionId: submission.id, uploadedByUserId: user.id, storagePath: path,
          fileName: candidate.name.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 255) || "evidence",
          mimeType: type, fileSize: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex"),
          uploadStatus: "STORED", extractionStatus: extractedText === null ? "UNAVAILABLE" : "COMPLETED", extractedText,
        } });
        await tx.auditEvent.create({ data: {
          workspaceId: membership.workspaceId, taskId: task.id, actorUserId: user.id,
          actorLabel: user.email ?? "Authenticated user", eventType: "EVIDENCE_UPLOADED",
          metadata: { evidenceId: evidence.id, submissionVersion: submission.version, mimeType: type, fileSize: bytes.byteLength },
        } });
        return { submission, evidence };
      });
      return NextResponse.json({ submissionId: record.submission.id, evidence: {
        id: record.evidence.id, fileName: record.evidence.fileName, mimeType: record.evidence.mimeType,
        fileSize: record.evidence.fileSize, extractionStatus: record.evidence.extractionStatus,
      } }, { status: 201 });
    } catch (error) {
      await supabase.storage.from(bucket).remove([path]);
      throw error;
    }
  } catch (error) {
    if (error instanceof Error && error.message === "SUBMISSION_EVIDENCE_LIMIT") return NextResponse.json({ error: "SUBMISSION_EVIDENCE_LIMIT" }, { status: 413 });
    return NextResponse.json({ error: "EVIDENCE_UPLOAD_FAILED" }, { status: 503 });
  }
}
