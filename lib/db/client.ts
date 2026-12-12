import "server-only";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/app/generated/prisma/client";
import { getDatabaseConnectionString } from "./config";

const globalForPrisma = globalThis as typeof globalThis & { proofPilotPrisma?: PrismaClient };

export function getPrismaClient() {
  if (globalForPrisma.proofPilotPrisma) return globalForPrisma.proofPilotPrisma;
  const connectionString = getDatabaseConnectionString();
  if (!connectionString) throw new Error("DATABASE_NOT_CONFIGURED");

  const client = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });
  if (process.env.NODE_ENV !== "production") globalForPrisma.proofPilotPrisma = client;
  return client;
}
