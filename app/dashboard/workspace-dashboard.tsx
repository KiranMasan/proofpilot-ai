"use client";

import { FormEvent, useEffect, useRef, useState } from "react";

type Criterion = { id: string; title: string; expectedCondition: string; required: boolean };
type AiConfig = { provider: string | null; model: string | null; mode: "AI" | "DEMO" | null; hosted: boolean; configured: boolean };
type CriterionDraft = { title: string; expectedCondition: string };
type ActivityEvent = { id: string; actorLabel: string; eventType: string; createdAt: string; metadata: Record<string, unknown> };
type Task = { id: string; title: string; description: string; status: string; priority: string; criteria: Criterion[]; updatedAt: string; submission?: { id: string; evidence: Array<{ id: string; fileName: string }>; run: null | { id: string; provider: string; model: string; mode: string; status: string; summary: string; errorCode: string | null; results: Array<{ id: string; status: string; explanation: string; suggestedAction: string }> }; review: null | { decision: string; comments: string } } | null };

export default function Dashboard({ email }: { email: string }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [aiConfig, setAiConfig] = useState<AiConfig | null>(null);
  const [title, setTitle] = useState("");
  const [criteriaDrafts, setCriteriaDrafts] = useState<CriterionDraft[]>([{ title: "", expectedCondition: "" }]);
  const [description, setDescription] = useState("");
  const [message, setMessage] = useState("Loading workspace…");
  const [pending, setPending] = useState(false);
  const [activeTask, setActiveTask] = useState("");
  const [aiDisclosureAccepted, setAiDisclosureAccepted] = useState(false);
  const [reviewComments, setReviewComments] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [activity, setActivity] = useState<Record<string, ActivityEvent[]>>({});
  const reviewKeys = useRef(new Map<string, string>());
  async function loadTasks() {
    const response = await fetch("/api/tasks", { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load tasks.");
    const body = await response.json() as { tasks: Task[] };
    setTasks(body.tasks);
    try {
      const providerResponse = await fetch("/api/ai/provider", { cache: "no-store" });
      if (providerResponse.ok) setAiConfig(await providerResponse.json() as AiConfig);
    } catch { setAiConfig(null); }
    setMessage(body.tasks.length ? "" : "No tasks yet. Create a task with one clear acceptance criterion.");
  }

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadTasks().catch(() => setMessage("Workspace data is unavailable. Check the database configuration.")); }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setMessage("");
    try {
      const response = await fetch("/api/tasks", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, description, criteria: criteriaDrafts.map((item) => ({ ...item, required: true })) }),
      });
      if (!response.ok) throw new Error("Task creation failed.");
      setTitle(""); setDescription(""); setCriteriaDrafts([{ title: "", expectedCondition: "" }]);
      await loadTasks();
    } catch {
      setMessage("Task creation failed. Please try again when the workspace database is available.");
    } finally { setPending(false); }
  }

  async function uploadEvidence(taskId: string, file: File) {
    setActiveTask(taskId); setMessage("");
    try {
      const form = new FormData(); form.set("file", file);
      const response = await fetch(`/api/tasks/${taskId}/evidence`, { method: "POST", body: form });
      if (!response.ok) throw new Error("Upload failed");
      setMessage("Evidence uploaded to the current submission.");
    } catch { setMessage("Evidence upload failed. Check file size, file type, Storage setup, and database configuration."); }
    finally { setActiveTask(""); }
  }

  async function submitTask(taskId: string) {
    setActiveTask(taskId); setMessage("");
    try {
      const response = await fetch(`/api/tasks/${taskId}/submit`, { method: "POST" });
      if (!response.ok) throw new Error("Submit failed");
      setMessage("Task submitted. Verification still requires the configured verification service.");
      await loadTasks();
    } catch { setMessage("Submit failed. Upload at least one evidence file first."); }
    finally { setActiveTask(""); }
  }

  async function verifyTask(submissionId: string) {
    if (aiConfig?.hosted && !aiDisclosureAccepted) return;
    setActiveTask(submissionId); setMessage("");
    try {
      const response = await fetch(`/api/submissions/${submissionId}/verify`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ hostedDisclosureAccepted: aiDisclosureAccepted }),
      });
      const body = await response.json() as {
        error?: string;
        processing?: boolean;
        run?: { status?: string };
      };
      await loadTasks();
      if (response.status === 202 || body.processing) setMessage("Assessment is already running. Refresh the workspace shortly to review its result.");
      else if (body.run?.status === "FAILED") setMessage("The verification attempt failed. No successful assessment is available; evidence and history are preserved.");
      else if (body.error === "VERIFICATION_RATE_LIMITED") setMessage("Verification is temporarily rate-limited. Wait before starting another assessment.");
      else if (body.error === "EVIDENCE_NOT_EXTRACTED") setMessage("This evidence has no extractable text and was not analyzed. Image-only PDFs are stored but are not visually assessed; provide text evidence or upload images separately.");
      else if (response.ok) setMessage("Assessment saved. A human must review the results.");
      else if (body.error === "QUOTA_EXHAUSTED") setMessage("Provider quota is exhausted. Configure another provider or set AI_PROVIDER=deterministic, then retry. Evidence and history are preserved.");
      else if (body.error === "NOT_CONFIGURED" || body.error === "AI_PROVIDER_NOT_CONFIGURED") setMessage("This provider is not configured. Select deterministic mode or configure the selected provider credentials and model.");
      else if (body.error === "HOSTED_AI_CONSENT_REQUIRED") setMessage("Accept the hosted provider disclosure before sending evidence for assessment.");
      else setMessage("Assessment failed and remains inconclusive. You can retry with the configured provider or request changes.");
    } catch { setMessage("Assessment service is unavailable. No automatic provider switch occurred; evidence and history are preserved."); }
    finally { setActiveTask(""); }
  }


  async function reviewTask(
    taskId: string,
    decision: "APPROVED" | "CHANGES_REQUESTED",
  ) {
    setActiveTask(taskId);
    setMessage("");

    const normalizedComments = reviewComments.trim();
    const normalizedOverride = overrideReason.trim();

    const payload = {
      decision,
      comments: normalizedComments,
      overrideReason: normalizedOverride || undefined,
    };

    // The same task + same normalized payload gets the same key.
    // A changed decision or comment gets a different key.
    const signature = JSON.stringify(payload);
    const cacheKey = `${taskId}:${signature}`;

    let idempotencyKey = reviewKeys.current.get(cacheKey);

    if (!idempotencyKey) {
      idempotencyKey = crypto.randomUUID();
      reviewKeys.current.set(cacheKey, idempotencyKey);
    }

    try {
      const response = await fetch(`/api/tasks/${taskId}/review`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify(payload),
      });

      const body = await response.json() as {
        error?: string;
        replayed?: boolean;
      };

      if (!response.ok) {
        throw new Error(body.error ?? "Review failed");
      }

      setReviewComments("");
      setOverrideReason("");

      await loadTasks();

      setMessage(
        body.replayed
          ? "Previous review confirmed. No duplicate review was created."
          : decision === "APPROVED"
            ? "Human approval recorded."
            : "Changes requested and recorded.",
      );
    } catch (error) {
      const errorCode =
        error instanceof Error ? error.message : "REVIEW_FAILED";

      if (errorCode === "OVERRIDE_REASON_REQUIRED") {
        setMessage(
          "Add an override reason before approving unresolved criteria.",
        );
      } else if (errorCode === "IDEMPOTENCY_KEY_REUSED") {
        setMessage(
          "This review key was already used with different data. Change the review details and try again.",
        );
      } else if (errorCode === "REVIEW_NOT_AVAILABLE") {
        setMessage(
          "This verification run may already have been reviewed. Refresh the workspace.",
        );
      } else {
        setMessage(
          "Review could not be confirmed. Retry the same review details to safely check whether it was recorded.",
        );
      }
    } finally {
      setActiveTask("");
    }
  }


  async function loadActivity(taskId: string) {
    try {
      const response = await fetch(`/api/tasks/${taskId}/activity`, { cache: "no-store" });
      if (!response.ok) throw new Error("Activity unavailable");
      const body = await response.json() as { events: ActivityEvent[] };
      setActivity((previous) => ({ ...previous, [taskId]: body.events }));
    } catch { setMessage("Task activity could not be loaded."); }
  }

  return <main className="auth-shell"><section className="workspace-card">
    <header className="workspace-header"><div><p className="auth-kicker">PROOFPILOT WORKSPACE</p><h1>Tasks backed by evidence</h1><p className="auth-description">Signed in as {email}</p></div><form action="/auth/logout" method="post"><button className="auth-secondary" type="submit">Sign out</button></form></header>
    <form className="task-create-form" onSubmit={createTask}><h2>Create a task</h2><label>Task title<input required maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} /></label><label>Description (optional)<textarea maxLength={4000} value={description} onChange={(e) => setDescription(e.target.value)} /></label><section className="criteria-drafts" aria-label="Acceptance criteria"><div className="criteria-heading"><h3>Acceptance criteria</h3><button type="button" className="auth-secondary" onClick={() => setCriteriaDrafts((items) => items.length < 30 ? [...items, { title: "", expectedCondition: "" }] : items)}>Add criterion</button></div>{criteriaDrafts.map((item, index) => <fieldset className="criterion-draft" key={index}><legend>Criterion {index + 1}</legend><label>Title<input required maxLength={160} value={item.title} onChange={(e) => setCriteriaDrafts((items) => items.map((current, i) => i === index ? { ...current, title: e.target.value } : current))} /></label><label>Acceptance condition<textarea required maxLength={2000} value={item.expectedCondition} onChange={(e) => setCriteriaDrafts((items) => items.map((current, i) => i === index ? { ...current, expectedCondition: e.target.value } : current))} placeholder="Describe what evidence must demonstrate." /></label>{criteriaDrafts.length > 1 && <button type="button" className="remove-criterion" onClick={() => setCriteriaDrafts((items) => items.filter((_, i) => i !== index))}>Remove criterion</button>}</fieldset>)}</section><button className="auth-submit" disabled={pending}>{pending ? "Saving…" : "Create task"}</button></form>
    {message && <p className="workspace-message" role="status">{message}</p>}
    {aiConfig && <div className="provider-status" role="status">Provider: <b>{aiConfig.provider ?? "unavailable"}</b> · Model: <b>{aiConfig.model ?? "not configured"}</b> · Mode: <b>{aiConfig.mode ?? "unavailable"}</b>{!aiConfig.configured && <span> · Configure a model/key, or use deterministic mode</span>}</div>}
    {aiConfig?.hosted && <label className="ai-disclosure"><input type="checkbox" checked={aiDisclosureAccepted} onChange={(event) => setAiDisclosureAccepted(event.target.checked)} /> I consent to send this submission’s evidence and criteria to {aiConfig.provider} for assessment. Results are advisory and require human review.</label>}
    {aiConfig?.provider === "gemini" && <p className="hosted-ai-warning">Gemini free-tier terms may allow submitted prompts to be used to improve Google products. Review your account terms; do not send confidential evidence unless you are authorized.</p>}
    {aiConfig?.provider === "ollama" && <p className="local-ai-note">Evidence is sent to the configured Ollama endpoint. If it is remote, treat it as a hosted provider and use only with explicit authorization.</p>}
    {aiConfig?.provider === "deterministic" && <p className="local-ai-note">Deterministic demo mode checks exact phrases in extracted text. It does not call an AI model or inspect image contents.</p>}
    <section className="task-list" aria-label="Tasks">{tasks.map((task) => <article className="task-card" key={task.id}><div className="task-card-main"><h2>{task.title}</h2><p>{task.criteria.length} acceptance {task.criteria.length === 1 ? "criterion" : "criteria"} · {task.status.replaceAll("_", " ").toLowerCase()}</p><ul>{task.criteria.map((item) => <li key={item.id}>{item.title}: {item.expectedCondition}</li>)}</ul><p>{task.submission?.evidence.map((item) => item.fileName).join(", ")}</p>{task.submission?.run && <div className="verification-results"><strong>{task.submission.run.summary}</strong>{task.submission.run.results.map((result) => <p key={result.id}><b>{result.status.replaceAll("_", " ")}</b> — {result.explanation}</p>)}</div>}<div className="task-actions">{["DRAFT", "IN_PROGRESS", "NEEDS_CHANGES"].includes(task.status) && <label className="upload-label">Add evidence<input type="file" accept="image/png,image/jpeg,image/webp,application/pdf,text/plain,text/csv" disabled={activeTask === task.id} onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) void uploadEvidence(task.id, file); event.currentTarget.value = ""; }} /></label>}{["DRAFT", "IN_PROGRESS", "NEEDS_CHANGES"].includes(task.status) && <button className="auth-secondary" disabled={activeTask === task.id} onClick={() => void submitTask(task.id)}>Submit task</button>}{task.status === "SUBMITTED" && task.submission && <button className="auth-submit" disabled={!aiConfig?.configured || Boolean(aiConfig.hosted && !aiDisclosureAccepted) || activeTask === task.submission.id} onClick={() => void verifyTask(task.submission!.id)}>Run {aiConfig?.provider ?? "verification"} assessment</button>}{task.status === "UNDER_VERIFICATION" && <div className="review-controls"><label>Reviewer comments<textarea value={reviewComments} onChange={(event) => setReviewComments(event.target.value)} maxLength={3000} /></label><label>Override reason (required to approve unresolved criteria)<textarea value={overrideReason} onChange={(event) => setOverrideReason(event.target.value)} maxLength={1000} /></label><button className="auth-submit" disabled={activeTask === task.id} onClick={() => void reviewTask(task.id, "APPROVED")}>Approve as human reviewer</button><button className="auth-secondary" disabled={activeTask === task.id} onClick={() => void reviewTask(task.id, "CHANGES_REQUESTED")}>Request changes</button></div>}{task.submission?.review && <p>Human decision: {task.submission.review.decision.replaceAll("_", " ")} — {task.submission.review.comments}</p>}<button type="button" className="activity-toggle" onClick={() => void loadActivity(task.id)}>View activity history</button>{activity[task.id] && <ol className="activity-list">{activity[task.id].map((event) => <li key={event.id}><b>{event.eventType.replaceAll("_", " ")}</b><span>{event.actorLabel} · {new Date(event.createdAt).toLocaleString()}</span></li>)}</ol>}</div></div><time dateTime={task.updatedAt}>{new Date(task.updatedAt).toLocaleDateString()}</time></article>)}</section>
    <section className="task-list" aria-label="Evidence downloads">{tasks.flatMap((task) => (task.submission?.evidence ?? []).map((evidence) => <a className="evidence-download" key={evidence.id} href={`/api/evidence/${evidence.id}/signed-url`} target="_blank" rel="noreferrer">Download {evidence.fileName} (60-second signed URL)</a>))}</section>
    <section aria-label="Assessment provider records">{tasks.filter((task) => task.submission?.run).map((task) => <p className="provider-status" key={task.id}>{task.title}: {task.submission!.run!.provider} / {task.submission!.run!.model} · {task.submission!.run!.mode === "DEMO" ? "DETERMINISTIC DEMO" : "AI"}{task.submission!.run!.status === "FAILED" && <button className="auth-secondary" disabled={!aiConfig?.configured || Boolean(aiConfig.hosted && !aiDisclosureAccepted) || activeTask === task.submission!.id} onClick={() => void verifyTask(task.submission!.id)}>Retry with configured provider</button>}</p>)}</section>
  </section></main>;
}
