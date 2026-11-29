"use client";

import { useEffect, useState } from "react";
import { api, ClientApiError } from "./api";

/**
 * One-time date-of-birth prompt for accounts created before the age gate (or
 * via Google sign-in). Opens whenever an API call returns `age_required`.
 */
export function AgeGate() {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const onRequired = () => setOpen(true);
    window.addEventListener("zukan:age-required", onRequired);
    return () => window.removeEventListener("zukan:age-required", onRequired);
  }, []);

  if (!open) return null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api("/api/social/me/birthdate", { body: { birthDate: date } });
      setOpen(false);
    } catch (err) {
      if (err instanceof ClientApiError && err.code === "under_13") {
        window.location.href = "/";
        return;
      }
      setError(err instanceof Error ? err.message : "Couldn't save that.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center px-4" style={{ backgroundColor: "rgba(0,0,0,0.6)" }} role="dialog" aria-modal="true" aria-labelledby="agegate-title">
      <form onSubmit={save} className="card w-full max-w-sm p-6 space-y-4">
        <div>
          <p className="eyebrow mb-1">One quick thing</p>
          <h2 id="agegate-title" className="text-xl font-bold">Confirm your date of birth</h2>
          <p className="text-sm mt-2" style={{ color: "var(--text-muted)" }}>
            We use this to keep younger members safe. It&apos;s never shown on your profile.
          </p>
        </div>
        <input
          type="date"
          required
          value={date}
          max={new Date().toISOString().slice(0, 10)}
          onChange={(e) => setDate(e.target.value)}
          className="w-full px-3.5 py-2 text-sm rounded-lg"
          style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }}
          aria-label="Date of birth"
        />
        {error && <p className="text-sm" style={{ color: "var(--destructive)" }}>{error}</p>}
        <div className="flex gap-2 justify-end">
          <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>Later</button>
          <button type="submit" className="btn btn-primary" disabled={saving || !date}>{saving ? "Saving…" : "Continue"}</button>
        </div>
      </form>
    </div>
  );
}
