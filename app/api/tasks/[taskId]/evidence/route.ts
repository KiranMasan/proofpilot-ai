
import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";

import { getAuthenticatedUser } from "@/lib/auth/current-user";
import { getWorkspaceForUser } from "@/lib/auth/workspace-access";
import { withAuthenticatedDatabase } from "@/lib/db/scoped";

import {
  hasTrustedOrigin,
  readBoundedRequest,
} from "@/lib/http/request";

import {
  MAX_EVIDENCE_BYTES,
  extractEvidenceText,
  getVerifiedEvidenceType,
  validateEvidenceStructure,
} from "@/lib/evidence/files";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  acquireGlobalUploadSlot,
  releaseGlobalUploadSlot,
} from "@/lib/evidence/upload-slots";
import { uuidParamSchema } from "@/lib/http/params";

export const maxDuration = 30;

const MAX_SUBMISSION_EVIDENCE_COUNT = 10;
const MAX_SUBMISSION_BYTES = 8 * 1024 * 1024;
const MAX_MULTIPART_OVERHEAD = 64 * 1024;
const MAX_CONFIGURED_UPLOAD_BYTES = MAX_EVIDENCE_BYTES;
const UPLOAD_EVIDENCE_LEASE_SECONDS = 120;

type Context = {
  params: Promise<{ taskId: string }>;
};

export async function POST(request: Request, { params }: Context) {
  if (!hasTrustedOrigin(request)) {
    return NextResponse.json(
      { error: "UNTRUSTED_ORIGIN" },
      { status: 403 },
    );
  }

  const user = await getAuthenticatedUser();

  if (!user) {
    return NextResponse.json(
      { error: "UNAUTHENTICATED" },
      { status: 401 },
    );
  }

  const maxBytes = Number(
    process.env.MAX_UPLOAD_BYTES ?? MAX_CONFIGURED_UPLOAD_BYTES,
  );

  if (
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > MAX_CONFIGURED_UPLOAD_BYTES
  ) {
    return NextResponse.json(
      { error: "UPLOAD_LIMIT_MISCONFIGURED" },
      { status: 500 },
    );
  }

  if (
    request.headers
      .get("content-type")
      ?.split(";")[0]
      ?.trim()
      .toLowerCase() !== "multipart/form-data"
  ) {
    return NextResponse.json(
      { error: "UNSUPPORTED_CONTENT_TYPE" },
      { status: 415 },
    );
  }

  const { taskId } = await params;

  if (!uuidParamSchema.safeParse(taskId).success) {
    return NextResponse.json(
      { error: "TASK_NOT_FOUND" },
      { status: 404 },
    );
  }

  let uploadSlot;

  try {
    uploadSlot = await acquireGlobalUploadSlot(user.id);
  } catch {
    return NextResponse.json(
      { error: "UPLOAD_CAPACITY_UNAVAILABLE" },
      { status: 503 },
    );
  }

  if (!uploadSlot) {
    return NextResponse.json(
      { error: "UPLOAD_SLOT_FULL", retryAfterSeconds: 120 },
      {
        status: 429,
        headers: { "Retry-After": "120" },
      },
    );
  }

  try {

  let boundedRequest: Request;

  try {
    boundedRequest = await readBoundedRequest(
      request,
      maxBytes + MAX_MULTIPART_OVERHEAD,
    );
  } catch (error) {
    if (error instanceof Error && error.message === "BODY_TOO_LARGE") {
      return NextResponse.json(
        { error: "UPLOAD_TOO_LARGE" },
        { status: 413 },
      );
    }

    return NextResponse.json(
      { error: "INVALID_MULTIPART" },
      { status: 400 },
    );
  }

  let form: FormData;

  try {
    form = await boundedRequest.formData();
  } catch {
    return NextResponse.json(
      { error: "INVALID_MULTIPART" },
      { status: 400 },
    );
  }

  const allowedFields = new Set(["file"]);

  for (const key of form.keys()) {
    if (!allowedFields.has(key)) {
      return NextResponse.json(
        { error: "UNEXPECTED_MULTIPART_FIELD" },
        { status: 400 },
      );
    }
  }

  const candidate = form.get("file");

  if (
    !(candidate instanceof File) ||
    candidate.size < 1 ||
    candidate.size > maxBytes
  ) {
    return NextResponse.json(
      { error: "INVALID_FILE_SIZE" },
      { status: 400 },
    );
  }

  if (form.getAll("file").length !== 1) {
    return NextResponse.json(
      { error: "ONE_FILE_PER_UPLOAD" },
      { status: 400 },
    );
  }

  const bytes = new Uint8Array(await candidate.arrayBuffer());

  const type = getVerifiedEvidenceType(bytes, candidate.type);

  if (!type) {
    return NextResponse.json(
      { error: "UNSUPPORTED_OR_MISMATCHED_FILE" },
      { status: 415 },
    );
  }

  const structure = await validateEvidenceStructure(bytes, type);
  if (!structure.ok) {
    return NextResponse.json(
      { error: "INVALID_FILE_STRUCTURE" },
      { status: 415 },
    );
  }

  const bucket = process.env.SUPABASE_STORAGE_BUCKET;

  if (!bucket) {
    return NextResponse.json(
      { error: "STORAGE_NOT_CONFIGURED" },
      { status: 503 },
    );
  }

  const uploadLeaseToken = randomUUID();

    const uploadContext = await withAuthenticatedDatabase(
      user.id,
      async (tx) => {
        const membership = await getWorkspaceForUser(tx, user);

        if (!membership) {
          return null;
        }

        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "Task"
          WHERE "id" = ${taskId}::uuid
            AND "workspaceId" = ${membership.workspaceId}::uuid
            AND "archivedAt" IS NULL
          FOR UPDATE
        `;

        if (!locked.length) {
          return { unavailable: true as const };
        }

        const task = await tx.task.findFirst({
          where: {
            id: taskId,
            workspaceId: membership.workspaceId,
            archivedAt: null,
          },
          select: {
            id: true,
            status: true,
            currentRevision: true,
          },
        });

        if (
          !task ||
          !["DRAFT", "IN_PROGRESS", "NEEDS_CHANGES"].includes(task.status)
        ) {
          return { unavailable: true as const };
        }

        const pendingSubmission = await tx.submission.findFirst({
          where: {
            taskId: task.id,
            criteriaRevision: task.currentRevision,
            verificationRuns: {
              none: {},
            },
          },
          orderBy: {
            version: "desc",
          },
          include: {
            evidence: {
              where: {
                uploadStatus: {
                  in: ["PENDING", "STORED"],
                },
              },
              select: {
                fileSize: true,
              },
            },
          },
        });

        const atLimit = Boolean(
          pendingSubmission &&
            (
              pendingSubmission.evidence.length >=
                MAX_SUBMISSION_EVIDENCE_COUNT ||
              pendingSubmission.evidence.reduce(
                (sum, item) => sum + item.fileSize,
                0,
              ) +
                bytes.byteLength >
                MAX_SUBMISSION_BYTES
            ),
        );

        if (atLimit) {
          return { atLimit: true as const };
        }

        const submission =
          pendingSubmission ??
          (await tx.submission.create({
            data: {
              taskId: task.id,
              version:
                (
                  (await tx.submission.findFirst({
                    where: {
                      taskId: task.id,
                    },
                    orderBy: {
                      version: "desc",
                    },
                    select: {
                      version: true,
                    },
                  }))?.version ?? 0
                ) + 1,
              criteriaRevision: task.currentRevision,
              submittedByUserId: user.id,
            },
          }));

        const storagePath = `${membership.workspaceId}/${task.id}/${user.id}/${uploadLeaseToken}`;

        const evidence = await tx.evidence.create({
          data: {
            submissionId: submission.id,
            uploadedByUserId: user.id,
            storagePath,
            fileName:
              candidate.name
                .replace(/[\\/\u0000-\u001f]/g, "_")
                .slice(0, 255) || "evidence",
            mimeType: type,
            fileSize: bytes.byteLength,
            sha256: createHash("sha256")
              .update(bytes)
              .digest("hex"),
            uploadStatus: "PENDING",
            extractionStatus: "PENDING",
          },
        });

        const uploadLease = await tx.$queryRaw<
          Array<{ uploadLeaseExpiresAt: Date }>
        >`
          UPDATE public."Evidence"
          SET "uploadLeaseToken" = ${uploadLeaseToken}::uuid,
              "uploadLeaseExpiresAt" = timezone(
                'UTC',
                clock_timestamp() +
                  (${UPLOAD_EVIDENCE_LEASE_SECONDS} * INTERVAL '1 second')
              )
          WHERE "id" = ${evidence.id}::uuid
            AND "uploadedByUserId" = ${user.id}::uuid
            AND "uploadStatus" = 'PENDING'
            AND "uploadLeaseToken" IS NULL
          RETURNING "uploadLeaseExpiresAt"
        `;

        if (!uploadLease.length) {
          throw new Error("UPLOAD_LEASE_RESERVATION_FAILED");
        }

        await tx.auditEvent.create({
          data: {
            workspaceId: membership.workspaceId,
            taskId: task.id,
            actorUserId: user.id,
            actorLabel: user.email ?? "Authenticated user",
            eventType: "EVIDENCE_UPLOAD_STARTED",
            metadata: {
              evidenceId: evidence.id,
              submissionVersion: submission.version,
              mimeType: type,
              fileSize: bytes.byteLength,
            },
          },
        });

        return {
          workspaceId: membership.workspaceId,
          task,
          submission,
          evidence,
          storagePath,
        };
      },
    );

    if (!uploadContext) {
      return NextResponse.json(
        { error: "WORKSPACE_REQUIRED" },
        { status: 403 },
      );
    }

    if ("unavailable" in uploadContext) {
      return NextResponse.json(
        { error: "TASK_NOT_AVAILABLE" },
        { status: 404 },
      );
    }

    if ("atLimit" in uploadContext) {
      return NextResponse.json(
        { error: "SUBMISSION_EVIDENCE_LIMIT" },
        { status: 413 },
      );
    }

    const {
      task,
      workspaceId,
      submission,
      evidence,
      storagePath,
    } = uploadContext;

    const supabase = await createSupabaseServerClient();

    let storageError: unknown = null;

    try {
      const result = await supabase.storage
        .from(bucket)
        .upload(storagePath, bytes, {
          contentType: type,
          upsert: false,
        });

      storageError = result.error;
    } catch (error) {
      storageError = error;
    }

    if (storageError) {
      // The Storage outcome may be ambiguous.
      // Keep PENDING until trusted reconciliation checks it.
      return NextResponse.json(
        { error: "STORAGE_UPLOAD_OUTCOME_UNKNOWN" },
        { status: 502 },
      );
    }

    let extractedText: string | null = null;
    let extractionStatus = "UNAVAILABLE";

    try {
      extractedText = await extractEvidenceText(bytes, type);

      if (extractedText?.trim()) {
        extractionStatus = "COMPLETED";
      } else {
        extractedText = null;
        extractionStatus = "UNAVAILABLE";
      }
    } catch {
      extractionStatus = "FAILED";
    }

    const completed = await withAuthenticatedDatabase(
      user.id,
      async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "Task"
          WHERE "id" = ${task.id}::uuid
            AND "workspaceId" = ${workspaceId}::uuid
          FOR UPDATE
        `;

        const currentTask = locked.length
          ? await tx.task.findFirst({
              where: {
                id: task.id,
                workspaceId,
                archivedAt: null,
                status: {
                  in: ["DRAFT", "IN_PROGRESS", "NEEDS_CHANGES"],
                },
                currentRevision: task.currentRevision,
              },
              select: {
                id: true,
              },
            })
          : null;

        if (!currentTask) {
          // Storage accepted the object. Preserve PENDING until
          // a trusted reconciliation process checks its state.
          return false;
        }

        const changed = await tx.$queryRaw<Array<{ id: string }>>`
          UPDATE public."Evidence"
          SET "uploadStatus" = 'STORED',
              "extractionStatus" = ${extractionStatus},
              "extractedText" = ${extractedText},
              "uploadLeaseToken" = NULL,
              "uploadLeaseExpiresAt" = NULL,
              "reconciliationLeaseToken" = NULL,
              "reconciliationLeaseExpiresAt" = NULL,
              "lastReconciliationError" = NULL
          WHERE "id" = ${evidence.id}::uuid
            AND "submissionId" = ${submission.id}::uuid
            AND "uploadedByUserId" = ${user.id}::uuid
            AND "storagePath" = ${storagePath}
            AND "uploadStatus" = 'PENDING'
            AND "uploadLeaseToken" = ${uploadLeaseToken}::uuid
            AND "uploadLeaseExpiresAt" > timezone('UTC', clock_timestamp())
          RETURNING "id"
        `;

        if (!changed.length) {
          throw new Error("EVIDENCE_STATE_CHANGED");
        }

        await tx.auditEvent.create({
          data: {
            workspaceId,
            taskId: task.id,
            actorUserId: user.id,
            actorLabel: user.email ?? "Authenticated user",
            eventType: "EVIDENCE_UPLOADED",
            metadata: {
              evidenceId: evidence.id,
              submissionVersion: submission.version,
              mimeType: type,
              fileSize: bytes.byteLength,
            },
          },
        });

        return true;
      },
    );

    if (!completed) {
      return NextResponse.json(
        { error: "TASK_NOT_AVAILABLE" },
        { status: 409 },
      );
    }

    return NextResponse.json(
      {
        submissionId: submission.id,
        evidence: {
          id: evidence.id,
          fileName: evidence.fileName,
          mimeType: evidence.mimeType,
          fileSize: evidence.fileSize,
          extractionStatus,
        },
      },
      { status: 201 },
    );
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "SUBMISSION_EVIDENCE_LIMIT"
    ) {
      return NextResponse.json(
        { error: "SUBMISSION_EVIDENCE_LIMIT" },
        { status: 413 },
      );
    }

    if (
      error instanceof Error &&
      error.message === "TASK_NOT_AVAILABLE"
    ) {
      return NextResponse.json(
        { error: "TASK_NOT_AVAILABLE" },
        { status: 409 },
      );
    }

    return NextResponse.json(
      { error: "EVIDENCE_UPLOAD_FAILED" },
      { status: 503 },
    );
  } finally {
    try {
      const released = await releaseGlobalUploadSlot(uploadSlot);
      if (!released) {
        console.error("UPLOAD_SLOT_RELEASE_NOT_CONFIRMED", {
          slotId: uploadSlot.slotId,
        });
      }
    } catch {
      console.error("UPLOAD_SLOT_RELEASE_FAILED", {
        slotId: uploadSlot.slotId,
      });
    }
  }
}
