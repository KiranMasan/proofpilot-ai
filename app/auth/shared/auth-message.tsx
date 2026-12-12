import Link from "next/link";

export default function AuthMessage({ title, detail }: { title: string; detail: string }) {
  return <main className="auth-shell"><section className="auth-card"><Link href="/" className="auth-brand">ProofPilot<span>.ai</span></Link><h1>{title}</h1><p className="auth-description">{detail}</p><Link className="auth-secondary-link" href="/">Return to the home page</Link></section></main>;
}
