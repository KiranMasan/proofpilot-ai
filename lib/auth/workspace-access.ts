import "server-only";

import type { User } from "@supabase/supabase-js";
import { getPrismaClient } from "@/lib/db/client";
import { ensurePrimaryWorkspace } from "@/lib/db/workspace";

export async function getWorkspaceForUser(user: User) {
  const workspace = await ensurePrimaryWorkspace(user);
  const prisma = getPrismaClient();
  const membership = await prisma.workspaceMember.findFirst({
    where: { workspaceId: workspace.id, userId: user.id, disabledAt: null },
    select: { workspaceId: true, role: true },
  });
  return membership;
}
