import "server-only";

export function getDatabaseConnectionString() {
  const value = process.env.DATABASE_URL;
  if (!value) return null;
  if (/johndoe|randompassword|example\.com|placeholder/i.test(value)) return null;
  try {
    const url = new URL(value);
    if (!url.protocol.startsWith("postgres")) return null;
    return value;
  } catch {
    return null;
  }
}

export function isDatabaseConfigured() {
  return getDatabaseConnectionString() !== null;
}
