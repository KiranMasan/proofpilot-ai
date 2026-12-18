import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/current-user";
import { getWorkspaceForUser } from "@/lib/auth/workspace-access";
import { withAuthenticatedDatabase } from "@/lib/db/scoped";
import { uuidParamSchema } from "@/lib/http/params";

type Context = { params: Promise<{ taskId: string }> };

export async function GET(_request: Request, { params }: Context) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { taskId } = await params;
  if (!uuidParamSchema.safeParse(taskId).success) return NextResponse.json({ error: "TASK_NOT_FOUND" }, { status: 404 });
  try {
    const data = await withAuthenticatedDatabase(user.id, async (tx) => {
      const membership = await getWorkspaceForUser(tx, user);
      if (!membership) return null;
      const task = await tx.task.findFirst({ where: { id: taskId, workspaceId: membership.workspaceId }, select: { id: true } });
      if (!task) return { events: null };
      const events = await tx.auditEvent.findMany({
      where: { taskId, workspaceId: membership.workspaceId }, orderBy: { createdAt: "desc" }, take: 100,
      select: { id: true, actorLabel: true, eventType: true, metadata: true, createdAt: true },
      });
      return { events };
    });
    if (!data) return NextResponse.json({ error: "WORKSPACE_REQUIRED" }, { status: 403 });
    if (!data.events) return NextResponse.json({ error: "TASK_NOT_FOUND" }, { status: 404 });
    return NextResponse.json({ events: data.events });
  } catch {
    return NextResponse.json({ error: "ACTIVITY_UNAVAILABLE" }, { status: 503 });
  }
}
