
import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/current-user";
import { getWorkspaceForUser } from "@/lib/auth/workspace-access";
import { withAuthenticatedDatabase } from "@/lib/db/scoped";
import { hasTrustedOrigin } from "@/lib/http/request";
import { uuidParamSchema } from "@/lib/http/params";

type Context = { params: Promise<{ taskId: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!hasTrustedOrigin(request)) {
    return NextResponse.json(
      { error: "UNTRUSTED_ORIGIN" },
      { status: 403 }
    );
  }

  const user = await getAuthenticatedUser();

  if (!user) {
    return NextResponse.json(
      { error: "UNAUTHENTICATED" },
      { status: 401 }
    );
  }

  const { taskId } = await params;

  if (!uuidParamSchema.safeParse(taskId).success) {
    return NextResponse.json(
      { error: "TASK_NOT_FOUND" },
      { status: 404 }
    );
  }

  try {
    const result = await withAuthenticatedDatabase(user.id, async (tx) => {
      const membership = await getWorkspaceForUser(tx, user);

      if (!membership) return null;

      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Task"
        WHERE "id" = ${taskId}::uuid
          AND "workspaceId" = ${membership.workspaceId}::uuid
          AND "archivedAt" IS NULL
        FOR UPDATE
      `;

      if (!locked.length) return null;

      const task = await tx.task.findFirst({
        where: {
          id: taskId,
          workspaceId: membership.workspaceId,
          archivedAt: null,
        },
      });

      if (
        !task ||
        !["DRAFT", "IN_PROGRESS", "NEEDS_CHANGES"].includes(task.status)
      ) {
        return null;
      }

      const submission = await tx.submission.findFirst({
        where: {
          taskId,
          criteriaRevision: task.currentRevision,
        },
        orderBy: { version: "desc" },
        include: {
          evidence: {
            where: {
              uploadStatus: {
                in: ["PENDING", "STORED"],
              },
            },
            select: {
              id: true,
              uploadStatus: true,
            },
          },
        },
      });

      if (!submission || submission.evidence.length === 0) {
        return { kind: "EVIDENCE_NOT_READY" as const };
      }

      if (
        submission.evidence.some(
          (item) => item.uploadStatus === "PENDING"
        )
      ) {
        return { kind: "UPLOADS_PENDING" as const };
      }

      const storedEvidenceCount = submission.evidence.length;

      await tx.task.update({
        where: { id: taskId },
        data: { status: "SUBMITTED" },
      });

      await tx.auditEvent.create({
        data: {
          workspaceId: membership.workspaceId,
          taskId,
          actorUserId: user.id,
          actorLabel: user.email ?? "Authenticated user",
          eventType: "TASK_SUBMITTED",
          metadata: {
            submissionId: submission.id,
            version: submission.version,
            evidenceCount: storedEvidenceCount,
          },
        },
      });

      return {
        kind: "SUBMITTED" as const,
        id: submission.id,
        version: submission.version,
        evidenceCount: storedEvidenceCount,
      };
    });

    if (!result) {
      return NextResponse.json(
        { error: "TASK_OR_EVIDENCE_NOT_READY" },
        { status: 409 }
      );
    }

    if (result.kind === "UPLOADS_PENDING") {
      return NextResponse.json(
        { error: "EVIDENCE_UPLOADS_PENDING" },
        { status: 409 }
      );
    }

    if (result.kind === "EVIDENCE_NOT_READY") {
      return NextResponse.json(
        { error: "TASK_OR_EVIDENCE_NOT_READY" },
        { status: 409 }
      );
    }

    return NextResponse.json(
  {
    submission: {
      id: result.id,
      version: result.version,
      evidenceCount: result.evidenceCount,
    },
  },
  { status: 200 }
);
  } catch {
    return NextResponse.json(
      { error: "TASK_SUBMIT_FAILED" },
      { status: 503 }
    );
  }
}
