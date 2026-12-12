import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/current-user";
import { getWorkspaceForUser } from "@/lib/auth/workspace-access";
import { getPrismaClient } from "@/lib/db/client";
import { hasTrustedOrigin } from "@/lib/http/request";
import { uuidParamSchema } from "@/lib/http/params";

type Context = { params: Promise<{ taskId: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!hasTrustedOrigin(request)) return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { taskId } = await params;
  if (!uuidParamSchema.safeParse(taskId).success) return NextResponse.json({ error: "TASK_NOT_FOUND" }, { status: 404 });
  try {
    const membership = await getWorkspaceForUser(user);
    if (!membership) return NextResponse.json({ error: "WORKSPACE_REQUIRED" }, { status: 403 });
    const result = await getPrismaClient().$transaction(async (tx) => {
      const task = await tx.task.findFirst({ where: { id: taskId, workspaceId: membership.workspaceId, archivedAt: null } });
      if (!task || !["DRAFT", "IN_PROGRESS", "NEEDS_CHANGES"].includes(task.status)) return null;
      const submission = await tx.submission.findFirst({ where: { taskId, criteriaRevision: task.currentRevision }, orderBy: { version: "desc" }, include: { evidence: true } });
      if (!submission?.evidence.length) return null;
      await tx.task.update({ where: { id: taskId }, data: { status: "SUBMITTED" } });
      await tx.auditEvent.create({ data: {
        workspaceId: membership.workspaceId, taskId, actorUserId: user.id,
        actorLabel: user.email ?? "Authenticated user", eventType: "TASK_SUBMITTED",
        metadata: { submissionId: submission.id, version: submission.version, evidenceCount: submission.evidence.length },
      } });
      return { id: submission.id, version: submission.version, evidenceCount: submission.evidence.length };
    });
    return result ? NextResponse.json({ submission: result }) : NextResponse.json({ error: "TASK_OR_EVIDENCE_NOT_READY" }, { status: 409 });
  } catch {
    return NextResponse.json({ error: "TASK_SUBMIT_FAILED" }, { status: 503 });
  }
}
