import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/current-user";
import { getWorkspaceForUser } from "@/lib/auth/workspace-access";
import { withAuthenticatedDatabase } from "@/lib/db/scoped";
import { taskInputSchema } from "@/lib/tasks/contracts";
import { hasTrustedOrigin, readBoundedJson } from "@/lib/http/request";

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  try {
    const tasks = await withAuthenticatedDatabase(user.id, async (tx) => {
      const membership = await getWorkspaceForUser(tx, user);
      if (!membership) return null;
      return tx.task.findMany({
      where: { workspaceId: membership.workspaceId, archivedAt: null },
      include: {
        criteria: { orderBy: { displayOrder: "asc" } },
        submissions: { orderBy: { version: "desc" }, take: 1, include: {
          evidence: { select: { id: true, fileName: true, mimeType: true, fileSize: true } },
          verificationRuns: { orderBy: { startedAt: "desc" }, take: 1, include: { results: true } },
          reviews: { orderBy: { createdAt: "desc" }, take: 1 },
        } },
      },
      orderBy: { updatedAt: "desc" },
      });
    });
    if (!tasks) return NextResponse.json({ error: "WORKSPACE_REQUIRED" }, { status: 403 });
    return NextResponse.json({ tasks: tasks.map((task) => {
      const submission = task.submissions[0];
      const run = submission?.verificationRuns[0];
      return {
        id: task.id, title: task.title, description: task.description, status: task.status,
        priority: task.priority, updatedAt: task.updatedAt,
        criteria: task.criteria.filter((criterion) => criterion.revision === task.currentRevision),
        submission: submission ? { id: submission.id, evidence: submission.evidence, run: run ? {
          id: run.id, provider: run.provider, model: run.model, mode: run.mode,
          status: run.status, summary: run.summary, errorCode: run.errorCode, results: run.results,
        } : null, review: submission.reviews[0] ?? null } : null,
      };
    }) });
  } catch {
    return NextResponse.json({ error: "PERSISTENCE_UNAVAILABLE" }, { status: 503 });
  }
}

export async function POST(request: Request) {
  if (!hasTrustedOrigin(request)) return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  let input;
  try {
    input = taskInputSchema.parse(await readBoundedJson(request));
  } catch {
    return NextResponse.json({ error: "INVALID_TASK" }, { status: 400 });
  }

  try {
    const task = await withAuthenticatedDatabase(user.id, async (tx) => {
      const membership = await getWorkspaceForUser(tx, user);
      if (!membership) return null;
      const created = await tx.task.create({
        data: {
          workspaceId: membership.workspaceId,
          title: input.title,
          description: input.description,
          objective: input.objective,
          priority: input.priority,
          dueDate: input.dueDate ? new Date(input.dueDate) : null,
          createdByUserId: user.id,
          criteria: { create: input.criteria.map((criterion, index) => ({ ...criterion, displayOrder: index + 1, revision: 1 })) },
        },
        include: { criteria: { orderBy: { displayOrder: "asc" } } },
      });
      await tx.auditEvent.create({ data: {
        workspaceId: membership.workspaceId, taskId: created.id, actorUserId: user.id,
        actorLabel: user.email ?? "Authenticated user", eventType: "TASK_CREATED",
        metadata: { title: created.title, criteriaCount: input.criteria.length },
      } });
      return created;
    });
    if (!task) return NextResponse.json({ error: "WORKSPACE_REQUIRED" }, { status: 403 });
    return NextResponse.json({ task }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "TASK_CREATE_FAILED" }, { status: 503 });
  }
}
