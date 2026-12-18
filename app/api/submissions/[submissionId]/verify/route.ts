
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/current-user";
import { getWorkspaceForUser } from "@/lib/auth/workspace-access";
import { withAuthenticatedDatabase } from "@/lib/db/scoped";
import { hasTrustedOrigin, readBoundedJson } from "@/lib/http/request";
import { idempotencyKeySchema } from "@/lib/http/idempotency";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  AiProviderError,
  readProviderConfig,
  type VerificationInput,
} from "@/src/lib/ai/verification";
import { constrainAssessment } from "@/lib/verification/constrain-assessment";
import {
  MAX_EVIDENCE_BYTES,
  validateEvidenceStructure,
  verifyEvidenceIntegrity,
} from "@/lib/evidence/files";
import { createVerificationRequestHash } from "@/lib/verification/idempotency";
import { checkVerificationStartLimit } from "@/lib/verification/rate-limit";
import { uuidParamSchema } from "@/lib/http/params";
import { selectProvider } from "@/src/lib/ai/config";
import { createProvider } from "@/src/lib/ai/provider";
import { z } from "zod";

export const maxDuration = 60;

const VERIFICATION_LEASE_SECONDS = 180;

type Context = {
  params: Promise<{ submissionId: string }>;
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

  const idempotencyKeyResult = idempotencyKeySchema.safeParse(
    request.headers.get("Idempotency-Key"),
  );
  if (!idempotencyKeyResult.success) {
    return NextResponse.json(
      { error: "IDEMPOTENCY_KEY_REQUIRED" },
      { status: 400 },
    );
  }

  if (
    request.headers
      .get("content-type")
      ?.split(";")[0]
      ?.trim()
      .toLowerCase() !== "application/json"
  ) {
    return NextResponse.json(
      { error: "UNSUPPORTED_CONTENT_TYPE" },
      { status: 415 },
    );
  }

  let body: unknown = {};

  try {
    body = await readBoundedJson(request);
  } catch {
    return NextResponse.json(
      { error: "INVALID_REQUEST" },
      { status: 400 },
    );
  }

  const requestData = z
    .object({
      hostedDisclosureAccepted: z.boolean().optional(),
    })
    .safeParse(body);

  if (!requestData.success) {
    return NextResponse.json(
      { error: "INVALID_REQUEST" },
      { status: 400 },
    );
  }

  const selection = selectProvider(process.env);

  if (
    !selection.id ||
    !selection.ready ||
    !selection.model ||
    !selection.mode
  ) {
    return NextResponse.json(
      { error: "AI_PROVIDER_NOT_CONFIGURED" },
      { status: 503 },
    );
  }

  if (
    selection.hosted &&
    requestData.data.hostedDisclosureAccepted !== true
  ) {
    return NextResponse.json(
      { error: "HOSTED_AI_CONSENT_REQUIRED" },
      { status: 400 },
    );
  }

  const bucket = process.env.SUPABASE_STORAGE_BUCKET;

  if (!bucket) {
    return NextResponse.json(
      { error: "STORAGE_NOT_CONFIGURED" },
      { status: 503 },
    );
  }

  const { submissionId } = await params;
  const idempotencyKey = idempotencyKeyResult.data;

  if (!uuidParamSchema.safeParse(submissionId).success) {
    return NextResponse.json(
      { error: "SUBMISSION_NOT_FOUND" },
      { status: 404 },
    );
  }

  try {
    // 1. Load and validate the submission and its evidence.

    const loaded = await withAuthenticatedDatabase(
      user.id,
      async (tx) => {
        const membership = await getWorkspaceForUser(tx, user);

        if (!membership) {
          return { error: "WORKSPACE_REQUIRED" as const };
        }

        const submission = await tx.submission.findFirst({
          where: {
            id: submissionId,
            task: {
              workspaceId: membership.workspaceId,
            },
          },
          include: {
            task: true,
            evidence: {
              where: {
                uploadStatus: {
                  in: ["PENDING", "STORED"],
                },
              },
              orderBy: {
                uploadedAt: "asc",
              },
            },
          },
        });

        if (!submission || submission.evidence.length > 10) {
          return { error: "SUBMISSION_NOT_READY" as const };
        }

        const storedEvidence = submission.evidence.filter(
          (item) => item.uploadStatus === "STORED",
        );

        const criteria = await tx.acceptanceCriterion.findMany({
          where: {
            taskId: submission.taskId,
            revision: submission.criteriaRevision,
          },
          orderBy: {
            displayOrder: "asc",
          },
        });

        if (!criteria.length || criteria.length > 30) {
          return { error: "CRITERIA_NOT_READY" as const };
        }

        return {
          workspaceId: membership.workspaceId,
          submission,
          criteria,
          storedEvidence,
        };
      },
    );

    if ("error" in loaded) {
      const status =
        loaded.error === "WORKSPACE_REQUIRED"
          ? 403
          : loaded.error === "SUBMISSION_NOT_READY"
            ? 404
            : 409;

      return NextResponse.json(
        { error: loaded.error },
        { status },
      );
    }

    const {
      workspaceId,
      submission,
      criteria,
      storedEvidence,
    } = loaded;

    const requestHash = createVerificationRequestHash({
      requesterUserId: user.id,
      submissionId,
      criteriaRevision: submission.criteriaRevision,
      evidence: storedEvidence.map((item) => ({
        id: item.id,
        sha256: item.sha256,
      })),
      provider: selection.id,
      model: selection.model,
      mode: selection.mode,
      hostedDisclosureAccepted:
        requestData.data.hostedDisclosureAccepted === true,
    });
    const executionLeaseToken = randomUUID();

    const previousRun = await withAuthenticatedDatabase(
      user.id,
      (tx) =>
        tx.verificationRun.findFirst({
          where: {
            requestedByUserId: user.id,
            submissionId,
            idempotencyKey,
          },
          include: {
            results: {
              include: { evidenceReferences: true },
            },
          },
        }),
    );

    if (previousRun) {
      if (previousRun.requestHash !== requestHash) {
        return NextResponse.json(
          { error: "IDEMPOTENCY_KEY_REUSED" },
          { status: 409 },
        );
      }

      if (
        previousRun.status === "COMPLETED" ||
        previousRun.status === "FAILED"
      ) {
        return NextResponse.json(
          {
            run: previousRun,
            requiresHumanReview: true,
            error: previousRun.errorCode,
            replayed: true,
          },
          { status: 200 },
        );
      }

      const activeLease = await withAuthenticatedDatabase(
        user.id,
        (tx) => tx.$queryRaw<Array<{ active: boolean }>>`
          SELECT
            (
              (
                "status" = 'RUNNING'
                AND (
                  (
                    "executionLeaseToken" IS NOT NULL
                    AND "executionLeaseExpiresAt" > timezone('UTC', clock_timestamp())
                  )
                  OR (
                    "executionLeaseToken" IS NULL
                    AND "executionLeaseExpiresAt" IS NULL
                    AND "startedAt" > timezone(
                      'UTC',
                      clock_timestamp() - (${VERIFICATION_LEASE_SECONDS} * INTERVAL '1 second')
                    )
                  )
                )
              )
              OR (
                "status" = 'QUEUED'
                AND "startedAt" > timezone(
                  'UTC',
                  clock_timestamp() - (${VERIFICATION_LEASE_SECONDS} * INTERVAL '1 second')
                )
              )
            ) AS active
          FROM public."VerificationRun"
          WHERE "id" = ${previousRun.id}::uuid
            AND "requestedByUserId" = ${user.id}::uuid
        `,
      );

      if (activeLease[0]?.active) {
        return NextResponse.json(
          {
            requiresHumanReview: true,
            processing: true,
            error: "VERIFICATION_IN_PROGRESS",
          },
          { status: 202 },
        );
      }
    }

    if (submission.task.archivedAt !== null) {
      return NextResponse.json(
        { error: "SUBMISSION_NOT_READY" },
        { status: 404 },
      );
    }
    if (
      !["SUBMITTED", "UNDER_VERIFICATION"].includes(
        submission.task.status,
      )
    ) {
      return NextResponse.json(
        { error: "TASK_NOT_SUBMITTED" },
        { status: 409 },
      );
    }
    if (submission.criteriaRevision !== submission.task.currentRevision) {
      return NextResponse.json(
        { error: "SUBMISSION_REVISION_MISMATCH" },
        { status: 409 },
      );
    }
    if (submission.evidence.some((item) => item.uploadStatus === "PENDING")) {
      return NextResponse.json(
        { error: "EVIDENCE_UPLOADS_PENDING" },
        { status: 409 },
      );
    }
    if (!storedEvidence.length) {
      return NextResponse.json(
        { error: "SUBMISSION_NOT_READY" },
        { status: 404 },
      );
    }

    // 2. Download and validate stored evidence.

    const supabase = await createSupabaseServerClient();

    let totalBytes = 0;

    const evidenceForModel: VerificationInput["evidence"] = [];

    for (const item of storedEvidence) {
      if (
        !Number.isSafeInteger(item.fileSize) ||
        item.fileSize < 1 ||
        item.fileSize > MAX_EVIDENCE_BYTES ||
        totalBytes + item.fileSize > 8 * 1024 * 1024
      ) {
        throw new Error("EVIDENCE_SIZE_LIMIT");
      }

      if (
        !item.mimeType.startsWith("image/") &&
        (
          item.extractionStatus !== "COMPLETED" ||
          !item.extractedText?.trim()
        )
      ) {
        return NextResponse.json(
          {
            error: "EVIDENCE_NOT_EXTRACTED",
            analysis: "UNSUPPORTED",
          },
          { status: 409 },
        );
      }

      const { data, error } = await supabase.storage
        .from(bucket)
        .download(item.storagePath);

      if (error || !data) {
        throw new Error("EVIDENCE_DOWNLOAD_FAILED");
      }

      if (data.size > MAX_EVIDENCE_BYTES) {
        throw new Error("EVIDENCE_SIZE_LIMIT");
      }

      const bytes = new Uint8Array(
        await data.arrayBuffer(),
      );

      if (bytes.byteLength > MAX_EVIDENCE_BYTES) {
        throw new Error("EVIDENCE_SIZE_LIMIT");
      }

      totalBytes += bytes.byteLength;

      if (totalBytes > 8 * 1024 * 1024) {
        throw new Error("EVIDENCE_SIZE_LIMIT");
      }

      const integrity = verifyEvidenceIntegrity(bytes, item);
      if (!integrity.ok) {
        throw new Error(`EVIDENCE_INTEGRITY_${integrity.reason}`);
      }

      const structure = await validateEvidenceStructure(
        bytes,
        integrity.type,
      );
      if (!structure.ok) {
        throw new Error(`EVIDENCE_INTEGRITY_${structure.reason}`);
      }

      evidenceForModel.push({
        id: item.id,
        type: item.mimeType,
        extractedText: item.extractedText?.slice(0, 20_000) ?? null,
        ...(item.mimeType.startsWith("image/")
          ? { bytes }
          : {}),
      });
    }

    // 3. Create a new verification attempt under a task lock.

    const config = readProviderConfig(process.env);
    const provider = createProvider(config);

    const runOutcome = await withAuthenticatedDatabase(
      user.id,
      async (tx) => {
        const locked = await tx.$queryRaw<
          Array<{ id: string }>
        >`
          SELECT t."id"
          FROM "Task" t
          JOIN "Submission" s ON s."taskId" = t."id"
          WHERE t."id" = ${submission.taskId}::uuid
            AND s."id" = ${submissionId}::uuid
            AND t."workspaceId" = ${workspaceId}::uuid
            AND t."archivedAt" IS NULL
          FOR UPDATE OF t
        `;

        if (!locked.length) {
          return null;
        }

        const currentTask = await tx.task.findUnique({
          where: {
            id: submission.taskId,
          },
          select: {
            status: true,
            currentRevision: true,
            workspaceId: true,
            archivedAt: true,
          },
        });

        if (
          !currentTask ||
          currentTask.archivedAt !== null ||
          currentTask.workspaceId !== workspaceId
        ) {
          return null;
        }

        const previous = await tx.verificationRun.findFirst({
          where: {
            requestedByUserId: user.id,
            submissionId,
            idempotencyKey,
          },
          include: {
            results: {
              include: { evidenceReferences: true },
            },
          },
        });

        if (previous) {
          if (previous.requestHash !== requestHash) {
            return { kind: "IDEMPOTENCY_KEY_REUSED" as const };
          }

          if (
            previous.status === "COMPLETED" ||
            previous.status === "FAILED"
          ) {
            return { kind: "REPLAYED" as const, run: previous };
          }

          const claimed = await tx.$queryRaw<Array<{ id: string }>>`
            UPDATE public."VerificationRun"
            SET "status" = 'RUNNING',
                "executionLeaseToken" = ${executionLeaseToken}::uuid,
                "executionLeaseExpiresAt" = timezone(
                  'UTC',
                  clock_timestamp() + (${VERIFICATION_LEASE_SECONDS} * INTERVAL '1 second')
                )
            WHERE "id" = ${previous.id}::uuid
              AND "requestedByUserId" = ${user.id}::uuid
              AND "submissionId" = ${submissionId}::uuid
              AND (
                (
                  "status" = 'RUNNING'
                  AND (
                    (
                      "executionLeaseToken" IS NOT NULL
                      AND "executionLeaseExpiresAt" <= timezone('UTC', clock_timestamp())
                    )
                    OR (
                      "executionLeaseToken" IS NULL
                      AND "executionLeaseExpiresAt" IS NULL
                      AND "startedAt" <= timezone(
                        'UTC',
                        clock_timestamp() - (${VERIFICATION_LEASE_SECONDS} * INTERVAL '1 second')
                      )
                    )
                  )
                )
                OR (
                  "status" = 'QUEUED'
                  AND "startedAt" <= timezone(
                    'UTC',
                    clock_timestamp() - (${VERIFICATION_LEASE_SECONDS} * INTERVAL '1 second')
                  )
                )
              )
            RETURNING "id"
          `;

          if (claimed.length) {
            await tx.auditEvent.create({
              data: {
                workspaceId,
                taskId: submission.taskId,
                actorUserId: user.id,
                actorLabel: user.email ?? "Authenticated user",
                eventType: "VERIFICATION_RECOVERED",
                metadata: {
                  runId: previous.id,
                  submissionId,
                  attempt: previous.attempt,
                  reason: "VERIFICATION_RUN_EXPIRED",
                },
              },
            });
          }

          return claimed.length
            ? { kind: "CLAIMED" as const, run: previous }
            : { kind: "ACTIVE" as const };
        }

        if (currentTask.currentRevision !== submission.criteriaRevision) {
          return null;
        }

        const currentSubmission =
          await tx.submission.findFirst({
            where: {
              id: submissionId,
              taskId: submission.taskId,
              criteriaRevision: currentTask.currentRevision,
            },
            select: {
              id: true,
            },
          });

        if (!currentSubmission) {
          return null;
        }

        const latest = await tx.verificationRun.findFirst({
          where: {
            submissionId,
          },
          orderBy: {
            attempt: "desc",
          },
          select: {
            id: true,
            attempt: true,
            status: true,
          },
        });

        if (latest?.status === "COMPLETED") {
          return null;
        }

        if (
          latest?.status === "RUNNING" ||
          latest?.status === "QUEUED"
        ) {
          const expired = await tx.$queryRaw<Array<{ id: string }>>`
            UPDATE public."VerificationRun"
            SET "status" = 'FAILED',
                "errorCode" = 'VERIFICATION_RUN_EXPIRED',
                "summary" = 'Verification attempt expired before completion.',
                "completedAt" = timezone('UTC', clock_timestamp()),
                "executionLeaseToken" = NULL,
                "executionLeaseExpiresAt" = NULL
            WHERE "id" = ${latest.id}::uuid
              AND "submissionId" = ${submissionId}::uuid
              AND "attempt" = ${latest.attempt}
              AND "status" IN ('RUNNING', 'QUEUED')
              AND (
                (
                  "status" = 'RUNNING'
                  AND (
                    (
                      "executionLeaseToken" IS NOT NULL
                      AND "executionLeaseExpiresAt" <= timezone('UTC', clock_timestamp())
                    )
                    OR (
                      "executionLeaseToken" IS NULL
                      AND "executionLeaseExpiresAt" IS NULL
                      AND "startedAt" <= timezone(
                        'UTC',
                        clock_timestamp() - (${VERIFICATION_LEASE_SECONDS} * INTERVAL '1 second')
                      )
                    )
                  )
                )
                OR (
                  "status" = 'QUEUED'
                  AND "startedAt" <= timezone(
                    'UTC',
                    clock_timestamp() - (${VERIFICATION_LEASE_SECONDS} * INTERVAL '1 second')
                  )
                )
              )
            RETURNING "id"
          `;

          if (!expired.length) {
            return { kind: "ACTIVE" as const };
          }

          await tx.auditEvent.create({
            data: {
              workspaceId,
              taskId: submission.taskId,
              actorUserId: user.id,
              actorLabel: user.email ?? "Authenticated user",
              eventType: "VERIFICATION_FAILED",
              metadata: {
                runId: latest.id,
                submissionId,
                attempt: latest.attempt,
                reason: "VERIFICATION_RUN_EXPIRED",
              },
            },
          });
        }

        const mayStart =
          currentTask.status === "SUBMITTED"
            ? !latest
            : currentTask.status === "UNDER_VERIFICATION" &&
              (
                !latest ||
                latest.status === "FAILED" ||
                latest.status === "RUNNING" ||
                latest.status === "QUEUED"
              );

        if (!mayStart) {
          return null;
        }

        const rateLimit = await checkVerificationStartLimit(tx, user.id);
        if (!rateLimit.allowed) {
          return {
            kind: "RATE_LIMITED" as const,
            retryAfterSeconds: rateLimit.retryAfterSeconds,
          };
        }

        const nextAttempt = (latest?.attempt ?? 0) + 1;

        const created = await tx.verificationRun.create({
          data: {
            submissionId,
            requestedByUserId: user.id,
            idempotencyKey,
            requestHash,
            executionLeaseToken,
            attempt: nextAttempt,
            provider: provider.id,
            model: provider.model,
            mode: provider.mode,
            status: "RUNNING",
            schemaVersion: "1",
            promptVersion: "proofpilot-verification-1",
          },
        });

        const lease = await tx.$queryRaw<Array<{ id: string }>>`
          UPDATE public."VerificationRun"
          SET "executionLeaseExpiresAt" = timezone(
            'UTC',
            clock_timestamp() + (${VERIFICATION_LEASE_SECONDS} * INTERVAL '1 second')
          )
          WHERE "id" = ${created.id}::uuid
            AND "requestedByUserId" = ${user.id}::uuid
            AND "status" = 'RUNNING'
            AND "executionLeaseToken" = ${executionLeaseToken}::uuid
          RETURNING "id"
        `;

        if (!lease.length) {
          throw new Error("VERIFICATION_LEASE_RESERVATION_FAILED");
        }

        if (currentTask.status !== "UNDER_VERIFICATION") {
          await tx.task.update({
            where: {
              id: submission.taskId,
            },
            data: {
              status: "UNDER_VERIFICATION",
            },
          });
        }

        return { kind: "CREATED" as const, run: created };
      },
    );

    if (!runOutcome) {
      return NextResponse.json(
        {
          error: "VERIFICATION_ALREADY_RUNNING_OR_COMPLETE",
        },
        { status: 409 },
      );
    }
    if (runOutcome.kind === "IDEMPOTENCY_KEY_REUSED") {
      return NextResponse.json(
        { error: "IDEMPOTENCY_KEY_REUSED" },
        { status: 409 },
      );
    }
    if (runOutcome.kind === "ACTIVE") {
      return NextResponse.json(
        {
          requiresHumanReview: true,
          processing: true,
          error: "VERIFICATION_IN_PROGRESS",
        },
        { status: 202 },
      );
    }
    if (runOutcome.kind === "RATE_LIMITED") {
      return NextResponse.json(
        {
          error: "VERIFICATION_RATE_LIMITED",
          retryAfterSeconds: runOutcome.retryAfterSeconds,
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(runOutcome.retryAfterSeconds),
          },
        },
      );
    }
    if (runOutcome.kind === "REPLAYED") {
      return NextResponse.json(
        {
          run: runOutcome.run,
          requiresHumanReview: true,
          error: runOutcome.run.errorCode,
          replayed: true,
        },
        { status: 200 },
      );
    }
    const run = runOutcome.run;

    // 4. Run the AI assessment.

    let resultData: ReturnType<typeof constrainAssessment>;

    let failureCode: string | null = null;

    try {
      const assessment = await provider.assess({
        criteria: criteria.map((criterion) => ({
          id: criterion.id,
          title: criterion.title,
          expectedCondition: criterion.expectedCondition,
          validationInstructions:
            criterion.validationInstructions,
        })),
        evidence: evidenceForModel,
      });

      resultData = constrainAssessment(
        assessment,
        criteria,
        storedEvidence,
      );
    } catch (error) {
      failureCode = errorCode(error);

      resultData = criteria.map((criterion) => ({
        criterionId: criterion.id,
        status: "INCONCLUSIVE" as const,
        explanation:
          "The assessment could not be completed or validated. No conclusion was produced.",
        confidenceEstimate: null,
        missingInformation: [
          "A valid verification response is unavailable.",
        ],
        suggestedAction:
          "Retry the assessment or review the evidence manually.",
        evidence: [],
      }));
    }

    // 5. Complete only if this is still the latest attempt.

    const completed = await withAuthenticatedDatabase(
      user.id,
      async (tx) => {
        const locked = await tx.$queryRaw<
          Array<{ id: string }>
        >`
          SELECT t."id"
          FROM "Task" t
          JOIN "Submission" s ON s."taskId" = t."id"
          WHERE t."id" = ${submission.taskId}::uuid
            AND s."id" = ${submissionId}::uuid
            AND t."workspaceId" = ${workspaceId}::uuid
            AND t."archivedAt" IS NULL
          FOR UPDATE OF t
        `;

        if (!locked.length) {
          throw new Error("VERIFICATION_TASK_UNAVAILABLE");
        }

        const currentTask = await tx.task.findUnique({
          where: {
            id: submission.taskId,
          },
          select: {
            status: true,
            currentRevision: true,
            archivedAt: true,
            workspaceId: true,
          },
        });

        if (
          !currentTask ||
          currentTask.archivedAt !== null ||
          currentTask.workspaceId !== workspaceId ||
          currentTask.status !== "UNDER_VERIFICATION"
        ) {
          throw new Error("VERIFICATION_TASK_STATE_CHANGED");
        }

        if (
          currentTask.currentRevision !==
          submission.criteriaRevision
        ) {
          throw new Error("VERIFICATION_REVISION_CHANGED");
        }

        const currentSubmission =
          await tx.submission.findFirst({
            where: {
              id: submissionId,
              taskId: submission.taskId,
              criteriaRevision: currentTask.currentRevision,
            },
            select: {
              id: true,
            },
          });

        if (!currentSubmission) {
          throw new Error("VERIFICATION_SUBMISSION_CHANGED");
        }

        const latestRun = await tx.verificationRun.findFirst({
          where: {
            submissionId,
          },
          orderBy: {
            attempt: "desc",
          },
          select: {
            id: true,
            attempt: true,
          },
        });

        if (
          !latestRun ||
          latestRun.id !== run.id ||
          latestRun.attempt !== run.attempt
        ) {
          throw new Error("VERIFICATION_RUN_SUPERSEDED");
        }

        const activeRun =
          await tx.verificationRun.findUnique({
            where: {
              id: run.id,
            },
            select: {
              status: true,
              submissionId: true,
              attempt: true,
            },
          });

        if (
          !activeRun ||
          activeRun.status !== "RUNNING" ||
          activeRun.submissionId !== submissionId ||
          activeRun.attempt !== run.attempt
        ) {
          throw new Error("VERIFICATION_RUN_NOT_ACTIVE");
        }

        const summary = failureCode
          ? "Assessment unavailable; all criteria remain inconclusive."
          : `${
              provider.id === "deterministic"
                ? "Deterministic demo"
                : "AI-assisted"
            } assessment completed; human review is required.`;
        const changed = await tx.$queryRaw<Array<{ id: string }>>`
          UPDATE public."VerificationRun"
          SET "status" = ${failureCode ? "FAILED" : "COMPLETED"}::public."RunStatus",
              "summary" = ${summary},
              "errorCode" = ${failureCode},
              "completedAt" = timezone('UTC', clock_timestamp()),
              "executionLeaseToken" = NULL,
              "executionLeaseExpiresAt" = NULL
          WHERE "id" = ${run.id}::uuid
            AND "submissionId" = ${submissionId}::uuid
            AND "attempt" = ${run.attempt}
            AND "status" = 'RUNNING'
            AND "executionLeaseToken" = ${executionLeaseToken}::uuid
            AND "executionLeaseExpiresAt" > timezone('UTC', clock_timestamp())
          RETURNING "id"
        `;

        if (!changed.length) {
          throw new Error("VERIFICATION_RUN_NOT_ACTIVE");
        }

        for (const result of resultData) {
          await tx.criterionResult.create({
            data: {
              verificationRunId: run.id,
              criterionId: result.criterionId,
              status: result.status,
              explanation: result.explanation,
              confidenceEstimate: result.confidenceEstimate,
              missingInformation: result.missingInformation,
              suggestedAction: result.suggestedAction,
              evidenceReferences: {
                create: result.evidence.map((reference) => ({
                  evidenceId: reference.evidenceId,
                  locator: reference.locator,
                  excerpt: reference.excerpt,
                })),
              },
            },
          });
        }

        const updated =
          await tx.verificationRun.findUniqueOrThrow({
            where: {
              id: run.id,
            },
            include: {
              results: {
                include: {
                  evidenceReferences: true,
                },
              },
            },
          });

        await tx.auditEvent.create({
          data: {
            workspaceId,
            taskId: submission.taskId,
            actorUserId: user.id,
            actorLabel: user.email ?? "Authenticated user",
            eventType: failureCode
              ? "VERIFICATION_FAILED"
              : "VERIFICATION_COMPLETED",
            metadata: {
              runId: run.id,
              submissionId,
              attempt: run.attempt,
              provider: provider.id,
              model: provider.model,
              mode: provider.mode,
              hostedDisclosureAccepted: config.hosted
                ? requestData.data.hostedDisclosureAccepted === true
                : null,
              resultCount: resultData.length,
            },
          },
        });

        return updated;
      },
    );

    const statusCode =
      failureCode === "QUOTA_EXHAUSTED"
        ? 429
        : failureCode
          ? 502
          : 200;

    return NextResponse.json(
      {
        run: completed,
        requiresHumanReview: true,
        error: failureCode,
      },
      { status: statusCode },
    );
  } catch (error) {
    if (error instanceof Error && error.message === "EVIDENCE_SIZE_LIMIT") {
      return NextResponse.json(
        { error: "EVIDENCE_SIZE_LIMIT" },
        { status: 413 },
      );
    }
    if (
      error instanceof Error &&
      /^EVIDENCE_INTEGRITY_(MISSING_HASH|MALFORMED_HASH|HASH_MISMATCH|SIZE_MISMATCH|INVALID_MIME|INVALID_STRUCTURE|FILE_TOO_LARGE)$/.test(
        error.message,
      )
    ) {
      return NextResponse.json(
        { error: error.message },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: "VERIFICATION_UNAVAILABLE" },
      { status: 503 },
    );
  }
}

function errorCode(error: unknown) {
  return error instanceof AiProviderError
    ? error.code
    : "INVALID_OUTPUT";
}
