import Link from "next/link";
import AuthForm from "../shared/auth-form";
import AuthMessage from "../shared/auth-message";
import { isSupabaseAuthConfigured } from "@/lib/supabase/config";

export default function LoginPage() {
  if (!isSupabaseAuthConfigured()) {
    return <AuthMessage title="Supabase Auth is not configured" detail="Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to enable real accounts. For local exploration, explicitly set DEMO_MODE=true." />;
  }

  return <main className="auth-shell"><section className="auth-card"><Link href="/" className="auth-brand">ProofPilot<span>.ai</span></Link><p className="auth-kicker">WELCOME BACK</p><h1>Sign in to your workspace</h1><p className="auth-description">Review work against evidence and acceptance criteria.</p><AuthForm mode="login" /><p className="auth-switch">New to ProofPilot? <Link href="/auth/register">Create an account</Link></p></section></main>;
}
