import Link from "next/link";
import AuthForm from "../shared/auth-form";
import AuthMessage from "../shared/auth-message";
import { isSupabaseAuthConfigured } from "@/lib/supabase/config";

export default function RegisterPage() {
  if (!isSupabaseAuthConfigured()) {
    return <AuthMessage title="Supabase Auth is not configured" detail="Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to enable registration." />;
  }

  return <main className="auth-shell"><section className="auth-card"><Link href="/" className="auth-brand">ProofPilot<span>.ai</span></Link><p className="auth-kicker">GET STARTED</p><h1>Create your account</h1><p className="auth-description">Start a private workspace for evidence-backed reviews.</p><AuthForm mode="register" /><p className="auth-switch">Already have an account? <Link href="/auth/login">Sign in</Link></p></section></main>;
}
