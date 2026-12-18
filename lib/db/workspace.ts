import "server-only";

import type { User as AuthUser } from "@supabase/supabase-js";
import type { Prisma } from "@/app/generated/prisma/client";
import { WorkspaceRole } from "@/app/generated/prisma/client";

export async function ensurePrimaryWorkspace(transaction: Prisma.TransactionClient, authUser: AuthUser) {
  if (!authUser.email) throw new Error("AUTH_EMAIL_REQUIRED");
  const existingUser = await transaction.user.findUnique({
    where: { id: authUser.id },
    select: { id: true },
  });
  const displayName = typeof authUser.user_metadata?.full_name === "string"
    ? authUser.user_metadata.full_name.slice(0, 100)
    : authUser.email.split("@")[0].slice(0, 100);

  await transaction.user.upsert({
    where: { id: authUser.id },
    create: { id: authUser.id, email: authUser.email, displayName },
    update: { email: authUser.email, displayName },
  });

  // Serialize lazy workspace provisioning for concurrent first requests.
  await transaction.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${authUser.id}::uuid FOR UPDATE`;
  const membership = await transaction.workspaceMember.findFirst({
    where: { userId: authUser.id, disabledAt: null },
    include: { workspace: true },
    orderBy: { joinedAt: "asc" },
  });
  if (membership) return membership.workspace;

  const existingMembership = await transaction.workspaceMember.findFirst({
    where: { userId: authUser.id },
    select: { id: true },
  });
  if (existingUser || existingMembership) {
    throw new Error("WORKSPACE_ACCESS_DISABLED");
  }

  return transaction.workspace.create({
    data: {
      name: `${displayName}'s workspace`,
      createdByUserId: authUser.id,
      members: { create: { userId: authUser.id, role: WorkspaceRole.OWNER } },
    },
  });
}
