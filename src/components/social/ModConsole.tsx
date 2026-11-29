"use client";

import { useCallback, useEffect, useState } from "react";
import { Clock, ShieldAlert } from "lucide-react";
import { api, timeAgo } from "./api";

interface QueueItem {
  id: string; target_type: string; target_id: string; priority: number; status: string; report_count: number; top_reason: string;
  auto_signals: Record<string, unknown>; sla_due_at: string; created_at: string; overdue: boolean; ownerUsername: string | null;
  preview: string | null; targetState: string | null;
}
interface CaseDetail {
  case: QueueItem & { target_owner_id: string | null };
  reports: { id: string; reason: string; details: string | null; snapshot: Record<string, unknown>; created_at: string }[];
  actions: { id: string; action: string; reason_code: string; note: string | null; created_at: string }[];
  ownerHistory: { id: string; action: string; reason_code: string; created_at: string }[];
  owner: { username: string; account_state: string; is_teen: boolean; created_at: string } | null;
  trust: { level: number; strikes: number; spam_score: number; restrictions: string[] } | null;
  currentPost: { body: string; state: string } | null;
}

const PRIORITY = ["P0 critical", "P1 high", "P2", "P3"];
const PRIORITY_COLOR = ["var(--destructive)", "var(--accent)", "var(--accent-2)", "var(--text-muted)"];
const ACTIONS = [
  ["dismiss", "Dismiss (no violation)"], ["label_spoiler", "Label as spoiler"], ["mark_sensitive", "Mark sensitive"],
  ["limit_reach", "Limit reach"], ["remove_content", "Remove content"], ["warn", "Warn (strike)"], ["restrict", "Restrict account"],
  ["suspend_temp", "Suspend (temporary)"], ["suspend_perm", "Suspend (permanent)"], ["escalate_legal", "Escalate (legal / NCMEC)"], ["restore", "Restore"],
] as const;

export function ModConsole() {
  const [tab, setTab] = useState<"open" | "closed" | "appeals">("open");
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (tab === "appeals") return;
    try {
      const r = await api<{ items: QueueItem[] }>(`/api/mod/queue?status=${tab}`);
      setQueue(r.items);
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn't load the queue."); }
  }, [tab]);
  useEffect(() => { void load(); }, [load]);

  if (error) return <div className="card p-6 text-sm">{error}</div>;

  return (
    <div className="space-y-4">
      <div className="flex gap-1" role="tablist">
        {(["open", "closed", "appeals"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => { setTab(t); setSelected(null); }} className="px-3 py-1.5 rounded-lg text-sm font-medium capitalize cursor-pointer"
            style={{ backgroundColor: tab === t ? "var(--surface-2)" : "transparent", color: tab === t ? "var(--text)" : "var(--text-muted)" }}>{t}</button>
        ))}
      </div>
      {tab === "appeals" ? <Appeals /> : (
        <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-4">
          <ul className="space-y-2">
            {queue.length === 0 && <li className="card p-6 text-sm text-center" style={{ color: "var(--text-muted)" }}>Queue is clear.</li>}
            {queue.map((c) => (
              <li key={c.id}>
                <button onClick={() => setSelected(c.id)} className="card w-full text-left p-3 space-y-1 cursor-pointer" style={{ borderColor: selected === c.id ? "var(--accent-dim-border)" : undefined }}>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-semibold" style={{ color: PRIORITY_COLOR[c.priority] }}>{PRIORITY[c.priority]}</span>
                    <span style={{ color: "var(--text-muted)" }}>{c.top_reason.replace(/_/g, " ")} · {c.target_type} · {c.report_count} report{c.report_count === 1 ? "" : "s"}</span>
                    {c.overdue && <span className="ml-auto flex items-center gap-1" style={{ color: "var(--destructive)" }}><Clock size={12} /> overdue</span>}
                  </div>
                  {c.preview && <p className="text-sm truncate">{c.preview}</p>}
                  <p className="text-xs" style={{ color: "var(--text-muted)" }}>@{c.ownerUsername ?? "?"} · {timeAgo(c.created_at)} · {c.status}{c.targetState ? ` · post ${c.targetState}` : ""}</p>
                </button>
              </li>
            ))}
          </ul>
          {selected && <CasePanel id={selected} onDone={() => { setSelected(null); void load(); }} />}
        </div>
      )}
    </div>
  );
}

function CasePanel({ id, onDone }: { id: string; onDone: () => void }) {
  const [d, setD] = useState<CaseDetail | null>(null);
  const [action, setAction] = useState("dismiss");
  const [reasonCode, setReasonCode] = useState("");
  const [note, setNote] = useState("");
  const [hours, setHours] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setD(null); api<CaseDetail>(`/api/mod/cases/${id}`).then(setD).catch((e) => setError(e.message)); }, [id]);
  if (error) return <div className="card p-4 text-sm" style={{ color: "var(--destructive)" }}>{error}</div>;
  if (!d) return <div className="card p-4 text-sm" style={{ color: "var(--text-muted)" }}>Loading case…</div>;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api(`/api/mod/cases/${id}/actions`, { body: { action, reasonCode: reasonCode || d!.case.top_reason, note: note || undefined, durationHours: hours ? Number(hours) : undefined } });
      onDone();
    } catch (err) { setError(err instanceof Error ? err.message : "Action failed."); }
  }

  return (
    <div className="card p-4 space-y-4 text-sm lg:sticky lg:top-4 self-start max-h-[85vh] overflow-y-auto">
      <div className="flex items-center gap-2">
        <ShieldAlert size={16} style={{ color: PRIORITY_COLOR[d.case.priority] }} />
        <p className="font-semibold">{PRIORITY[d.case.priority]} · {d.case.top_reason.replace(/_/g, " ")}</p>
        <span className="ml-auto text-xs" style={{ color: "var(--text-muted)" }}>SLA {new Date(d.case.sla_due_at).toLocaleString()}</span>
      </div>
      {d.owner && (
        <div className="rounded-lg p-3" style={{ backgroundColor: "var(--surface-2)" }}>
          <p><span className="font-medium">@{d.owner.username}</span> · {d.owner.account_state}{d.owner.is_teen ? " · under 18" : ""} · joined {new Date(d.owner.created_at).toLocaleDateString()}</p>
          {d.trust && <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>Trust L{d.trust.level} · {d.trust.strikes} active strikes · spam {d.trust.spam_score}{d.trust.restrictions.length ? ` · restricted: ${d.trust.restrictions.join(", ")}` : ""}</p>}
          {d.ownerHistory.length > 0 && <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>History: {d.ownerHistory.map((h) => h.action.replace(/_/g, " ")).join(", ")}</p>}
        </div>
      )}
      {d.currentPost && (
        <div>
          <p className="eyebrow mb-1">Current content ({d.currentPost.state})</p>
          <p className="whitespace-pre-wrap rounded-lg p-3" style={{ backgroundColor: "var(--surface-2)" }}>{d.currentPost.body || "[empty]"}</p>
        </div>
      )}
      {Object.keys(d.case.auto_signals ?? {}).length > 0 && <p className="text-xs" style={{ color: "var(--text-muted)" }}>Auto signals: {JSON.stringify(d.case.auto_signals)}</p>}
      <div>
        <p className="eyebrow mb-1">Reports</p>
        <ul className="space-y-2">
          {d.reports.map((r) => (
            <li key={r.id} className="rounded-lg p-2.5" style={{ border: "1px solid var(--border)" }}>
              <p className="text-xs"><span className="font-medium">{r.reason.replace(/_/g, " ")}</span> · {timeAgo(r.created_at)}</p>
              {r.details && <p className="text-xs mt-1">{r.details}</p>}
              <details className="mt-1"><summary className="text-xs cursor-pointer" style={{ color: "var(--text-muted)" }}>Snapshot at report time</summary>
                <pre className="text-[0.7rem] whitespace-pre-wrap mt-1">{JSON.stringify(r.snapshot, null, 2)}</pre>
              </details>
            </li>
          ))}
          {d.reports.length === 0 && <li className="text-xs" style={{ color: "var(--text-muted)" }}>Opened automatically.</li>}
        </ul>
      </div>
      {d.actions.length > 0 && <p className="text-xs" style={{ color: "var(--text-muted)" }}>Prior actions on this case: {d.actions.map((a) => a.action).join(", ")}</p>}
      <form onSubmit={submit} className="space-y-2 pt-2" style={{ borderTop: "1px solid var(--border)" }}>
        <select value={action} onChange={(e) => setAction(e.target.value)} className="w-full rounded-lg px-2.5 py-2" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} aria-label="Action">
          {ACTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <input value={reasonCode} onChange={(e) => setReasonCode(e.target.value)} placeholder={`Reason code (default: ${d.case.top_reason})`} className="w-full rounded-lg px-2.5 py-2" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} />
        {(action === "restrict" || action === "suspend_temp") && <input type="number" min={1} value={hours} onChange={(e) => setHours(e.target.value)} placeholder={action === "restrict" ? "Hours (default 24)" : "Hours (default 168)"} className="w-full rounded-lg px-2.5 py-2" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} />}
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Internal note" className="w-full rounded-lg px-2.5 py-2" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} />
        {action === "escalate_legal" && <p className="text-xs" style={{ color: "var(--warning)" }}>Content stays hidden. Follow the legal runbook (e.g. NCMEC CyberTipline for suspected child sexual abuse material) — do not download or share the content.</p>}
        {error && <p className="text-xs" style={{ color: "var(--destructive)" }}>{error}</p>}
        <button className="btn btn-primary w-full">Apply</button>
      </form>
    </div>
  );
}

function Appeals() {
  const [items, setItems] = useState<{ id: string; body: string; created_at: string; mod_actions: { action: string; reason_code: string } | null }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = () => api<{ items: typeof items }>("/api/mod/appeals").then((r) => setItems(r.items)).catch((e) => setError(e.message));
  useEffect(() => { void load(); }, []);
  async function decide(appealId: string, decision: "upheld" | "overturned") {
    try { await api("/api/mod/appeals", { body: { appealId, decision } }); void load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Failed."); }
  }
  return (
    <div className="space-y-2">
      {error && <p className="text-sm" style={{ color: "var(--destructive)" }}>{error}</p>}
      {items.length === 0 && <p className="card p-6 text-sm text-center" style={{ color: "var(--text-muted)" }}>No open appeals.</p>}
      {items.map((a) => (
        <div key={a.id} className="card p-3 text-sm space-y-2">
          <p className="text-xs" style={{ color: "var(--text-muted)" }}>Appeal of <span className="font-medium">{a.mod_actions?.action.replace(/_/g, " ")}</span> ({a.mod_actions?.reason_code}) · {timeAgo(a.created_at)}</p>
          <p className="whitespace-pre-wrap">{a.body}</p>
          <div className="flex gap-2">
            <button className="btn btn-primary !py-1 text-xs" onClick={() => decide(a.id, "overturned")}>Overturn &amp; restore</button>
            <button className="btn btn-ghost !py-1 text-xs" onClick={() => decide(a.id, "upheld")}>Uphold</button>
          </div>
        </div>
      ))}
    </div>
  );
}
