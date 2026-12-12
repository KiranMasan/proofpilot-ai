"use client";

import { z } from "zod";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

const formSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(10).max(128),
});

export default function AuthForm({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    const formData = new FormData(event.currentTarget);
    const parsed = formSchema.safeParse({ email: formData.get("email"), password: formData.get("password") });
    if (!parsed.success) {
      setError("Enter a valid email and a password with at least 10 characters.");
      return;
    }

    setPending(true);
    try {
      const supabase = createSupabaseBrowserClient();
      if (mode === "register") {
        const { data, error: authError } = await supabase.auth.signUp({
          email: parsed.data.email,
          password: parsed.data.password,
          options: { emailRedirectTo: `${window.location.origin}/auth/callback?next=/dashboard` },
        });
        if (authError) throw authError;
        if (!data.session) {
          setMessage("Check your email for the confirmation link, then sign in.");
          return;
        }
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword(parsed.data);
        if (authError) throw authError;
      }
      router.replace("/dashboard");
      router.refresh();
    } catch {
      setError(mode === "login" ? "Sign-in failed. Check your credentials and try again." : "Account creation failed. Check the details and try again.");
    } finally {
      setPending(false);
    }
  }

  return <form className="auth-form" onSubmit={submit} noValidate>
    <label>Email address<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
    <label>Password<input name="password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} required minLength={10} maxLength={128} /></label>
    {error && <p className="auth-error" role="alert">{error}</p>}
    {message && <p className="auth-success" role="status">{message}</p>}
    <button className="auth-submit" type="submit" disabled={pending}>{pending ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}</button>
  </form>;
}
