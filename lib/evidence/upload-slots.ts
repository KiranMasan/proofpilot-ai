import "server-only";

import { randomUUID } from "node:crypto";

import { withAuthenticatedDatabase } from "@/lib/db/scoped";

export const UPLOAD_SLOT_LEASE_SECONDS = 120;

export type UploadSlotLease = {
  slotId: number;
  leaseToken: string;
  leaseOwnerUserId: string;
  leaseExpiresAt: Date;
};

export async function acquireGlobalUploadSlot(
  userId: string,
): Promise<UploadSlotLease | null> {
  const leaseToken = randomUUID();

  const rows = await withAuthenticatedDatabase(
    userId,
    async (tx) =>
      tx.$queryRaw<Array<{
        slot_id: number;
        lease_token: string;
        lease_expires_at: Date;
      }>>`
        SELECT *
        FROM proofpilot_acquire_upload_slot(
          ${userId}::uuid,
          ${leaseToken}::uuid,
          ${UPLOAD_SLOT_LEASE_SECONDS}
        )
      `,
  );

  if (!rows.length) return null;

  return {
    slotId: rows[0].slot_id,
    leaseToken: rows[0].lease_token,
    leaseOwnerUserId: userId,
    leaseExpiresAt: rows[0].lease_expires_at,
  };
}

export async function releaseGlobalUploadSlot(
  lease: UploadSlotLease,
): Promise<boolean> {
  const rows = await withAuthenticatedDatabase(
    lease.leaseOwnerUserId,
    async (tx) =>
      tx.$queryRaw<Array<{ released: boolean }>>`
        SELECT proofpilot_release_upload_slot(
          ${lease.slotId},
          ${lease.leaseOwnerUserId}::uuid,
          ${lease.leaseToken}::uuid
        ) AS released
      `,
  );

  return rows[0]?.released === true;
}
