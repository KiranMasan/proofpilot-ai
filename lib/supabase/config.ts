import { z } from "zod";

const publicConfigSchema = z.object({
  url: z.string().url(),
  anonKey: z.string().min(1),
});

export function getSupabasePublicConfig() {
  return publicConfigSchema.parse({
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  });
}

export function isSupabaseAuthConfigured() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return publicConfigSchema.safeParse({ url, anonKey }).success;
}
