import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isSupabaseAuthConfigured } from "@/lib/supabase/config";

function safeNextPath(value: string | null, origin: string) {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/dashboard";
  try {
    const target = new URL(value, origin);
    if (target.origin !== origin) return "/dashboard";
    return `${target.pathname}${target.search}${target.hash}`;
  } catch { return "/dashboard"; }
}

export async function GET(request: NextRequest) {
  if (!isSupabaseAuthConfigured()) return NextResponse.redirect(new URL("/auth/login?error=configuration", request.url));
  const code = request.nextUrl.searchParams.get("code");
  if (!code) return NextResponse.redirect(new URL("/auth/login?error=confirmation", request.url));

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return NextResponse.redirect(new URL("/auth/login?error=confirmation", request.url));

  return NextResponse.redirect(new URL(safeNextPath(request.nextUrl.searchParams.get("next"), request.nextUrl.origin), request.url));
}
