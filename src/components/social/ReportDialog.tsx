"use client";

import { useState } from "react";
import { api } from "./api";
import type { ReportReason } from "@/lib/social/types";

const REASONS: { value: ReportReason; label: string; hint?: string }[] = [
  { value: "untagged_spoiler", label: "Untagged spoiler" },
  { value: "spam", label: "Spam or scam" },
  { value: "harassment", label: "Harassment or bullying" },
  { value: "hate", label: "Hate speech" },
  { value: "sexual_content", label: "Sexual content" },
  { value: "violence", label: "Violence or threats" },
  { value: "self_harm", label: "Self-harm or suicide", hint: "If someone is in immediate danger, contact local emergency services." },
  { value: "minor_safety", label: "A child may be at risk", hint: "These reports are reviewed first." },
  { value: "impersonation", label: "Impersonation" },
  { value: "illegal", label: "Illegal content" },
  { value: "other", label: "Something else" },
];

interface Props {
  targetType: "post" | "profile" | "collab_list" | "guild" | "message";
  targetId: string;
  targetLabel: string;
  onClose: () => void;
}

export function ReportDialog({ targetType, targetId, targetLabel, onClose }: Props) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState("");
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [state, setState] = useState<"form" | "sending" | "done">("form");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!reason) return;
    setState("sending");
    setError(null);
    try {
      const res = await api<{ message: string }>("/api/social/reports", {
        body: { targetType, targetId, reason, details: details || undefined, alsoBlock: targetType !== "guild" && alsoBlock },
      });
      setMessage(res.message);
      setState("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send the report.");
      setState("form");
    }
  }

  const hint = REASONS.find((r) => r.value === reason)?.hint;

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center px-4" style={{ backgroundColor: "rgba(0,0,0,0.6)" }} role="dialog" aria-modal="true" aria-labelledby="report-title" onClick={onClose}>
      <div className="card w-full max-w-md p-6" onClick={(e) => e.stopPropagation()}>
        {state === "done" ? (
          <div className="space-y-4">
            <h2 id="report-title" className="text-lg font-bold">Report sent</h2>
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>{message}</p>
            <div className="flex justify-end"><button className="btn btn-primary" onClick={onClose}>Done</button></div>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <div>
              <p className="eyebrow mb-1">Report</p>
              <h2 id="report-title" className="text-lg font-bold">What&apos;s wrong with {targetLabel}?</h2>
            </div>
            <fieldset className="grid gap-1.5 max-h-72 overflow-y-auto pr-1">
              <legend className="sr-only">Reason</legend>
              {REASONS.map((r) => (
                <label key={r.value} className="flex items-center gap-2.5 px-3 py-2 rounded-lg cursor-pointer text-sm"
                  style={{ backgroundColor: reason === r.value ? "var(--accent-dim)" : "var(--surface-2)", border: `1px solid ${reason === r.value ? "var(--accent-dim-border)" : "var(--border)"}` }}>
                  <input type="radio" name="reason" value={r.value} checked={reason === r.value} onChange={() => setReason(r.value)} />
                  {r.label}
                </label>
              ))}
            </fieldset>
            {hint && <p className="text-xs" style={{ color: "var(--warning)" }}>{hint}</p>}
            <textarea
              value={details}
              onChange={(e) => setDetails(e.target.value.slice(0, 2000))}
              placeholder="Anything else moderators should know? (optional)"
              rows={3}
              className="w-full px-3 py-2 text-sm rounded-lg resize-none"
              style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }}
            />
            {targetType !== "guild" && (
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input type="checkbox" checked={alsoBlock} onChange={(e) => setAlsoBlock(e.target.checked)} />
                Also block this account
              </label>
            )}
            {error && <p className="text-sm" style={{ color: "var(--destructive)" }}>{error}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={!reason || state === "sending"}>{state === "sending" ? "Sending…" : "Send report"}</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
