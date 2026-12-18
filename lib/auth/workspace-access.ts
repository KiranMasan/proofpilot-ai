import "server-only";

import type { User } from "@supabase/supabase-js";
import type { Prisma } from "@/app/generated/prisma/client";
import { ensurePrimaryWorkspace } from "@/lib/db/workspace";

export async function getWorkspaceForUser(transaction: Prisma.TransactionClient, user: User) {
  try {
    const workspace = await ensurePrimaryWorkspace(transaction, user);
    return transaction.workspaceMember.findFirst({
      where: { workspaceId: workspace.id, userId: user.id, disabledAt: null },
      select: { workspaceId: true, role: true },
    });
  } catch (error) {
    if (error instanceof Error && error.message === "WORKSPACE_ACCESS_DISABLED") {
      return null;
    }
    throw error;
  }
}
