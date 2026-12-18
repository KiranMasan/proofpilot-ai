import { Suspense } from "react";
import { redirect } from "next/navigation";
import DemoWorkspace from "./demo-workspace";
import { isSupabaseAuthConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";


function isDemoMode() {
  if (process.env.NODE_ENV === "production") return false;
  if (process.env.DEMO_MODE === "true") return true;
  if (process.env.DEMO_MODE === "false") return false;
  return true;
}


export default function HomePage() {
  if (isDemoMode()) return <DemoWorkspace />;

  if (!isSupabaseAuthConfigured()) {
    return <ConfigurationRequired />;
  }

  return <Suspense fallback={<ConfigurationRequired />}><AuthenticatedHome /></Suspense>;
}

async function AuthenticatedHome(): Promise<never> {

  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();
  redirect(data.user ? "/dashboard" : "/auth/login");
}

function ConfigurationRequired() {
  return <main className="min-h-screen grid place-items-center bg-slate-50 p-6"><section className="max-w-lg rounded-xl border bg-white p-7 shadow-sm"><h1 className="text-xl font-semibold">Authentication is not configured</h1><p className="mt-3 text-sm leading-6 text-slate-600">Set the public Supabase URL and anon key to enable authenticated mode. The production app will not silently switch to browser-local demo storage.</p><p className="mt-4 text-xs text-slate-500">For local exploration, set DEMO_MODE=true explicitly.</p></section></main>;
}
