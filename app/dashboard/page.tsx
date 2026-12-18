import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getAuthenticatedUser } from "@/lib/auth/current-user";
import { getWorkspaceForUser } from "@/lib/auth/workspace-access";
import { withAuthenticatedDatabase } from "@/lib/db/scoped";
import { isDatabaseConfigured } from "@/lib/db/config";
import { isSupabaseAuthConfigured } from "@/lib/supabase/config";
import Dashboard from "./workspace-dashboard";

export default function DashboardPage() {
  return <Suspense fallback={<SetupRequired />}><AuthenticatedDashboard /></Suspense>;
}

async function AuthenticatedDashboard() {
  if (!isSupabaseAuthConfigured()) return <SetupRequired />;
  const user = await getAuthenticatedUser();
  if (!user) redirect("/auth/login");
  if (!isDatabaseConfigured()) return <SetupRequired />;
  let workspaceReady = false;
  try { workspaceReady = Boolean(await withAuthenticatedDatabase(user.id, (tx) => getWorkspaceForUser(tx, user))); }
  catch { workspaceReady = false; }
  if (!workspaceReady) return <SetupRequired />;
  return <Dashboard email={user.email ?? ""} />;
}

function SetupRequired() {
  return <main className="auth-shell"><section className="auth-card"><h1>Workspace setup is incomplete</h1><p className="auth-description">Authentication succeeded, but the PostgreSQL connection is not ready. Configure DATABASE_URL and apply the reviewed Prisma migrations before using the persistent workspace.</p></section></main>;
}
