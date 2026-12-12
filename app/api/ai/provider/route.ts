import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/current-user";
import { selectProvider } from "@/src/lib/ai/config";

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const selection = selectProvider(process.env);
  return NextResponse.json({ provider: selection.id, model: selection.model, mode: selection.mode, hosted: selection.hosted, configured: selection.ready }, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
