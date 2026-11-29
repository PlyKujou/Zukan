"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Ban, Ellipsis, Flag, ListPlus, VolumeX } from "lucide-react";
import type { MediaLite } from "@/lib/social/types";
import { api } from "./api";
import { ReportDialog } from "./ReportDialog";

interface Compat {
  score: number; confidence: number; sharedCount: number; label: string | null;
  topShared: MediaLite[]; disagreement: { media: MediaLite | null; you: number | null; them: number | null } | null;
}

/** "87% · Kindred" chip with an expandable breakdown. Renders nothing when unavailable. */
export function CompatChip({ userId }: { userId: string }) {
  const [c, setC] = useState<Compat | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { api<Compat>(`/api/social/compat/${userId}`).then(setC).catch(() => setC(null)); }, [userId]);
  if (!c || c.confidence < 0.15) return null;
  return (
    <div className="relative inline-block">
      <button onClick={() => setOpen((o) => !o)} className="px-2.5 py-1 rounded-full text-xs font-semibold font-mono-nums cursor-pointer"
        style={{ backgroundColor: "var(--accent-2-dim)", color: "var(--accent-2)", border: "1px solid rgba(255,178,87,0.3)" }} aria-expanded={open}>
        {c.score}% match{c.label ? ` · ${c.label}` : ""}
      </button>
      {open && (
        <div className="absolute z-30 mt-2 w-72 card p-4 text-sm space-y-3 shadow-xl">
          <p style={{ color: "var(--text-muted)" }}>Based on {c.sharedCount} titles you&apos;ve both rated{c.confidence < 0.3 ? " — rate more to sharpen this." : "."}</p>
          {c.topShared.length > 0 && (
            <div>
              <p className="eyebrow mb-1.5">You both loved</p>
              <div className="flex gap-1.5">
                {c.topShared.map((m) => (
                  <Link key={m.malId} href={`/${m.mediaType}/${m.malId}`} title={m.title} className="relative w-10 h-14 rounded overflow-hidden" style={{ backgroundColor: "var(--surface-2)" }}>
                    {m.imageUrl && <Image src={m.imageUrl} alt={m.title} fill sizes="40px" className="object-cover" unoptimized />}
                  </Link>
                ))}
              </div>
            </div>
          )}
          {c.disagreement?.media && (
            <p className="text-xs"><span className="eyebrow block mb-1">Biggest disagreement</span>
              <Link href={`/${c.disagreement.media.mediaType}/${c.disagreement.media.malId}`} className="font-semibold hover:underline">{c.disagreement.media.title}</Link> — you {c.disagreement.you}/10, them {c.disagreement.them}/10
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** Follow button that understands follow requests (private accounts). */
export function FollowControl({ targetUserId, initial, viewerId }: { targetUserId: string; initial: "none" | "pending" | "accepted"; viewerId: string | null }) {
  const [status, setStatus] = useState(initial);
  const [busy, setBusy] = useState(false);
  async function toggle() {
    if (!viewerId) { window.location.href = "/login"; return; }
    setBusy(true);
    try {
      const r = await api<{ status: "none" | "pending" | "accepted" }>(`/api/social/follows/${targetUserId}`, { method: status === "none" ? "POST" : "DELETE" });
      setStatus(r.status);
    } finally {
      setBusy(false);
    }
  }
  return (
    <button onClick={toggle} disabled={busy} className={status === "none" ? "btn btn-primary" : "btn btn-ghost"}>
      {busy ? "…" : status === "accepted" ? "Following" : status === "pending" ? "Requested" : "Follow"}
    </button>
  );
}

/** Opens a conversation (the server decides whether it's allowed / a request). */
export function MessageButton({ userId, viewerId }: { userId: string; viewerId: string | null }) {
  if (!viewerId || viewerId === userId) return null;
  return <Link href={`/messages?to=${userId}`} className="btn btn-secondary">Message</Link>;
}

/** ⋯ menu on someone else's profile: recommend, mute, block, report. */
export function ProfileSafetyMenu({ userId, username, viewerId }: { userId: string; username: string; viewerId: string | null }) {
  const [open, setOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [recommending, setRecommending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  if (!viewerId || viewerId === userId) return null;

  async function run(fn: () => Promise<unknown>, msg: string) {
    setOpen(false);
    try { await fn(); setNotice(msg); } catch (e) { setNotice(e instanceof Error ? e.message : "Something went wrong."); }
  }

  return (
    <div className="relative inline-block" ref={ref}>
      <button className="btn btn-ghost !px-2.5" onClick={() => setOpen((o) => !o)} aria-label="More options" aria-expanded={open}><Ellipsis size={16} /></button>
      {open && (
        <div className="absolute right-0 mt-1 w-56 rounded-xl py-1 z-30 shadow-xl text-sm" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }} role="menu">
          <Item icon={<ListPlus size={14} />} onClick={() => { setRecommending(true); setOpen(false); }}>Recommend a title</Item>
          <Item icon={<VolumeX size={14} />} onClick={() => run(() => api(`/api/social/mutes/${userId}`, { method: "PUT", body: {} }), `Muted @${username}.`)}>Mute @{username}</Item>
          <Item icon={<Ban size={14} />} danger onClick={() => run(async () => { await api(`/api/social/blocks/${userId}`, { method: "PUT" }); window.location.reload(); }, `Blocked @${username}.`)}>Block @{username}</Item>
          <Item icon={<Flag size={14} />} danger onClick={() => { setReporting(true); setOpen(false); }}>Report @{username}</Item>
        </div>
      )}
      {notice && <p className="absolute right-0 mt-1 text-xs whitespace-nowrap" style={{ color: "var(--text-muted)" }} role="status">{notice}</p>}
      {reporting && <ReportDialog targetType="profile" targetId={userId} targetLabel={`@${username}`} onClose={() => setReporting(false)} />}
      {recommending && <RecommendDialog toUserId={userId} username={username} onClose={(msg) => { setRecommending(false); if (msg) setNotice(msg); }} />}
    </div>
  );
}

function Item({ icon, children, onClick, danger }: { icon: React.ReactNode; children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button role="menuitem" onClick={onClick} className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-[var(--surface-2)] cursor-pointer" style={{ color: danger ? "var(--destructive)" : "var(--text)" }}>
      {icon}{children}
    </button>
  );
}

interface Hit { mal_id: number; title: string; title_english: string | null; images: { jpg: { image_url: string } } }

function RecommendDialog({ toUserId, username, onClose }: { toUserId: string; username: string; onClose: (msg?: string) => void }) {
  const [q, setQ] = useState("");
  const [type, setType] = useState<"anime" | "manga">("anime");
  const [hits, setHits] = useState<Hit[]>([]);
  const [pick, setPick] = useState<Hit | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return; }
    const t = setTimeout(async () => {
      const r = await fetch(`/api/media/search?q=${encodeURIComponent(q.trim())}&type=${type}`).then((x) => x.json()).catch(() => ({ data: [] }));
      setHits((r.data ?? []).slice(0, 6));
    }, 300);
    return () => clearTimeout(t);
  }, [q, type]);
  async function send() {
    if (!pick) return;
    try {
      await api("/api/social/direct-recs", { body: { toUserId, media: { mediaType: type, malId: pick.mal_id }, note: note || undefined } });
      onClose(`Sent ${pick.title_english || pick.title} to @${username}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send.");
    }
  }
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center px-4" style={{ backgroundColor: "rgba(0,0,0,0.6)" }} role="dialog" aria-modal="true" onClick={() => onClose()}>
      <div className="card w-full max-w-md p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold">Recommend to @{username}</h2>
        {pick ? (
          <div className="flex items-center gap-2 text-sm"><span className="font-semibold flex-1">{pick.title_english || pick.title}</span><button className="text-xs hover:underline" onClick={() => setPick(null)}>Change</button></div>
        ) : (
          <>
            <div className="flex gap-2">
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a title…" className="flex-1 px-3 py-2 text-sm rounded-lg" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} />
              <select value={type} onChange={(e) => setType(e.target.value as "anime")} className="text-xs rounded-lg px-2" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }}><option value="anime">Anime</option><option value="manga">Manga</option></select>
            </div>
            <ul className="max-h-56 overflow-y-auto">
              {hits.map((h) => (
                <li key={h.mal_id}><button className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-left text-sm hover:bg-[var(--surface-2)] cursor-pointer" onClick={() => setPick(h)}>
                  {h.images.jpg.image_url && <Image src={h.images.jpg.image_url} alt="" width={22} height={32} className="rounded-sm object-cover" style={{ width: 22, height: 32 }} unoptimized />}
                  <span className="truncate">{h.title_english || h.title}</span>
                </button></li>
              ))}
            </ul>
          </>
        )}
        <textarea value={note} onChange={(e) => setNote(e.target.value.slice(0, 500))} placeholder="Why they'd love it (optional)" rows={2} className="w-full px-3 py-2 text-sm rounded-lg resize-none" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} />
        {error && <p className="text-sm" style={{ color: "var(--destructive)" }}>{error}</p>}
        <div className="flex justify-end gap-2"><button className="btn btn-ghost" onClick={() => onClose()}>Cancel</button><button className="btn btn-primary" disabled={!pick} onClick={send}>Send</button></div>
      </div>
    </div>
  );
}
