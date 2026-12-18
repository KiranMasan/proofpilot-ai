import "server-only";

import type { Prisma } from "@/app/generated/prisma/client";

export const VERIFICATION_START_LIMIT = 10;
export const VERIFICATION_START_WINDOW_SECONDS = 60 * 60;

export type VerificationStartLimit = {
  allowed: boolean;
  retryAfterSeconds: number;
};

export async function checkVerificationStartLimit(
  tx: Prisma.TransactionClient,
  requesterUserId: string,
): Promise<VerificationStartLimit> {
  const lockedUser = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM public."User"
    WHERE "id" = ${requesterUserId}::uuid
    FOR UPDATE
  `;

  if (!lockedUser.length) {
    throw new Error("VERIFICATION_REQUESTER_NOT_FOUND");
  }

  const rows = await tx.$queryRaw<
    Array<{ attemptCount: number; retryAfterSeconds: number }>
  >`
    SELECT
      COUNT(*)::INTEGER AS "attemptCount",
      CASE
        WHEN COUNT(*) >= ${VERIFICATION_START_LIMIT}
          THEN GREATEST(
            1,
            CEIL(EXTRACT(EPOCH FROM (
              MIN("startedAt") +
                (${VERIFICATION_START_WINDOW_SECONDS} * INTERVAL '1 second') -
                timezone('UTC', clock_timestamp())
            )))::INTEGER
          )
        ELSE 0
      END AS "retryAfterSeconds"
    FROM public."VerificationRun"
    WHERE "requestedByUserId" = ${requesterUserId}::uuid
      AND "startedAt" > timezone(
        'UTC',
        clock_timestamp() - (${VERIFICATION_START_WINDOW_SECONDS} * INTERVAL '1 second')
      )
  `;

  if (!rows.length) {
    throw new Error("VERIFICATION_RATE_LIMIT_QUERY_FAILED");
  }

  return {
    allowed: rows[0].attemptCount < VERIFICATION_START_LIMIT,
    retryAfterSeconds: rows[0].retryAfterSeconds,
  };
}
