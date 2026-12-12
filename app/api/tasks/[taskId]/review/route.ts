import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth/current-user";
import { getWorkspaceForUser } from "@/lib/auth/workspace-access";
import { getPrismaClient } from "@/lib/db/client";
import { hasTrustedOrigin, readBoundedJson } from "@/lib/http/request";
import { uuidParamSchema } from "@/lib/http/params";

const reviewSchema = z.object({
  decision: z.enum(["APPROVED", "CHANGES_REQUESTED", "REJECTED"]),
  comments: z.string().trim().max(3000).default(""),
  overrideReason: z.string().trim().max(1000).optional(),
});
type Context = { params: Promise<{ taskId: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!hasTrustedOrigin(request)) return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { taskId } = await params;
  if (!uuidParamSchema.safeParse(taskId).success) return NextResponse.json({ error: "TASK_NOT_FOUND" }, { status: 404 });
  let input;
  try { input = reviewSchema.parse(await readBoundedJson(request)); }
  catch { return NextResponse.json({ error: "INVALID_REVIEW" }, { status: 400 }); }
  if (input.decision !== "APPROVED" && input.comments.length < 3) return NextResponse.json({ error: "REVIEW_COMMENT_REQUIRED" }, { status: 400 });

  try {
    const membership = await getWorkspaceForUser(user);
    if (!membership) return NextResponse.json({ error: "WORKSPACE_REQUIRED" }, { status: 403 });
    const review = await getPrismaClient().$transaction(async (tx) => {
      const task = await tx.task.findFirst({ where: { id: taskId, workspaceId: membership.workspaceId, archivedAt: null, status: "UNDER_VERIFICATION" } });
      if (!task) return null;
      const submission = await tx.submission.findFirst({ where: { taskId, verificationRuns: { some: { status: { in: ["COMPLETED", "FAILED"] } } } }, orderBy: { version: "desc" }, include: { verificationRuns: { orderBy: { startedAt: "desc" }, take: 1, include: { results: { include: { evidenceReferences: true } } } } } });
      const run = submission?.verificationRuns[0];
      if (!submission || !run) return null;
      const requiredCriteria = await tx.acceptanceCriterion.findMany({ where: { taskId, revision: submission.criteriaRevision, required: true }, select: { id: true } });
      const hasUnresolvedRequired = requiredCriteria.some((criterion) => {
        const result = run.results.find((item) => item.criterionId === criterion.id);
        return !result || !["SUPPORTED", "PARTIALLY_SUPPORTED"].includes(result.status) || result.evidenceReferences.length === 0;
      });
      if (input.decision === "APPROVED" && hasUnresolvedRequired && (!input.overrideReason || input.overrideReason.length < 10)) return "OVERRIDE_REASON_REQUIRED" as const;

      const created = await tx.review.create({ data: {
        taskId, submissionId: submission.id, verificationRunId: run.id, reviewerUserId: user.id,
        decision: input.decision, comments: input.comments, overrideReason: input.overrideReason,
      } });
      const taskStatus = input.decision === "APPROVED" ? "VERIFIED" : input.decision === "CHANGES_REQUESTED" ? "NEEDS_CHANGES" : "REJECTED";
      await tx.task.update({ where: { id: taskId }, data: { status: taskStatus } });
      await tx.auditEvent.create({ data: {
        workspaceId: membership.workspaceId, taskId, actorUserId: user.id,
        actorLabel: user.email ?? "Authenticated reviewer", eventType: `HUMAN_REVIEW_${input.decision}`,
        metadata: { reviewId: created.id, submissionId: submission.id, verificationRunId: run.id, overrideUsed: Boolean(input.overrideReason) },
      } });
      return created;
    });
    if (!review) return NextResponse.json({ error: "REVIEW_NOT_AVAILABLE" }, { status: 409 });
    if (review === "OVERRIDE_REASON_REQUIRED") return NextResponse.json({ error: "OVERRIDE_REASON_REQUIRED" }, { status: 400 });
    return NextResponse.json({ review }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "REVIEW_FAILED" }, { status: 503 });
  }
}
