import "server-only";

import { randomUUID } from "node:crypto";
import type { Prisma } from "@/app/generated/prisma/client";

import { withAuthenticatedDatabase } from "@/lib/db/scoped";
import {
  MAX_EVIDENCE_BYTES,
  extractEvidenceText,
  validateEvidenceStructure,
  verifyEvidenceIntegrity,
} from "./files";

export const MAX_RECONCILIATION_ATTEMPTS = 5;
const MAX_RECONCILIATION_BATCH_SIZE = 1;
const RECONCILIATION_LEASE_SECONDS = 300;

export type EvidenceDownloadResult =
  | { kind: "found"; bytes: Uint8Array }
  | { kind: "missing" }
  | { kind: "too-large" }
  | { kind: "unavailable" };

export type ReconciliationResult = {
  reconciled: number;
  failed: number;
  recovered: number;
  transientErrors: number;
};

type ClaimedEvidence = {
  id: string;
  submissionId: string;
  storagePath: string;
  mimeType: string;
  fileSize: number;
  sha256: string | null;
  reconciliationAttempts: number;
  reconciliationLeaseToken: string;
  expiredUploadLease: boolean;
};

async function writeReconciliationAudit(
  tx: Prisma.TransactionClient,
  userId: string,
  evidenceId: string,
  submissionId: string,
  eventType:
    | "EVIDENCE_RECONCILED"
    | "EVIDENCE_RECONCILIATION_FAILED"
    | "EVIDENCE_RECONCILIATION_RECOVERED"
    | "EVIDENCE_UPLOAD_RECOVERED",
  errorCategory?: string,
  errorCode?: string,
): Promise<void> {
  const submission = await tx.submission.findFirst({
    where: { id: submissionId },
    select: {
      taskId: true,
      task: { select: { workspaceId: true } },
    },
  });

  if (!submission) throw new Error("RECONCILIATION_AUDIT_CONTEXT_MISSING");

  await tx.auditEvent.create({
    data: {
      workspaceId: submission.task.workspaceId,
      taskId: submission.taskId,
      actorUserId: userId,
      actorLabel: "Evidence reconciliation",
      eventType,
      metadata: {
        evidenceId,
        ...(errorCategory ? { errorCategory } : {}),
        ...(errorCode ? { errorCode } : {}),
      },
    },
  });
}

async function recordFailure(
  userId: string,
  item: ClaimedEvidence,
  errorCode: string,
  permanent: boolean,
): Promise<"failed" | "retry" | "stale"> {
  const exhausted = permanent || item.reconciliationAttempts >= MAX_RECONCILIATION_ATTEMPTS;
  const backoffSeconds = Math.min(
    3600,
    60 * 2 ** Math.min(item.reconciliationAttempts, 6),
  );

  const updated = await withAuthenticatedDatabase(userId, async (tx) => {
    const rows = await tx.$queryRaw<Array<{
      uploadStatus: "PENDING" | "FAILED";
      submissionId: string;
    }>>`
      UPDATE public."Evidence"
      SET "uploadStatus" = ${exhausted ? "FAILED" : "PENDING"}::public."UploadStatus",
          "uploadLeaseToken" = NULL,
          "uploadLeaseExpiresAt" = NULL,
          "reconciliationLeaseToken" = NULL,
          "reconciliationLeaseExpiresAt" = NULL,
          "nextReconciliationAt" = CASE
            WHEN ${exhausted}
              THEN timezone('UTC', clock_timestamp())
            ELSE timezone('UTC', clock_timestamp()) + (${backoffSeconds} * INTERVAL '1 second')
          END,
          "lastReconciliationError" = ${exhausted ? (permanent ? errorCode : `RETRY_EXHAUSTED:${errorCode}`) : errorCode}
      WHERE "id" = ${item.id}::uuid
        AND "uploadedByUserId" = ${userId}::uuid
        AND "uploadStatus" = 'PENDING'
        AND "reconciliationLeaseToken" = ${item.reconciliationLeaseToken}::uuid
        AND "reconciliationLeaseExpiresAt" > timezone('UTC', clock_timestamp())
      RETURNING "uploadStatus", "submissionId"
    `;

    if (rows[0]?.uploadStatus === "FAILED") {
      await writeReconciliationAudit(
        tx,
        userId,
        item.id,
        rows[0].submissionId,
        "EVIDENCE_RECONCILIATION_FAILED",
        permanent ? errorCode : "RETRY_EXHAUSTED",
        permanent ? undefined : errorCode,
      );
    }

    return rows;
  });

  if (!updated.length) return "stale";
  return updated[0].uploadStatus === "FAILED" ? "failed" : "retry";
}

export async function reconcilePendingEvidence(
  userId: string,
  downloadObject: (storagePath: string) => Promise<EvidenceDownloadResult>,
  limit = 1,
): Promise<ReconciliationResult> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_RECONCILIATION_BATCH_SIZE) {
    throw new Error("INVALID_RECONCILIATION_LIMIT");
  }

  const batch = await withAuthenticatedDatabase(userId, async (tx) => {
    const exhaustedRows = await tx.$queryRaw<Array<{
      id: string;
      submissionId: string;
      lastReconciliationError: string | null;
    }>>`
      WITH exhausted AS (
        SELECT "id", "submissionId"
        FROM public."Evidence"
        WHERE "uploadedByUserId" = ${userId}::uuid
          AND "uploadStatus" = 'PENDING'
          AND "reconciliationAttempts" >= ${MAX_RECONCILIATION_ATTEMPTS}
          AND "nextReconciliationAt" <= timezone('UTC', clock_timestamp())
          AND (
            "reconciliationLeaseExpiresAt" IS NULL
            OR "reconciliationLeaseExpiresAt" <= timezone('UTC', clock_timestamp())
          )
          AND (
            "uploadLeaseExpiresAt" IS NULL
            OR "uploadLeaseExpiresAt" <= timezone('UTC', clock_timestamp())
          )
        ORDER BY "uploadedAt" ASC
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE public."Evidence" AS e
      SET "uploadStatus" = 'FAILED',
          "uploadLeaseToken" = NULL,
          "uploadLeaseExpiresAt" = NULL,
          "reconciliationLeaseToken" = NULL,
          "reconciliationLeaseExpiresAt" = NULL,
          "nextReconciliationAt" = timezone('UTC', clock_timestamp()),
          "lastReconciliationError" = CASE
            WHEN e."reconciliationLeaseToken" IS NOT NULL
              AND e."reconciliationLeaseExpiresAt" <= timezone('UTC', clock_timestamp())
              THEN 'RETRY_EXHAUSTED:WORKER_LEASE_EXPIRED'
            ELSE 'RETRY_EXHAUSTED'
          END
      FROM exhausted AS x
      WHERE e."id" = x."id"
      RETURNING e."id", e."submissionId", e."lastReconciliationError"
    `;

    for (const exhausted of exhaustedRows) {
      await writeReconciliationAudit(
        tx,
        userId,
        exhausted.id,
        exhausted.submissionId,
        "EVIDENCE_RECONCILIATION_FAILED",
        "RETRY_EXHAUSTED",
        exhausted.lastReconciliationError?.split(":").slice(1).join(":") ||
          undefined,
      );
    }

    const recoveredRows = await tx.$queryRaw<Array<{ id: string; submissionId: string }>>`
      WITH abandoned AS (
        SELECT "id", "submissionId"
        FROM public."Evidence"
        WHERE "uploadedByUserId" = ${userId}::uuid
          AND "uploadStatus" = 'PENDING'
          AND "reconciliationAttempts" < ${MAX_RECONCILIATION_ATTEMPTS}
          AND "nextReconciliationAt" <= timezone('UTC', clock_timestamp())
          AND "reconciliationLeaseToken" IS NOT NULL
          AND "reconciliationLeaseExpiresAt" <= timezone('UTC', clock_timestamp())
          AND (
            "uploadLeaseExpiresAt" IS NULL
            OR "uploadLeaseExpiresAt" <= timezone('UTC', clock_timestamp())
          )
        ORDER BY "uploadedAt" ASC
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE public."Evidence" AS e
      SET "uploadLeaseToken" = NULL,
          "uploadLeaseExpiresAt" = NULL,
          "reconciliationLeaseToken" = NULL,
          "reconciliationLeaseExpiresAt" = NULL,
          "nextReconciliationAt" = timezone('UTC', clock_timestamp()),
          "lastReconciliationError" = 'WORKER_LEASE_EXPIRED'
      FROM abandoned AS a
      WHERE e."id" = a."id"
        AND e."reconciliationLeaseToken" IS NOT NULL
        AND e."reconciliationLeaseExpiresAt" <= timezone('UTC', clock_timestamp())
      RETURNING e."id", e."submissionId"
    `;

    for (const recovered of recoveredRows) {
      await writeReconciliationAudit(
        tx,
        userId,
        recovered.id,
        recovered.submissionId,
        "EVIDENCE_RECONCILIATION_RECOVERED",
        "WORKER_LEASE_EXPIRED",
      );
    }

    const candidates = await tx.$queryRaw<Array<Omit<ClaimedEvidence, "reconciliationLeaseToken">>>`
      SELECT "id", "submissionId", "storagePath", "mimeType", "fileSize", "sha256", "reconciliationAttempts",
        (
          "uploadLeaseToken" IS NOT NULL
          AND "uploadLeaseExpiresAt" <= timezone('UTC', clock_timestamp())
        ) AS "expiredUploadLease"
      FROM public."Evidence"
      WHERE "uploadedByUserId" = ${userId}::uuid
        AND "uploadStatus" = 'PENDING'
        AND "reconciliationAttempts" < ${MAX_RECONCILIATION_ATTEMPTS}
        AND "nextReconciliationAt" <= timezone('UTC', clock_timestamp())
        AND (
          "reconciliationLeaseExpiresAt" IS NULL
          OR "reconciliationLeaseExpiresAt" <= timezone('UTC', clock_timestamp())
        )
        AND (
          "uploadLeaseExpiresAt" IS NULL
          OR "uploadLeaseExpiresAt" <= timezone('UTC', clock_timestamp())
        )
      ORDER BY "uploadedAt" ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    `;

    const claimed: ClaimedEvidence[] = [];
    let recoveredUploads = 0;

    for (const candidate of candidates) {
      const token = randomUUID();
      const updated = await tx.$queryRaw<Array<{ reconciliationAttempts: number }>>`
        UPDATE public."Evidence"
        SET "reconciliationLeaseToken" = ${token}::uuid,
            "reconciliationLeaseExpiresAt" = timezone(
              'UTC',
              clock_timestamp() + (${RECONCILIATION_LEASE_SECONDS} * INTERVAL '1 second')
            ),
            "uploadLeaseToken" = NULL,
            "uploadLeaseExpiresAt" = NULL,
            "reconciliationAttempts" = "reconciliationAttempts" + 1
        WHERE "id" = ${candidate.id}::uuid
          AND "uploadedByUserId" = ${userId}::uuid
          AND "uploadStatus" = 'PENDING'
          AND (
            "uploadLeaseExpiresAt" IS NULL
            OR "uploadLeaseExpiresAt" <= timezone('UTC', clock_timestamp())
          )
          AND "reconciliationAttempts" < ${MAX_RECONCILIATION_ATTEMPTS}
        RETURNING "reconciliationAttempts"
      `;

      if (updated.length) {
        if (candidate.expiredUploadLease) {
          await writeReconciliationAudit(
            tx,
            userId,
            candidate.id,
            candidate.submissionId,
            "EVIDENCE_UPLOAD_RECOVERED",
            "UPLOAD_LEASE_EXPIRED",
          );
          recoveredUploads++;
        }

        claimed.push({
          ...candidate,
          reconciliationAttempts: updated[0].reconciliationAttempts,
          reconciliationLeaseToken: token,
        });
      }
    }

    return {
      claimed,
      recovered: recoveredRows.length + recoveredUploads,
      failed: exhaustedRows.length,
    };
  });

  let reconciled = 0;
  let failed = batch.failed;
  const recovered = batch.recovered;
  let transientErrors = 0;

  for (const item of batch.claimed) {
    if (!Number.isSafeInteger(item.fileSize) || item.fileSize < 1 || item.fileSize > MAX_EVIDENCE_BYTES) {
      const outcome = await recordFailure(userId, item, "FILE_SIZE_LIMIT", true);
      if (outcome === "failed") failed++;
      continue;
    }

    let download: EvidenceDownloadResult;
    try {
      download = await downloadObject(item.storagePath);
    } catch {
      download = { kind: "unavailable" };
    }

    if (download.kind === "too-large") {
      const outcome = await recordFailure(userId, item, "FILE_SIZE_LIMIT", true);
      if (outcome === "failed") failed++;
      continue;
    }

    if (download.kind !== "found") {
      const errorCode = download.kind === "missing" ? "OBJECT_MISSING" : "STORAGE_UNAVAILABLE";
      const outcome = await recordFailure(userId, item, errorCode, false);
      if (outcome === "failed") failed++;
      if (outcome === "retry") transientErrors++;
      continue;
    }

    const integrity = verifyEvidenceIntegrity(download.bytes, item);
    if (!integrity.ok) {
      const outcome = await recordFailure(userId, item, integrity.reason, true);
      if (outcome === "failed") failed++;
      continue;
    }

    const structure = await validateEvidenceStructure(
      download.bytes,
      integrity.type,
    );
    if (!structure.ok) {
      const outcome = await recordFailure(
        userId,
        item,
        structure.reason,
        true,
      );
      if (outcome === "failed") failed++;
      continue;
    }

    let extractedText: string | null = null;
    let extractionStatus = "UNAVAILABLE";
    if (integrity.type === "text/plain" || integrity.type === "text/csv" || integrity.type === "application/pdf") {
      try {
        extractedText = await extractEvidenceText(download.bytes, integrity.type);
        if (extractedText?.trim()) {
          extractionStatus = "COMPLETED";
        } else {
          extractedText = null;
          extractionStatus = "UNAVAILABLE";
        }
      } catch {
        extractionStatus = "FAILED";
      }
    }

    const finalized = await withAuthenticatedDatabase(userId, async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string; submissionId: string }>>`
        UPDATE public."Evidence"
        SET "uploadStatus" = 'STORED',
            "extractionStatus" = ${extractionStatus},
            "extractedText" = ${extractedText},
            "reconciliationLeaseToken" = NULL,
            "reconciliationLeaseExpiresAt" = NULL,
            "nextReconciliationAt" = timezone('UTC', clock_timestamp()),
            "lastReconciliationError" = NULL
        WHERE "id" = ${item.id}::uuid
          AND "uploadedByUserId" = ${userId}::uuid
          AND "uploadStatus" = 'PENDING'
          AND "reconciliationLeaseToken" = ${item.reconciliationLeaseToken}::uuid
          AND "reconciliationLeaseExpiresAt" > timezone('UTC', clock_timestamp())
        RETURNING "id", "submissionId"
      `;

      if (rows.length) {
        await writeReconciliationAudit(
          tx,
          userId,
          item.id,
          rows[0].submissionId,
          "EVIDENCE_RECONCILED",
        );
      }

      return rows;
    });

    if (finalized.length) reconciled++;
  }

  return { reconciled, failed, recovered, transientErrors };
}
