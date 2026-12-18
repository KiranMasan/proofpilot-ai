
import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth/current-user";
import { getWorkspaceForUser } from "@/lib/auth/workspace-access";
import { withAuthenticatedDatabase } from "@/lib/db/scoped";
import { hasTrustedOrigin, readBoundedJson } from "@/lib/http/request";
import { idempotencyKeySchema } from "@/lib/http/idempotency";
import { uuidParamSchema } from "@/lib/http/params";
import {
  createReviewRequestHash,
  isPrismaUniqueConstraintError,
} from "@/lib/review/idempotency";

const reviewSchema = z.object({
  decision: z.enum(["APPROVED", "CHANGES_REQUESTED", "REJECTED"]),
  comments: z.string().trim().max(3000).default(""),
  overrideReason: z.string().trim().max(1000).optional(),
});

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

  const { taskId } = await params;

  if (!uuidParamSchema.safeParse(taskId).success) {
    return NextResponse.json(
      { error: "TASK_NOT_FOUND" },
      { status: 404 },
    );
  }

  const keyResult = idempotencyKeySchema.safeParse(
    request.headers.get("Idempotency-Key"),
  );

  if (!keyResult.success) {
    return NextResponse.json(
      { error: "IDEMPOTENCY_KEY_REQUIRED" },
      { status: 400 },
    );
  }

  let input: z.infer<typeof reviewSchema>;

  try {
    input = reviewSchema.parse(await readBoundedJson(request));
  } catch {
    return NextResponse.json(
      { error: "INVALID_REVIEW" },
      { status: 400 },
    );
  }

  if (input.decision !== "APPROVED" && input.comments.length < 3) {
    return NextResponse.json(
      { error: "REVIEW_COMMENT_REQUIRED" },
      { status: 400 },
    );
  }

  const idempotencyKey = keyResult.data;
  const requestHash = createReviewRequestHash(taskId, user.id, input);

  try {
    const outcome = await withAuthenticatedDatabase(
      user.id,
      async (tx) => {
        const membership = await getWorkspaceForUser(tx, user);

        if (!membership) {
          return { kind: "WORKSPACE_REQUIRED" as const };
        }

        // Lock the task before processing a new review or replay.
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "Task"
          WHERE "id" = ${taskId}::uuid
            AND "workspaceId" = ${membership.workspaceId}::uuid
          FOR UPDATE
        `;

        if (!locked.length) {
          return { kind: "REVIEW_NOT_AVAILABLE" as const };
        }

        // Replay detection must happen before checking task status.
        const previous = await tx.review.findFirst({
          where: {
            reviewerUserId: user.id,
            idempotencyKey,
          },
        });

        if (previous) {
          if (
            previous.taskId !== taskId ||
            previous.requestHash !== requestHash
          ) {
            return { kind: "IDEMPOTENCY_KEY_REUSED" as const };
          }

          return {
            kind: "REPLAYED" as const,
            review: previous,
          };
        }

        const task = await tx.task.findFirst({
          where: {
            id: taskId,
            workspaceId: membership.workspaceId,
            archivedAt: null,
            status: "UNDER_VERIFICATION",
          },
        });

        if (!task) {
          return { kind: "REVIEW_NOT_AVAILABLE" as const };
        }

        const submission = await tx.submission.findFirst({
          where: { taskId },
          orderBy: { version: "desc" },
        });

        if (!submission) {
          return { kind: "REVIEW_NOT_AVAILABLE" as const };
        }

        if (submission.criteriaRevision !== task.currentRevision) {
          return { kind: "SUBMISSION_REVISION_MISMATCH" as const };
        }

        const run = await tx.verificationRun.findFirst({
          where: { submissionId: submission.id },
          orderBy: [
            { attempt: "desc" },
            { startedAt: "desc" },
            { id: "desc" },
          ],
          include: {
            results: {
              include: {
                evidenceReferences: true,
              },
            },
          },
        });

        if (!run || !["COMPLETED", "FAILED"].includes(run.status)) {
          return { kind: "REVIEW_NOT_AVAILABLE" as const };
        }

        const requiredCriteria = await tx.acceptanceCriterion.findMany({
          where: {
            taskId,
            revision: submission.criteriaRevision,
            required: true,
          },
          select: { id: true },
        });

        const hasUnresolvedRequired = requiredCriteria.some((criterion) => {
          const result = run.results.find(
            (item) => item.criterionId === criterion.id,
          );

          return (
            !result ||
            !["SUPPORTED", "PARTIALLY_SUPPORTED"].includes(result.status) ||
            result.evidenceReferences.length === 0
          );
        });

        if (
          input.decision === "APPROVED" &&
          hasUnresolvedRequired &&
          (!input.overrideReason || input.overrideReason.length < 10)
        ) {
          return { kind: "OVERRIDE_REASON_REQUIRED" as const };
        }

        const created = await tx.review.create({
          data: {
            taskId,
            submissionId: submission.id,
            verificationRunId: run.id,
            reviewerUserId: user.id,
            decision: input.decision,
            comments: input.comments,
            overrideReason: input.overrideReason,
            idempotencyKey,
            requestHash,
          },
        });

        const taskStatus =
          input.decision === "APPROVED"
            ? "VERIFIED"
            : input.decision === "CHANGES_REQUESTED"
              ? "NEEDS_CHANGES"
              : "REJECTED";

        await tx.task.update({
          where: { id: taskId },
          data: { status: taskStatus },
        });

        await tx.auditEvent.create({
          data: {
            workspaceId: membership.workspaceId,
            taskId,
            actorUserId: user.id,
            actorLabel: user.email ?? "Authenticated reviewer",
            eventType: `HUMAN_REVIEW_${input.decision}`,
            metadata: {
              reviewId: created.id,
              submissionId: submission.id,
              verificationRunId: run.id,
              overrideUsed: Boolean(input.overrideReason),
            },
          },
        });

        return {
          kind: "CREATED" as const,
          review: created,
        };
      },
    );

    if (!outcome || outcome.kind === "REVIEW_NOT_AVAILABLE") {
      return NextResponse.json(
        { error: "REVIEW_NOT_AVAILABLE" },
        { status: 409 },
      );
    }

    if (outcome.kind === "WORKSPACE_REQUIRED") {
      return NextResponse.json(
        { error: "WORKSPACE_REQUIRED" },
        { status: 403 },
      );
    }

    if (outcome.kind === "OVERRIDE_REASON_REQUIRED") {
      return NextResponse.json(
        { error: "OVERRIDE_REASON_REQUIRED" },
        { status: 400 },
      );
    }

    if (outcome.kind === "SUBMISSION_REVISION_MISMATCH") {
      return NextResponse.json(
        { error: "SUBMISSION_REVISION_MISMATCH" },
        { status: 409 },
      );
    }

    if (outcome.kind === "IDEMPOTENCY_KEY_REUSED") {
      return NextResponse.json(
        { error: "IDEMPOTENCY_KEY_REUSED" },
        { status: 409 },
      );
    }

    if (outcome.kind === "REPLAYED") {
      return NextResponse.json(
        {
          review: outcome.review,
          replayed: true,
        },
        { status: 200 },
      );
    }

    return NextResponse.json(
      {
        review: outcome.review,
        replayed: false,
      },
      { status: 201 },
    );
  } catch (error) {
    if (isPrismaUniqueConstraintError(error)) {
      try {
        // Recover a concurrent request that already committed this key.
        const existing = await withAuthenticatedDatabase(
          user.id,
          async (tx) => {
            const membership = await getWorkspaceForUser(tx, user);

            if (!membership) {
              return null;
            }

            const task = await tx.task.findFirst({
              where: {
                id: taskId,
                workspaceId: membership.workspaceId,
              },
              select: { id: true },
            });

            if (!task) {
              return null;
            }

            return tx.review.findFirst({
              where: {
                reviewerUserId: user.id,
                idempotencyKey,
              },
            });
          },
        );

        if (existing) {
          if (
            existing.taskId === taskId &&
            existing.requestHash === requestHash
          ) {
            return NextResponse.json(
              {
                review: existing,
                replayed: true,
              },
              { status: 200 },
            );
          }

          return NextResponse.json(
            { error: "IDEMPOTENCY_KEY_REUSED" },
            { status: 409 },
          );
        }

        return NextResponse.json(
          { error: "REVIEW_ALREADY_EXISTS" },
          { status: 409 },
        );
      } catch {
        return NextResponse.json(
          { error: "REVIEW_FAILED" },
          { status: 503 },
        );
      }
    }

    return NextResponse.json(
      { error: "REVIEW_FAILED" },
      { status: 503 },
    );
  }
}
