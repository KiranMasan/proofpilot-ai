"use client";

import {
  Activity, AlertCircle, ArrowDown, ArrowLeft, ArrowRight, BadgeCheck, BarChart3,
  CalendarDays, Check, CheckCircle2, ChevronDown, CircleHelp, ClipboardCheck,
  Clock3, File, FileCheck2, FileText, Filter, FolderKanban, Gauge, LayoutDashboard,
  ListTodo, Menu, Plus, Search, ShieldCheck, Sparkles, Upload,
  Users, X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { assessDemoCriteria, canApproveDemoResults, type DemoCriterionResult } from "@/src/domain/verification";
import { canTransitionTask, type TaskState } from "@/src/domain/task-lifecycle";

type Status = TaskState;
type Criterion = { id: string; title: string; detail: string; required: boolean };
type Evidence = { id: string; name: string; size: number; type: string; criterionIds: string[]; addedAt: string };
type Event = { id: string; label: string; at: string; actor: string };
type Run = { id: string; at: string; results: DemoCriterionResult[]; summary: string };
type Task = {
  id: string; title: string; description: string; objective: string; status: Status;
  priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT"; dueDate: string;
  criteria: Criterion[]; evidence: Evidence[]; runs: Run[]; events: Event[];
  archivedAt?: string;
  review?: { decision: "APPROVED" | "CHANGES_REQUESTED" | "REJECTED"; comment: string; at: string };
};
type View = "overview" | "tasks" | "activity" | "settings";

const key = "proofpilot-demo-tasks-v1";
const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();
const event = (label: string): Event => ({ id: id(), label, at: now(), actor: "Demo reviewer" });

function seedTasks(): Task[] {
  let taskNumber = 0;
  const make = (title: string, description: string, priority: Task["priority"], status: Status, criteria: string[], days: number): Task => ({
    id: `sample-task-${++taskNumber}`, title, description, objective: "Provide traceable evidence for each acceptance criterion.", status, priority,
    dueDate: new Date(Date.UTC(2026, 11, 13 + days)).toISOString().slice(0, 10),
    criteria: criteria.map((title, index) => ({ id: `sample-task-${taskNumber}-criterion-${index + 1}`, title, detail: "Attach evidence that a reviewer can inspect.", required: true })),
    evidence: [], runs: [], events: [{ id: `sample-task-${taskNumber}-event-1`, label: "Sample task added to the demo workspace", at: "2026-12-13T10:00:00.000Z", actor: "Demo reviewer" }],
  });
  return [
    make("Upload product catalog", "Prepare the new product catalog for the spring collection.", "HIGH", "IN_PROGRESS", ["Product data is complete", "Images meet the published dimensions", "CSV import report has no blocking errors"], 2),
    make("Landing page refresh", "Implement and review the updated launch landing page.", "URGENT", "SUBMITTED", ["Hero section matches approved copy", "Primary call to action works", "Mobile layout is readable"], 1),
    make("Q4 campaign report", "Summarize campaign outcomes and attach source exports.", "MEDIUM", "NEEDS_CHANGES", ["Results include source data", "Spend totals reconcile", "Recommendations are documented"], 4),
    make("Checkout bug fix", "Address the reported checkout issue and submit a reproduction check.", "HIGH", "IN_PROGRESS", ["Issue no longer reproduces", "Regression check is documented"], 3),
    make("Monthly operations report", "Prepare the monthly operations summary for review.", "LOW", "IN_PROGRESS", ["Required sections are present", "Source period is identified"], -1),
  ];
}

const statusLabel: Record<Status, string> = {
  DRAFT: "Draft", IN_PROGRESS: "In progress", SUBMITTED: "Submitted", UNDER_VERIFICATION: "Under verification",
  NEEDS_CHANGES: "Needs changes", VERIFIED: "Verified", REJECTED: "Rejected",
};
const statusClass: Record<Status, string> = {
  DRAFT: "slate", IN_PROGRESS: "blue", SUBMITTED: "amber", UNDER_VERIFICATION: "violet",
  NEEDS_CHANGES: "rose", VERIFIED: "green", REJECTED: "slate",
};
const priorityClass: Record<Task["priority"], string> = { LOW: "slate", MEDIUM: "blue", HIGH: "amber", URGENT: "rose" };
const allowedTypes = new Set(["image/png", "image/jpeg", "image/webp", "application/pdf", "text/plain", "text/csv", "application/vnd.ms-excel"]);
const maxFileBytes = 10 * 1024 * 1024;

export default function Home() {
  const [tasks, setTasks] = useState<Task[]>(seedTasks);
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<View>("overview");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [showCreate, setShowCreate] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [showReview, setShowReview] = useState<"APPROVED" | "CHANGES_REQUESTED" | "REJECTED" | null>(null);
  const [reviewComment, setReviewComment] = useState("");
  const [formError, setFormError] = useState("");
  const [mobileNav, setMobileNav] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(key);
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        // Browser storage is unavailable during prerender; sync it after hydration.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (Array.isArray(parsed)) setTasks(parsed as Task[]);
      }
    } catch {
      setFormError("Saved demo data could not be read. Reset the demo dataset in Settings to continue.");
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    if (ready) localStorage.setItem(key, JSON.stringify(tasks));
  }, [ready, tasks]);

  const activeTasks = useMemo(() => tasks.filter((task) => !task.archivedAt), [tasks]);
  const selected = tasks.find((task) => task.id === selectedId && !task.archivedAt) ?? null;
  const allEvents = useMemo(() => tasks.flatMap((task) => task.events.map((item) => ({ ...item, taskTitle: task.title }))).sort((a, b) => b.at.localeCompare(a.at)), [tasks]);
  const filtered = useMemo(() => activeTasks.filter((task) =>
    task.title.toLowerCase().includes(query.toLowerCase()) && (statusFilter === "ALL" || task.status === statusFilter)), [activeTasks, query, statusFilter]);
  const counts = useMemo(() => ({
    total: activeTasks.length,
    pending: activeTasks.filter((task) => ["IN_PROGRESS", "SUBMITTED", "UNDER_VERIFICATION"].includes(task.status)).length,
    review: activeTasks.filter((task) => task.status === "SUBMITTED" || task.status === "UNDER_VERIFICATION").length,
    verified: activeTasks.filter((task) => task.status === "VERIFIED").length,
    changes: activeTasks.filter((task) => task.status === "NEEDS_CHANGES").length,
    human: activeTasks.filter((task) => task.runs.length > 0 && task.status !== "VERIFIED").length,
  }), [activeTasks]);

  function updateTask(taskId: string, transform: (task: Task) => Task) {
    setTasks((current) => current.map((task) => task.id === taskId ? transform(task) : task));
  }

  function openTask(taskId: string) {
    if (tasks.find((task) => task.id === taskId)?.archivedAt) return;
    setSelectedId(taskId);
    setView("tasks");
  }

  function createTask(formData: FormData) {
    const title = String(formData.get("title") ?? "").trim();
    const description = String(formData.get("description") ?? "").trim();
    const objective = String(formData.get("objective") ?? "").trim();
    const priority = String(formData.get("priority") ?? "MEDIUM") as Task["priority"];
    const dueDate = String(formData.get("dueDate") ?? "");
    const draft = formData.get("intent") === "draft";
    const titles = String(formData.get("criteria") ?? "").split("\n").map((part) => part.trim()).filter(Boolean);
    if (!title || (!draft && titles.length === 0)) { setFormError("Add a task title and at least one acceptance criterion before publishing."); return; }
    const task: Task = {
      id: id(), title, description, objective, status: draft ? "DRAFT" : "IN_PROGRESS", priority, dueDate,
      criteria: titles.map((criterionTitle) => ({ id: id(), title: criterionTitle.replace(/^\[optional\]\s*/i, ""), detail: "Evidence should directly address this criterion.", required: !/^\[optional\]\s*/i.test(criterionTitle) })),
      evidence: [], runs: [], events: [event("Task created with acceptance criteria")],
    };
    setTasks((current) => [task, ...current]);
    setSelectedId(task.id);
    setShowCreate(false);
    setFormError("");
  }

  function saveTaskEdits(formData: FormData) {
    if (!editingTask) return;
    if (["SUBMITTED", "UNDER_VERIFICATION", "VERIFIED", "REJECTED"].includes(editingTask.status)) {
      setFormError("Submitted or finalized tasks are locked. Request changes or create a new task to revise criteria.");
      setEditingTask(null);
      return;
    }
    const title = String(formData.get("title") ?? "").trim();
    const titles = String(formData.get("criteria") ?? "").split("\n").map((part) => part.trim()).filter(Boolean);
    const publishDraft = formData.get("intent") === "publish";
    if (!title || ((publishDraft || editingTask.status !== "DRAFT") && titles.length === 0)) {
      setFormError("Published tasks need a title and at least one acceptance criterion.");
      return;
    }
    const criteria = titles.map((criterionTitle) => {
      const optional = /^\[optional\]\s*/i.test(criterionTitle);
      const cleanTitle = criterionTitle.replace(/^\[optional\]\s*/i, "");
      const previous = editingTask.criteria.find((item) => item.title === cleanTitle);
      return { id: previous?.id ?? id(), title: cleanTitle, detail: previous?.detail ?? "Evidence should directly address this criterion.", required: !optional };
    });
    const validCriterionIds = new Set(criteria.map((criterion) => criterion.id));
    updateTask(editingTask.id, (current) => ({
      ...current,
      title,
      description: String(formData.get("description") ?? "").trim(),
      objective: String(formData.get("objective") ?? "").trim(),
      priority: String(formData.get("priority") ?? "MEDIUM") as Task["priority"],
      dueDate: String(formData.get("dueDate") ?? ""),
      criteria,
      evidence: current.evidence.map((item) => ({ ...item, criterionIds: item.criterionIds.filter((criterionId) => validCriterionIds.has(criterionId)) })),
      status: publishDraft ? "IN_PROGRESS" : current.runs.length ? "IN_PROGRESS" : current.status,
      events: [event(publishDraft ? "Draft task published" : "Task and acceptance criteria updated"), ...current.events],
    }));
    setEditingTask(null);
    setFormError("");
  }

  function addEvidence(task: Task, fileList: FileList | null) {
    if (!fileList?.length) return;
    if (task.status !== "IN_PROGRESS" && task.status !== "NEEDS_CHANGES") {
      setFormError("Evidence can be changed only while work is in progress or changes are requested.");
      return;
    }
    const additions: Evidence[] = [];
    for (const file of Array.from(fileList)) {
      const ext = file.name.split(".").pop()?.toLowerCase();
      const extTypeAllowed = ["png", "jpg", "jpeg", "webp", "pdf", "txt", "csv"].includes(ext ?? "");
      if ((!allowedTypes.has(file.type) && !extTypeAllowed) || file.size > maxFileBytes) {
        setFormError(`${file.name} was skipped. Choose PNG, JPG, WEBP, PDF, TXT or CSV files up to 10 MB.`);
        continue;
      }
      additions.push({ id: id(), name: file.name, size: file.size, type: file.type || "application/octet-stream", criterionIds: [], addedAt: now() });
    }
    if (additions.length) {
      updateTask(task.id, (current) => ({ ...current, status: "IN_PROGRESS", evidence: [...additions, ...current.evidence], events: [event(`${additions.length} evidence item(s) added (demo metadata only)`), ...current.events] }));
      setFormError("Demo mode stores file names and metadata in this browser only. File contents have not been uploaded or saved.");
    }
  }

  function linkEvidence(taskId: string, evidenceId: string, criterionId: string) {
    const task = tasks.find((item) => item.id === taskId);
    if (!task || (task.status !== "IN_PROGRESS" && task.status !== "NEEDS_CHANGES")) {
      setFormError("Evidence links are locked while a submission is under review or finalized.");
      return;
    }
    updateTask(taskId, (current) => ({
      ...current,
      status: current.runs.length ? "IN_PROGRESS" : current.status,
      evidence: current.evidence.map((item) => item.id === evidenceId ? { ...item, criterionIds: criterionId ? [criterionId] : [] } : item),
      events: [event("Evidence linked to an acceptance criterion; previous assessment is stale"), ...current.events],
    }));
  }

  function runVerification(task: Task) {
    if (!canTransitionTask(task.status, "UNDER_VERIFICATION")) {
      setFormError("This task cannot be assessed in its current status. Publish or revise it first.");
      return;
    }
    const results = assessDemoCriteria(task.criteria, task.evidence.map((item) => ({
      id: item.id,
      fileName: item.name,
      criterionIds: item.criterionIds,
    })));
    const supported = results.filter((result) => result.status === "SUPPORTED").length;
    const run: Run = { id: id(), at: now(), results, summary: `${supported} of ${task.criteria.length} criteria have linked evidence metadata. Demo mode did not inspect file contents.` };
    updateTask(task.id, (current) => ({ ...current, status: "UNDER_VERIFICATION", runs: [run, ...current.runs], events: [event("Deterministic demo verification completed"), ...current.events] }));
    setFormError("");
  }

  function submitReview(task: Task) {
    if (!showReview) return;
    if (task.status !== "UNDER_VERIFICATION") {
      setFormError("Run a fresh verification before recording a review decision.");
      return;
    }
    if (showReview === "APPROVED" && !canApproveDemoResults(task.criteria, task.runs[0]?.results ?? [])) {
      setFormError("Every required criterion needs linked evidence and a fresh demo check before approval.");
      setShowReview(null);
      return;
    }
    if (showReview !== "APPROVED" && reviewComment.trim().length < 4) { setFormError("Add a short explanation for this review decision."); return; }
    const decision = showReview;
    updateTask(task.id, (current) => ({
      ...current,
      status: decision === "APPROVED" ? "VERIFIED" : decision === "REJECTED" ? "REJECTED" : "NEEDS_CHANGES",
      review: { decision, comment: reviewComment.trim(), at: now() },
      events: [event(decision === "APPROVED" ? "Human reviewer explicitly approved task" : decision === "REJECTED" ? "Human reviewer rejected submission" : "Human reviewer requested changes"), ...current.events],
    }));
    setShowReview(null);
    setReviewComment("");
    setFormError("");
  }

  function resetDemo() {
    if (!window.confirm("Reset this browser's ProofPilot demo data to the original sample tasks?")) return;
    const samples = seedTasks();
    setTasks(samples);
    setSelectedId(null);
    localStorage.removeItem(key);
    setFormError("");
  }

  const statusBars = [
    ["Draft", activeTasks.filter((task) => task.status === "DRAFT").length, "#bbc0d0"],
    ["In progress", activeTasks.filter((task) => task.status === "IN_PROGRESS").length, "#7ba4ff"],
    ["Review", activeTasks.filter((task) => task.status === "SUBMITTED" || task.status === "UNDER_VERIFICATION").length, "#c4a4ff"],
    ["Changes", counts.changes, "#ffa9ac"],
    ["Verified", counts.verified, "#72d7b2"],
  ] as const;

  return (
    <main className="app-frame">
      <aside className={`sidebar ${mobileNav ? "sidebar-open" : ""}`}>
        <div className="brand"><div className="brand-mark"><ShieldCheck size={21} /></div><span>proofpilot<span className="brand-ai">.ai</span></span><button className="icon-button sidebar-close" aria-label="Close navigation" onClick={() => setMobileNav(false)}><X size={17} /></button></div>
        <div className="workspace-switch"><div className="workspace-avatar">P</div><div><strong>ProofPilot sample</strong><span>Local demo workspace</span></div><ChevronDown size={15} /></div>
        <div className="nav-label">WORKSPACE</div>
        <nav className="side-nav" aria-label="Main navigation">
          <NavButton active={view === "overview" && !selected} icon={<LayoutDashboard size={17} />} label="Overview" onClick={() => { setView("overview"); setSelectedId(null); setMobileNav(false); }} />
          <NavButton active={view === "tasks"} icon={<ListTodo size={17} />} label="Tasks" count={activeTasks.length} onClick={() => { setView("tasks"); setSelectedId(null); setMobileNav(false); }} />
          <NavButton active={view === "activity"} icon={<Activity size={17} />} label="Activity" onClick={() => { setView("activity"); setSelectedId(null); setMobileNav(false); }} />
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card"><div className="help-icon"><CircleHelp size={17} /></div><strong>Need a hand?</strong><p>Explore the demo workflow and see how reviews stay grounded in evidence.</p><button onClick={() => setView("settings")}>Demo guide <ArrowRight size={14} /></button></div>
          <NavButton active={view === "settings"} icon={<Gauge size={17} />} label="Settings & status" onClick={() => { setView("settings"); setSelectedId(null); }} />
          <div className="profile-row"><div className="profile-avatar">DR</div><div><strong>Demo Reviewer</strong><span>Local demo account</span></div><span className="online-dot" /></div>
        </div>
      </aside>

      <section className="main-column">
        <header className="topbar"><button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setMobileNav(true)}><Menu size={19} /></button><div className="breadcrumbs"><span>Workspace</span><span className="crumb-slash">/</span><strong>{selected ? selected.title : view === "overview" ? "Overview" : view === "tasks" ? "Tasks" : view === "activity" ? "Activity" : "Settings"}</strong></div><div className="topbar-right"><div className="mode-pill"><span /> DEMO MODE</div><div className="top-separator" /><button className="icon-button top-help" aria-label="Demo information" onClick={() => setView("settings")}><CircleHelp size={18} /></button><div className="top-avatar">DR</div></div></header>
        <div className="content-area">
          <div className="demo-notice"><Sparkles size={15} /><span><strong>Deterministic demo</strong> · Files stay in this browser as metadata only. No AI provider, database, or cloud storage is connected.</span><button onClick={() => setView("settings")}>Learn more <ArrowRight size={13} /></button></div>
          {formError && <div className="inline-alert" role="status"><AlertCircle size={16} /><span>{formError}</span><button aria-label="Dismiss message" onClick={() => setFormError("")}><X size={15} /></button></div>}

          {selected ? <TaskDetail task={selected} onBack={() => setSelectedId(null)} onEdit={() => setEditingTask(selected)} onUpload={(files) => addEvidence(selected, files)} onLink={(evidenceId, criterionId) => linkEvidence(selected.id, evidenceId, criterionId)} onVerify={() => runVerification(selected)} onReview={(decision) => { setShowReview(decision); setReviewComment(""); }} onDelete={() => { if (window.confirm("Archive this task? Its activity history will be retained.")) { updateTask(selected.id, (current) => ({ ...current, archivedAt: now(), events: [event("Task archived; history retained"), ...current.events] })); setSelectedId(null); } }} /> : view === "overview" ? (
            <>
              <div className="page-heading"><div><div className="eyebrow">WORKSPACE OVERVIEW</div><h1>Good morning, reviewer <span>✦</span></h1><p>Here’s the current picture across your sample workspace.</p></div><button className="primary-button" onClick={() => setShowCreate(true)}><Plus size={17} /> Create a task</button></div>
              <div className="stats-grid">
                <StatCard label="Total tasks" value={counts.total} detail="Across this workspace" icon={<FolderKanban size={18} />} tone="indigo" />
                <StatCard label="Pending tasks" value={counts.pending} detail="In progress or submitted" icon={<Clock3 size={18} />} tone="blue" />
                <StatCard label="Awaiting review" value={counts.review} detail="Ready for a human" icon={<ClipboardCheck size={18} />} tone="violet" />
                <StatCard label="Verified" value={counts.verified} detail="Explicitly approved" icon={<BadgeCheck size={18} />} tone="green" />
                <StatCard label="Needs changes" value={counts.changes} detail="Waiting on a revision" icon={<ArrowDown size={18} />} tone="rose" />
                <StatCard label="Human review" value={counts.human} detail="Assessment needs attention" icon={<Users size={18} />} tone="amber" />
              </div>
              <div className="dashboard-grid">
                <section className="panel task-panel"><div className="panel-heading"><div><h2>Recent tasks</h2><p>Latest work across your workspace</p></div><button className="text-button" onClick={() => { setView("tasks"); setSelectedId(null); }}>View all <ArrowRight size={14} /></button></div>
                  {activeTasks.length ? <div className="recent-list">{activeTasks.slice(0, 5).map((task) => <TaskRow key={task.id} task={task} onClick={() => openTask(task.id)} />)}</div> : <EmptyState title="No tasks yet" detail="Create your first task with acceptance criteria." />}
                </section>
                <section className="panel chart-panel"><div className="panel-heading"><div><h2>Task distribution</h2><p>Current status across tasks</p></div><button className="icon-button subtle" aria-label="Status distribution information"><BarChart3 size={17} /></button></div><div className="status-chart"><div className="donut" style={{ background: `conic-gradient(${statusBars.map((item, index) => `${item[2]} ${statusBars.slice(0, index).reduce((sum, x) => sum + (counts.total ? x[1] / counts.total * 100 : 0), 0)}% ${statusBars.slice(0, index + 1).reduce((sum, x) => sum + (counts.total ? x[1] / counts.total * 100 : 0), 0)}%`).join(",")})` }}><div><strong>{counts.total}</strong><span>tasks</span></div></div><div className="chart-legend">{statusBars.map(([label, value, color]) => <div key={label}><span className="legend-dot" style={{ background: color }} /><span>{label}</span><strong>{value}</strong></div>)}</div></div><div className="chart-footnote"><span className="tiny-check"><Check size={11} /></span>Calculated from current browser demo data</div></section>
                <section className="panel activity-panel"><div className="panel-heading"><div><h2>Recent activity</h2><p>What’s happened lately</p></div><button className="text-button" onClick={() => setView("activity")}>Full timeline <ArrowRight size={14} /></button></div>{allEvents.length ? <div className="activity-list">{allEvents.slice(0, 4).map((item) => <ActivityRow key={item.id} item={item} onClick={() => openTask(tasks.find((task) => task.title === item.taskTitle)?.id ?? "")} />)}</div> : <EmptyState title="No activity yet" detail="Updates will show here as work progresses." />}</section>
                <section className="panel focus-panel"><div className="focus-icon"><FileCheck2 size={18} /></div><div className="focus-copy"><h2>Evidence before approval</h2><p>Each finding points to linked evidence. The final decision is always made by a human reviewer.</p><button className="text-button" onClick={() => setView("settings")}>Explore the workflow <ArrowRight size={14} /></button></div><div className="focus-decoration"><ShieldCheck size={74} /></div></section>
              </div>
            </>
          ) : view === "tasks" ? <TasksView tasks={filtered} query={query} statusFilter={statusFilter} setQuery={setQuery} setStatusFilter={setStatusFilter} onCreate={() => setShowCreate(true)} onOpen={openTask} /> : view === "activity" ? <ActivityView items={allEvents} onOpen={(title) => openTask(tasks.find((task) => task.title === title)?.id ?? "")} /> : <SettingsView onReset={resetDemo} />}
          <footer className="footer"><span>ProofPilot AI <span className="footer-dot">·</span> Don’t just claim work is done. Prove it.</span><span>Local demo workspace <span className="footer-dot">·</span> No cloud data connected</span></footer>
        </div>
      </section>

      {showCreate && <Modal title="Create a task" subtitle="Set the outcome and define what done looks like." onClose={() => setShowCreate(false)}><form action={createTask} className="form-stack"><label>Task title<input name="title" required autoFocus placeholder="e.g. Prepare the launch report" maxLength={120} /></label><label>Description<textarea name="description" rows={3} placeholder="Add context for the person doing the work." maxLength={2000} /></label><label>Objective<input name="objective" placeholder="What outcome should this work achieve?" maxLength={300} /></label><div className="form-two"><label>Priority<select name="priority" defaultValue="MEDIUM"><option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option><option value="URGENT">Urgent</option></select></label><label>Due date<input name="dueDate" type="date" /></label></div><label>Acceptance criteria <span className="field-help">One criterion per line; prefix optional ones with [optional]. Required to publish.</span><textarea name="criteria" rows={4} placeholder={"The report includes source data\nTotals match the source export\n[optional] Add recommendations"} /></label><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setShowCreate(false)}>Cancel</button><button type="submit" name="intent" value="draft" className="secondary-button">Save draft</button><button type="submit" className="primary-button"><Plus size={16} /> Publish task</button></div></form></Modal>}

      {editingTask && <Modal title="Edit task" subtitle="Update the task details and acceptance criteria." onClose={() => setEditingTask(null)}><form action={saveTaskEdits} className="form-stack"><label>Task title<input name="title" required defaultValue={editingTask.title} maxLength={120} /></label><label>Description<textarea name="description" rows={3} defaultValue={editingTask.description} maxLength={2000} /></label><label>Objective<input name="objective" defaultValue={editingTask.objective} maxLength={300} /></label><div className="form-two"><label>Priority<select name="priority" defaultValue={editingTask.priority}><option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option><option value="URGENT">Urgent</option></select></label><label>Due date<input name="dueDate" type="date" defaultValue={editingTask.dueDate} /></label></div><label>Acceptance criteria <span className="field-help">One per line; prefix optional criteria with [optional]. Line order sets display order.</span><textarea name="criteria" rows={5} defaultValue={editingTask.criteria.map((criterion) => `${criterion.required ? "" : "[optional] "}${criterion.title}`).join("\n")} /></label><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setEditingTask(null)}>Cancel</button>{editingTask.status === "DRAFT" && <button type="submit" name="intent" value="publish" className="secondary-button">Publish task</button>}<button type="submit" className="primary-button">Save changes</button></div></form></Modal>}

      {showReview && selected && <Modal title={showReview === "APPROVED" ? "Approve this task?" : showReview === "REJECTED" ? "Reject this submission?" : "Request changes"} subtitle="This is an explicit human review decision for the latest submission." onClose={() => setShowReview(null)}><div className="review-warning"><AlertCircle size={17} /><span>Demo assessments only confirm that evidence metadata is linked. Inspect the evidence yourself before deciding.</span></div><label className="review-label">Reviewer comment {showReview !== "APPROVED" && <span>(required)</span>}<textarea value={reviewComment} onChange={(e) => setReviewComment(e.target.value)} rows={4} placeholder="Explain the decision or next step…" /></label><div className="modal-actions"><button className="secondary-button" onClick={() => setShowReview(null)}>Cancel</button><button className={`primary-button ${showReview === "APPROVED" ? "approve-button" : showReview === "REJECTED" ? "reject-button" : ""}`} onClick={() => submitReview(selected)}>{showReview === "APPROVED" ? <><Check size={16} /> Confirm approval</> : showReview === "REJECTED" ? "Confirm rejection" : "Send change request"}</button></div></Modal>}
    </main>
  );
}

function NavButton({ active, icon, label, count, onClick }: { active: boolean; icon: React.ReactNode; label: string; count?: number; onClick: () => void }) {
  return <button className={`nav-item ${active ? "nav-active" : ""}`} onClick={onClick}>{icon}<span>{label}</span>{count !== undefined && <span className="nav-count">{count}</span>}</button>;
}

function StatCard({ label, value, detail, icon, tone }: { label: string; value: number; detail: string; icon: React.ReactNode; tone: string }) {
  return <article className="stat-card"><div className={`stat-icon tone-${tone}`}>{icon}</div><div className="stat-value">{value}</div><div className="stat-label">{label}</div><div className="stat-detail">{detail}</div><div className={`stat-accent accent-${tone}`} /></article>;
}

function TaskRow({ task, onClick }: { task: Task; onClick: () => void }) {
  return <button className="task-row" onClick={onClick}><div className="task-symbol"><FileText size={17} /></div><div className="task-row-main"><strong>{task.title}</strong><span>{task.criteria.length} criteria <i /> {task.evidence.length} evidence</span></div><span className={`priority-pill ${priorityClass[task.priority]}`}>{task.priority.toLowerCase()}</span><span className={`status-pill ${statusClass[task.status]}`}><span />{statusLabel[task.status]}</span><span className="task-row-date"><CalendarDays size={13} />{task.dueDate ? new Date(`${task.dueDate}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "No due date"}</span><ArrowRight className="row-arrow" size={15} /></button>;
}

function ActivityRow({ item, onClick }: { item: Event & { taskTitle: string }; onClick: () => void }) {
  return <button className="activity-row" onClick={onClick}><span className="activity-mark"><Activity size={14} /></span><span className="activity-copy"><strong>{item.label}</strong><span>{item.taskTitle} <i /> {item.actor}</span></span><time>{relativeTime(item.at)}</time></button>;
}

function TasksView({ tasks, query, statusFilter, setQuery, setStatusFilter, onCreate, onOpen }: { tasks: Task[]; query: string; statusFilter: string; setQuery: (value: string) => void; setStatusFilter: (value: string) => void; onCreate: () => void; onOpen: (id: string) => void }) {
  return <><div className="page-heading"><div><div className="eyebrow">WORK MANAGEMENT</div><h1>Tasks</h1><p>Define the work, set clear criteria, and review evidence together.</p></div><button className="primary-button" onClick={onCreate}><Plus size={17} /> Create a task</button></div><section className="panel full-panel"><div className="list-toolbar"><div className="search-box"><Search size={16} /><input aria-label="Search tasks" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search tasks…" /></div><div className="filter-select"><Filter size={15} /><select aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="ALL">All statuses</option>{Object.entries(statusLabel).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></div><span className="result-count">{tasks.length} task{tasks.length === 1 ? "" : "s"}</span></div>{tasks.length ? <div className="task-list">{tasks.map((task) => <TaskRow key={task.id} task={task} onClick={() => onOpen(task.id)} />)}</div> : <EmptyState title="No matching tasks" detail="Try another search or status filter, or create a new task." />}</section></>;
}

function TaskDetail({ task, onBack, onEdit, onUpload, onLink, onVerify, onReview, onDelete }: { task: Task; onBack: () => void; onEdit: () => void; onUpload: (files: FileList | null) => void; onLink: (evidenceId: string, criterionId: string) => void; onVerify: () => void; onReview: (decision: "APPROVED" | "CHANGES_REQUESTED" | "REJECTED") => void; onDelete: () => void }) {
  const latest = task.runs[0];
  const canApprove = latest ? canApproveDemoResults(task.criteria, latest.results) : false;
  const canChangeEvidence = task.status === "IN_PROGRESS" || task.status === "NEEDS_CHANGES";
  return <><button className="back-link" onClick={onBack}><ArrowLeft size={15} /> Back to tasks</button><div className="detail-heading"><div><div className="detail-tags"><span className={`status-pill ${statusClass[task.status]}`}><span />{statusLabel[task.status]}</span><span className={`priority-pill ${priorityClass[task.priority]}`}>{task.priority.toLowerCase()} priority</span></div><h1>{task.title}</h1><p>{task.description || "No description provided."}</p></div><div className="detail-actions"><button className="secondary-button" onClick={onEdit} disabled={["SUBMITTED", "UNDER_VERIFICATION", "VERIFIED", "REJECTED"].includes(task.status)}>Edit task</button><button className="danger-quiet" onClick={onDelete}>Archive task</button></div></div>
    <div className="detail-meta"><span><CalendarDays size={15} /> Due {task.dueDate ? new Date(`${task.dueDate}T00:00:00`).toLocaleDateString("en-US", { dateStyle: "medium" }) : "date not set"}</span><span><Users size={15} /> Demo submitter</span><span><Activity size={15} /> {task.criteria.length} acceptance criteria</span></div>
    <div className="detail-grid"><div className="detail-main"><section className="panel detail-panel"><div className="panel-heading"><div><h2>Acceptance criteria</h2><p>Each criterion is assessed individually</p></div><span className="count-chip">{task.criteria.length}</span></div><div className="criteria-list">{task.criteria.map((criterion, index) => { const result = latest?.results.find((item) => item.criterionId === criterion.id); return <div className="criterion-card" key={criterion.id}><div className="criterion-index">{String(index + 1).padStart(2, "0")}</div><div className="criterion-main"><div className="criterion-title-line"><strong>{criterion.title}</strong><span className="required-label">{criterion.required ? "REQUIRED" : "OPTIONAL"}</span></div><p>{criterion.detail}</p>{result && <ResultCard result={result} evidence={task.evidence} />}</div></div>; })}</div></section>
      <section className="panel detail-panel"><div className="panel-heading"><div><h2>Submitted evidence</h2><p>Private evidence is not connected in this browser demo</p></div>{canChangeEvidence ? <label className="secondary-button upload-button"><Upload size={15} /> Add files<input type="file" multiple accept=".png,.jpg,.jpeg,.webp,.pdf,.txt,.csv" onChange={(e) => { onUpload(e.target.files); e.currentTarget.value = ""; }} /></label> : <span className="approval-hint">Evidence is locked in this task state.</span>}</div>{task.evidence.length ? <div className="evidence-list">{task.evidence.map((item) => <div className="evidence-row" key={item.id}><div className="evidence-file-icon"><File size={17} /></div><div className="evidence-file-copy"><strong>{item.name}</strong><span>{formatBytes(item.size)} <i /> metadata only · {relativeTime(item.addedAt)}</span></div><select aria-label={`Link ${item.name} to a criterion`} disabled={!canChangeEvidence} value={item.criterionIds[0] ?? ""} onChange={(e) => onLink(item.id, e.target.value)}><option value="">Link to criterion…</option>{task.criteria.map((criterion) => <option key={criterion.id} value={criterion.id}>{criterion.title}</option>)}</select><span className="demo-file-badge">DEMO</span></div>)}</div> : <div className="upload-empty"><div className="upload-empty-icon"><Upload size={20} /></div><strong>No evidence submitted yet</strong><span>Add files to record their metadata in this browser demo.</span>{canChangeEvidence && <label className="text-button upload-link">Choose files<input type="file" multiple accept=".png,.jpg,.jpeg,.webp,.pdf,.txt,.csv" onChange={(e) => { onUpload(e.target.files); e.currentTarget.value = ""; }} /></label>}</div>}</section>
      <section className="panel detail-panel"><div className="panel-heading"><div><h2>Activity timeline</h2><p>Task events in chronological order</p></div></div><div className="timeline">{task.events.map((item) => <div className="timeline-item" key={item.id}><span className="timeline-dot" /><div><strong>{item.label}</strong><span>{item.actor} <i /> {new Date(item.at).toLocaleString()}</span></div></div>)}</div></section></div>
      <aside className="detail-aside"><section className="panel verify-card"><div className="verify-card-icon"><Sparkles size={18} /></div><div className="eyebrow">VERIFICATION</div><h2>Check evidence links</h2><p>The deterministic demo checks whether files are linked to criteria. It does not read file contents or use AI.</p><button className="primary-button wide-button" onClick={onVerify} disabled={!canTransitionTask(task.status, "UNDER_VERIFICATION")}><Sparkles size={16} /> Run demo check</button><div className="verify-foot"><span className="mode-dot" /> Deterministic demo mode</div></section>
      {latest && <section className="panel run-card"><div className="panel-heading"><div><h2>Latest report</h2><p>{new Date(latest.at).toLocaleString()}</p></div><span className="demo-file-badge">DEMO</span></div><p className="run-summary">{latest.summary}</p><div className="review-controls"><div className="review-alert"><AlertCircle size={15} /> Human decision required</div>{task.status !== "VERIFIED" && task.status !== "REJECTED" ? task.status === "UNDER_VERIFICATION" ? <><button className="approve-action" onClick={() => onReview("APPROVED")} disabled={!canApprove}><CheckCircle2 size={16} /> Approve task</button><button className="changes-action" onClick={() => onReview("CHANGES_REQUESTED")}>Request changes</button><button className="reject-action" onClick={() => onReview("REJECTED")}>Reject submission</button>{!canApprove && <span className="approval-hint">Link evidence to every required criterion and run a fresh check before approval.</span>}</> : <span className="approval-hint">This report is historical. Run a fresh check before making a review decision.</span> : <div className="decision-record"><strong>{task.status === "VERIFIED" ? "Approved by human reviewer" : "Rejected by human reviewer"}</strong><span>{task.review?.comment || "No comment"}</span></div>}</div></section>}
      {task.review && <section className="panel review-history"><div className="eyebrow">LAST HUMAN DECISION</div><strong>{task.review.decision.replaceAll("_", " ")}</strong><p>{task.review.comment || "No reviewer comment."}</p><span>{new Date(task.review.at).toLocaleString()} · Demo reviewer</span></section>}</aside></div></>;
}

function ResultCard({ result, evidence }: { result: DemoCriterionResult; evidence: Evidence[] }) {
  return <div className={`result-card result-${result.status.toLowerCase()}`}><div className="result-header"><span className="result-status"><span />{result.status.replaceAll("_", " ")}</span><span className="result-mode">DEMO CHECK · NO AI</span></div><p>{result.explanation}</p>{result.evidenceIds.length > 0 && <div className="result-evidence">Evidence: {result.evidenceIds.map((id) => evidence.find((item) => item.id === id)?.name ?? "Unknown evidence").join(", ")}</div>}<div className="result-action">Next: {result.suggestedAction}</div></div>;
}

function ActivityView({ items, onOpen }: { items: (Event & { taskTitle: string })[]; onOpen: (title: string) => void }) {
  return <><div className="page-heading"><div><div className="eyebrow">AUDIT HISTORY</div><h1>Activity</h1><p>Chronological events recorded in this browser demo.</p></div></div><section className="panel full-panel"><div className="activity-list full-activity-list">{items.map((item) => <ActivityRow key={item.id} item={item} onClick={() => onOpen(item.taskTitle)} />)}</div></section></>;
}

function SettingsView({ onReset }: { onReset: () => void }) {
  return <><div className="page-heading"><div><div className="eyebrow">WORKSPACE</div><h1>Settings & status</h1><p>Current integrations are reported from local configuration only.</p></div></div><div className="settings-grid"><section className="panel settings-panel"><div className="panel-heading"><div><h2>Runtime configuration</h2><p>Service connection state</p></div></div><IntegrationRow icon={<DatabaseIcon />} label="PostgreSQL database" status="Not configured" detail="Add DATABASE_URL and generate the Prisma client." /><IntegrationRow icon={<ShieldCheck size={17} />} label="Supabase Storage" status="Not configured" detail="Evidence file contents are not uploaded in demo mode." /><IntegrationRow icon={<Sparkles size={17} />} label="AI verification" status="Not configured" detail="Only deterministic evidence-link checks are available in demo mode." /></section><section className="panel settings-panel"><div className="panel-heading"><div><h2>Demo mode</h2><p>Safe exploration in this browser</p></div><span className="mode-pill"><span /> ACTIVE</span></div><p className="settings-description">Tasks, criteria, evidence metadata, assessments and review events are stored in this browser’s local storage. They are not private server data and do not sync between devices. Never add sensitive or confidential files.</p><div className="settings-divider" /><div className="settings-fact"><span>Verification method</span><strong>Deterministic evidence-link check</strong></div><div className="settings-fact"><span>File handling</span><strong>Metadata only · max 10 MB per selected file</strong></div><div className="settings-fact"><span>Human review</span><strong>Explicit demo reviewer action</strong></div><button className="secondary-button reset-button" onClick={onReset}>Reset sample workspace</button></section></div><section className="panel release-gate"><div className="release-icon"><AlertCircle size={19} /></div><div><strong>Not ready for public multi-user deployment</strong><p>Authentication, database persistence, private object storage and server-side upload validation must be configured before handling real users or evidence.</p></div></section></>;
}

function DatabaseIcon() { return <FolderKanban size={17} />; }
function IntegrationRow({ icon, label, status, detail }: { icon: React.ReactNode; label: string; status: string; detail: string }) { return <div className="integration-row"><div className="integration-icon">{icon}</div><div className="integration-copy"><strong>{label}</strong><span>{detail}</span></div><span className="connection-state"><i />{status}</span></div>; }
function EmptyState({ title, detail }: { title: string; detail: string }) { return <div className="empty-state"><div className="empty-icon"><FileCheck2 size={19} /></div><strong>{title}</strong><span>{detail}</span></div>; }
function Modal({ title, subtitle, children, onClose }: { title: string; subtitle: string; children: React.ReactNode; onClose: () => void }) { return <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div className="modal-header"><div><h2 id="modal-title">{title}</h2><p>{subtitle}</p></div><button className="icon-button" onClick={onClose} aria-label="Close dialog"><X size={18} /></button></div>{children}</section></div>; }
function relativeTime(value: string) { return new Date(value).toISOString().slice(0, 16).replace("T", " · ") + " UTC"; }
function formatBytes(bytes: number) { if (!bytes) return "0 B"; const units = ["B", "KB", "MB", "GB"]; const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024))); return `${(bytes / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`; }
