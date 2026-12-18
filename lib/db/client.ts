
import "server-only";

import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { PrismaClient } from "@/app/generated/prisma/client";
import { getDatabaseConnectionString } from "./config";

const globalForPrisma = globalThis as typeof globalThis & {
  proofPilotPrisma?: PrismaClient;
};

export function getPrismaClient() {
  if (!globalForPrisma.proofPilotPrisma) {
    const connectionString = getDatabaseConnectionString();

    if (!connectionString) {
      throw new Error("DATABASE_NOT_CONFIGURED");
    }

    const pool = new Pool({
      connectionString,
      max: 1,
      min: 0,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 10000,
    });

    const adapter = new PrismaPg(pool);

    globalForPrisma.proofPilotPrisma = new PrismaClient({
      adapter,
      log:
        process.env.NODE_ENV === "development"
          ? ["warn", "error"]
          : ["error"],
    });
  }

  return globalForPrisma.proofPilotPrisma;
}
