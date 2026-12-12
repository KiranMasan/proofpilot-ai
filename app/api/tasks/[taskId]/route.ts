import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/current-user";
import { getWorkspaceForUser } from "@/lib/auth/workspace-access";
import { getPrismaClient } from "@/lib/db/client";
import { taskUpdateSchema } from "@/lib/tasks/contracts";
import { hasTrustedOrigin, readBoundedJson } from "@/lib/http/request";
import { uuidParamSchema } from "@/lib/http/params";

type Context = { params: Promise<{ taskId: string }> };

export async function PATCH(request: Request, { params }: Context) {
  if (!hasTrustedOrigin(request)) return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { taskId } = await params;
  if (!uuidParamSchema.safeParse(taskId).success) return NextResponse.json({ error: "TASK_NOT_FOUND" }, { status: 404 });
  let input;
  try { input = taskUpdateSchema.parse(await readBoundedJson(request)); }
  catch { return NextResponse.json({ error: "INVALID_TASK" }, { status: 400 }); }

  try {
    const membership = await getWorkspaceForUser(user);
    if (!membership) return NextResponse.json({ error: "WORKSPACE_REQUIRED" }, { status: 403 });
    const prisma = getPrismaClient();
    const task = await prisma.$transaction(async (tx) => {
      const current = await tx.task.findFirst({ where: { id: taskId, workspaceId: membership.workspaceId, archivedAt: null } });
      if (!current) return null;
      if (!["DRAFT", "IN_PROGRESS", "NEEDS_CHANGES"].includes(current.status)) return "TASK_LOCKED" as const;
      const { criteria, dueDate, ...fields } = input;
      const revision = criteria ? current.currentRevision + 1 : current.currentRevision;
      const updated = await tx.task.update({
        where: { id: current.id },
        data: {
          ...fields,
          ...(dueDate !== undefined ? { dueDate: dueDate ? new Date(dueDate) : null } : {}),
          currentRevision: revision,
          ...(criteria ? { criteria: { create: criteria.map((item, index) => ({ ...item, revision, displayOrder: index + 1 })) } } : {}),
        },
        include: { criteria: { where: { revision }, orderBy: { displayOrder: "asc" } } },
      });
      await tx.auditEvent.create({ data: {
        workspaceId: membership.workspaceId, taskId: current.id, actorUserId: user.id,
        actorLabel: user.email ?? "Authenticated user", eventType: "TASK_UPDATED",
        metadata: { fields: Object.keys(input), revision },
      } });
      return updated;
    });
    if (task === "TASK_LOCKED") return NextResponse.json({ error: "TASK_LOCKED" }, { status: 409 });
    return task ? NextResponse.json({ task }) : NextResponse.json({ error: "TASK_NOT_FOUND" }, { status: 404 });
  } catch {
    return NextResponse.json({ error: "TASK_UPDATE_FAILED" }, { status: 503 });
  }
}

export async function DELETE(request: Request, { params }: Context) {
  if (!hasTrustedOrigin(request)) return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { taskId } = await params;
  if (!uuidParamSchema.safeParse(taskId).success) return NextResponse.json({ error: "TASK_NOT_FOUND" }, { status: 404 });
  try {
    const membership = await getWorkspaceForUser(user);
    if (!membership) return NextResponse.json({ error: "WORKSPACE_REQUIRED" }, { status: 403 });
    const prisma = getPrismaClient();
    const archived = await prisma.$transaction(async (tx) => {
      const result = await tx.task.updateMany({
        where: { id: taskId, workspaceId: membership.workspaceId, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (!result.count) return false;
      await tx.auditEvent.create({ data: {
        workspaceId: membership.workspaceId, taskId, actorUserId: user.id,
        actorLabel: user.email ?? "Authenticated user", eventType: "TASK_ARCHIVED", metadata: {},
      } });
      return true;
    });
    return archived ? new NextResponse(null, { status: 204 }) : NextResponse.json({ error: "TASK_NOT_FOUND" }, { status: 404 });
  } catch {
    return NextResponse.json({ error: "TASK_ARCHIVE_FAILED" }, { status: 503 });
  }
}
