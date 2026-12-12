import "server-only";

import type { User as AuthUser } from "@supabase/supabase-js";
import { WorkspaceRole } from "@/app/generated/prisma/client";
import { getPrismaClient } from "./client";

export async function ensurePrimaryWorkspace(authUser: AuthUser) {
  if (!authUser.email) throw new Error("AUTH_EMAIL_REQUIRED");
  const prisma = getPrismaClient();
  const displayName = typeof authUser.user_metadata?.full_name === "string"
    ? authUser.user_metadata.full_name.slice(0, 100)
    : authUser.email.split("@")[0].slice(0, 100);

  return prisma.$transaction(async (transaction) => {
    await transaction.user.upsert({
      where: { id: authUser.id },
      create: { id: authUser.id, email: authUser.email!, displayName },
      update: { email: authUser.email!, displayName },
    });

    const membership = await transaction.workspaceMember.findFirst({
      where: { userId: authUser.id, disabledAt: null },
      include: { workspace: true },
      orderBy: { joinedAt: "asc" },
    });
    if (membership) return membership.workspace;

    return transaction.workspace.create({
      data: {
        name: `${displayName}'s workspace`,
        createdByUserId: authUser.id,
        members: { create: { userId: authUser.id, role: WorkspaceRole.OWNER } },
      },
    });
  });
}
