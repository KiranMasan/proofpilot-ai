import "server-only";

import { z } from "zod";
import type { Prisma } from "@/app/generated/prisma/client";
import { getPrismaClient } from "./client";

/**
 * The runtime role is a non-owner, NO BYPASSRLS role. Set the verified Supabase
 * user ID transaction-locally so PostgreSQL RLS policies can scope every query.
 * Never run application Prisma queries outside this wrapper.
 */
export async function withAuthenticatedDatabase<T>(
  userId: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const verifiedUserId = z.string().uuid().parse(userId);
  return getPrismaClient().$transaction(async (transaction) => {
    await transaction.$queryRaw`SELECT set_config('app.user_id', ${verifiedUserId}, true)`;
    return operation(transaction);
  }, { maxWait: 5_000, timeout: 15_000 });
}
