
import "dotenv/config";
import { defineConfig } from "prisma/config";

function getLocalMigrationUrl(): string {
  const value = process.env["PROOFPILOT_LOCAL_MIGRATION_URL"];

  // Keep schema validation and client generation possible without a DB.
  // Database-connecting commands will fail if this remains empty.
  if (!value) return "";

  let parsed: URL;

  try {
    parsed = new URL(value);
  } catch {
    throw new Error("PROOFPILOT_LOCAL_MIGRATION_URL is not a valid URL.");
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const allowedHosts = new Set(["localhost", "127.0.0.1", "::1"]);

if (
  !["postgres:", "postgresql:"].includes(parsed.protocol) ||
  !allowedHosts.has(hostname) ||
  parsed.port !== "5432" ||
  parsed.pathname !== "/proofpilot_test"
) {
  throw new Error(
    "Blocked migration target: only localhost:5432/proofpilot_test is permitted."
  );
}

  return value;
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: getLocalMigrationUrl(),
  },
});
