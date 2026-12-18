
import "server-only";

export function getDatabaseConnectionString(): string | null {
  const value = process.env.DATABASE_URL?.trim();

  if (!value) return null;

  if (/johndoe|randompassword|example\.com|placeholder/i.test(value)) {
    return null;
  }

  try {
    const url = new URL(value);

    if (
      url.protocol !== "postgres:" &&
      url.protocol !== "postgresql:"
    ) {
      return null;
    }

    if (!url.hostname || !url.pathname || url.pathname === "/") {
      return null;
    }

    return value;
  } catch {
    return null;
  }
}

export function isDatabaseConfigured(): boolean {
  return getDatabaseConnectionString() !== null;
}
