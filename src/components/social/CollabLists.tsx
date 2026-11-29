"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Check, Link2, Plus, ThumbsDown, ThumbsUp, Trash2, Users } from "lucide-react";
import type { MediaLite, ProfileLite } from "@/lib/social/types";
import { createClient } from "@/lib/supabase/client";
import { api } from "./api";
import { MediaPicker } from "./Composer";
import { ReportDialog } from "./ReportDialog";

const KIND_LABEL: Record<string, string> = { curated: "Curated", ranked: "Ranked by votes", watch_party: "Watch party", backlog: "Group backlog" };

// ─── Index: my lists + create ───────────────────────────────────────────────

export function CollabIndex() {
  const [lists, setLists] = useState<{ id: string; title: string; kind: string; itemCount: number; role: string; invited: boolean; updated_at: string }[] | null>(null);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState("curated");
  const [visibility, setVisibility] = useState("members");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { api<{ items: NonNullable<typeof lists> }>("/api/social/collab-lists").then((r) => setLists(r.items)).catch((e) => setError(e.message)); }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    try {
      const r = await api<{ id: string }>("/api/social/collab-lists", { body: { title, kind, visibility } });
      window.location.href = `/lists/collab/${r.id}`;
    } catch (err) { setError(err instanceof Error ? err.message : "Couldn't create."); }
  }

  return (
    <div className="space-y-5">
      <form onSubmit={create} className="card p-4 space-y-3">
        <p className="font-semibold">New collaborative list</p>
        <input value={title} onChange={(e) => setTitle(e.target.value.slice(0, 120))} placeholder="e.g. Friday watch party, Best comfy anime" className="w-full px-3 py-2 text-sm rounded-lg" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} required aria-label="List title" />
        <div className="flex flex-wrap gap-2 items-center">
          <select value={kind} onChange={(e) => setKind(e.target.value)} className="text-sm rounded-lg px-2.5 py-1.5" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} aria-label="Kind">
            {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <select value={visibility} onChange={(e) => setVisibility(e.target.value)} className="text-sm rounded-lg px-2.5 py-1.5" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} aria-label="Visibility">
            <option value="members">Members only</option>
            <option value="followers">My followers</option>
            <option value="public">Public</option>
          </select>
          <button className="btn btn-primary ml-auto" disabled={!title.trim()}><Plus size={14} /> Create</button>
        </div>
        {error && <p className="text-sm" style={{ color: "var(--destructive)" }}>{error}</p>}
      </form>

      {lists && lists.length === 0 && <p className="text-sm" style={{ color: "var(--text-muted)" }}>You&apos;re not in any collaborative lists yet.</p>}
      <ul className="grid sm:grid-cols-2 gap-3">
        {lists?.map((l) => (
          <li key={l.id}>
            <Link href={`/lists/collab/${l.id}`} className="card card-hover p-4 block">
              <p className="font-semibold truncate">{l.title}</p>
              <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>{KIND_LABEL[l.kind]} · {l.itemCount} titles · {l.invited ? <span style={{ color: "var(--accent)" }}>Invited</span> : l.role}</p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ─── Detail ─────────────────────────────────────────────────────────────────

interface Member { role: string; state: string; user: ProfileLite }
interface Item { id: string; media: MediaLite; episodes: number | null; addedBy: string | null; note: string | null; state: string; targetUnit: number | null; targetDate: string | null; score: number; viewerVote: number }
interface Detail {
  list: { id: string; title: string; description: string; kind: string; visibility: string; joinPolicy: string; ownerId: string; inviteToken: string | null };
  viewerRole: string | null;
  viewerInvited: boolean;
  members: Member[];
  items: Item[];
  party?: Record<string, { members: { userId: string; progress: number; status: string | null }[]; groupLine: number }>;
}

const RANK: Record<string, number> = { viewer: 0, contributor: 1, editor: 2, owner: 3 };

export function CollabDetail({ listId, viewerId, token }: { listId: string; viewerId: string | null; token: string | null }) {
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [invite, setInvite] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);

  const load = useCallback(() => api<Detail>(`/api/social/collab-lists/${listId}`).then(setD).catch((e) => setError(e.message)), [listId]);
  useEffect(() => { void load(); }, [load]);

  // live updates when someone else edits
  useEffect(() => {
    const supabase = createClient();
    const ch = supabase.channel(`collab:${listId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "collab_list_events", filter: `list_id=eq.${listId}` }, () => void load())
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [listId, load]);

  if (error) return <div className="card p-6 text-sm" style={{ color: "var(--text-muted)" }}>{error}</div>;
  if (!d) return <p className="text-sm" style={{ color: "var(--text-muted)" }}>Loading…</p>;

  const role = d.viewerRole;
  const can = (min: string) => !!role && RANK[role] >= RANK[min];
  const accepted = d.items.filter((i) => i.state === "accepted");
  const suggested = d.items.filter((i) => i.state === "suggested");
  const memberMap = new Map(d.members.map((m) => [m.user.id, m.user]));

  async function run(fn: () => Promise<unknown>, msg?: string) {
    try { await fn(); if (msg) setNotice(msg); await load(); } catch (e) { setNotice(e instanceof Error ? e.message : "Something went wrong."); }
  }
  const move = (idx: number, dir: -1 | 1) => {
    const list = accepted;
    const target = idx + dir;
    if (target < 0 || target >= list.length) return;
    const body = dir === -1
      ? { afterItemId: list[target - 1]?.id, beforeItemId: list[target].id }
      : { afterItemId: list[target].id, beforeItemId: list[target + 1]?.id };
    void run(() => api(`/api/social/collab-lists/${listId}/items/${list[idx].id}`, { method: "PATCH", body }));
  };
  async function inviteByUsername(e: React.FormEvent) {
    e.preventDefault();
    const supabase = createClient();
    const { data } = await supabase.from("profiles").select("id").eq("username", invite.trim().replace(/^@/, "")).maybeSingle();
    if (!data) { setNotice("No account with that username."); return; }
    const r = await api<{ results: { invited: boolean }[] }>(`/api/social/collab-lists/${listId}/members`, { body: { userIds: [data.id] } });
    setNotice(r.results[0]?.invited ? `Invited @${invite.replace(/^@/, "")}.` : "They aren't accepting invites from you.");
    setInvite("");
    void load();
  }

  return (
    <div className="space-y-5">
      <header className="space-y-2">
        <p className="eyebrow">{KIND_LABEL[d.list.kind]} · {d.list.visibility === "members" ? "Members only" : d.list.visibility === "followers" ? "Followers" : "Public"}</p>
        <h1 className="text-2xl font-bold">{d.list.title}</h1>
        {d.list.description && <p className="text-sm" style={{ color: "var(--text-muted)" }}>{d.list.description}</p>}
        <div className="flex items-center gap-2 flex-wrap">
          <span className="flex items-center gap-1 text-xs" style={{ color: "var(--text-muted)" }}><Users size={13} /> {d.members.filter((m) => m.state === "active").length} members</span>
          {!role && viewerId && (d.viewerInvited || d.list.joinPolicy === "open" || token) && (
            <button className="btn btn-primary !py-1.5" onClick={() => run(() => api(`/api/social/collab-lists/${listId}/join`, { body: { token } }), "Joined!")}>
              {d.viewerInvited ? "Accept invite" : "Join list"}
            </button>
          )}
          {d.list.inviteToken && (
            <button className="btn btn-ghost !py-1.5 text-xs" onClick={() => { navigator.clipboard?.writeText(`${location.origin}/lists/collab/${listId}?token=${d.list.inviteToken}`); setNotice("Invite link copied."); }}>
              <Link2 size={13} /> Copy invite link
            </button>
          )}
          {role === "owner" && d.list.joinPolicy !== "link" && (
            <button className="btn btn-ghost !py-1.5 text-xs" onClick={() => run(() => api(`/api/social/collab-lists/${listId}`, { method: "PATCH", body: { joinPolicy: "link" } }), "Invite link enabled.")}>Enable invite link</button>
          )}
          {role && role !== "owner" && (
            <button className="btn btn-ghost !py-1.5 text-xs" onClick={() => run(async () => { await api(`/api/social/collab-lists/${listId}/members?userId=${viewerId}`, { method: "DELETE" }); window.location.href = "/lists/collab"; })}>Leave</button>
          )}
          {viewerId && viewerId !== d.list.ownerId && <button className="text-xs hover:underline ml-auto cursor-pointer" style={{ color: "var(--text-muted)" }} onClick={() => setReporting(true)}>Report</button>}
        </div>
        {notice && <p className="text-xs" role="status" style={{ color: "var(--text-muted)" }}>{notice}</p>}
      </header>

      {can("contributor") && (
        <div>
          {adding ? (
            <MediaPicker onClose={() => setAdding(false)} onPick={(m) => { setAdding(false); void run(() => api(`/api/social/collab-lists/${listId}/items`, { body: { media: { mediaType: m.mediaType, malId: m.malId } } }), can("editor") || d.list.kind === "ranked" || d.list.kind === "backlog" ? `Added ${m.title}.` : `Suggested ${m.title} — an editor will review it.`); }} />
          ) : (
            <button className="btn btn-secondary" onClick={() => setAdding(true)}><Plus size={14} /> {can("editor") || d.list.kind === "ranked" || d.list.kind === "backlog" ? "Add a title" : "Suggest a title"}</button>
          )}
        </div>
      )}

      <ol className="space-y-2">
        {accepted.map((it, idx) => {
          const party = d.party?.[it.id];
          return (
            <li key={it.id} className="card p-3 flex gap-3">
              <span className="w-6 text-center font-mono-nums text-sm pt-1" style={{ color: "var(--text-muted)" }}>{idx + 1}</span>
              <Link href={`/${it.media.mediaType}/${it.media.malId}`} className="relative w-12 h-16 rounded overflow-hidden shrink-0" style={{ backgroundColor: "var(--surface-2)" }}>
                {it.media.imageUrl && <Image src={it.media.imageUrl} alt="" fill sizes="48px" className="object-cover" unoptimized />}
              </Link>
              <div className="flex-1 min-w-0 space-y-1">
                <Link href={`/${it.media.mediaType}/${it.media.malId}`} className="font-semibold text-sm hover:underline block truncate">{it.media.title}</Link>
                {it.note && <p className="text-xs" style={{ color: "var(--text-muted)" }}>{it.note}</p>}
                {d.list.kind === "watch_party" && (
                  <WatchPartyRow item={it} party={party} memberMap={memberMap} canEdit={can("editor")} onSave={(body) => run(() => api(`/api/social/collab-lists/${listId}/items/${it.id}`, { method: "PATCH", body }))} />
                )}
              </div>
              <div className="flex flex-col items-end gap-1 shrink-0">
                {can("contributor") && (d.list.kind === "ranked" || d.list.kind === "backlog") && (
                  <div className="flex items-center gap-1">
                    <button aria-label="Upvote" aria-pressed={it.viewerVote === 1} className="p-1 rounded hover:bg-[var(--surface-2)] cursor-pointer" style={{ color: it.viewerVote === 1 ? "var(--accent)" : "var(--text-muted)" }}
                      onClick={() => run(() => api(`/api/social/collab-lists/${listId}/items/${it.id}/vote`, { method: "PUT", body: { value: it.viewerVote === 1 ? 0 : 1 } }))}><ThumbsUp size={14} /></button>
                    <span className="font-mono-nums text-xs w-5 text-center">{it.score}</span>
                    <button aria-label="Downvote" aria-pressed={it.viewerVote === -1} className="p-1 rounded hover:bg-[var(--surface-2)] cursor-pointer" style={{ color: it.viewerVote === -1 ? "var(--accent)" : "var(--text-muted)" }}
                      onClick={() => run(() => api(`/api/social/collab-lists/${listId}/items/${it.id}/vote`, { method: "PUT", body: { value: it.viewerVote === -1 ? 0 : -1 } }))}><ThumbsDown size={14} /></button>
                  </div>
                )}
                {can("editor") && d.list.kind !== "ranked" && (
                  <div className="flex">
                    <button aria-label="Move up" className="p-1 rounded hover:bg-[var(--surface-2)] cursor-pointer disabled:opacity-30" disabled={idx === 0} onClick={() => move(idx, -1)}><ArrowUp size={14} /></button>
                    <button aria-label="Move down" className="p-1 rounded hover:bg-[var(--surface-2)] cursor-pointer disabled:opacity-30" disabled={idx === accepted.length - 1} onClick={() => move(idx, 1)}><ArrowDown size={14} /></button>
                  </div>
                )}
                {can("editor") && <button aria-label={`Remove ${it.media.title}`} className="p-1 rounded hover:bg-[var(--surface-2)] cursor-pointer" style={{ color: "var(--text-muted)" }} onClick={() => run(() => api(`/api/social/collab-lists/${listId}/items/${it.id}`, { method: "DELETE" }))}><Trash2 size={14} /></button>}
              </div>
            </li>
          );
        })}
      </ol>
      {accepted.length === 0 && <p className="text-sm" style={{ color: "var(--text-muted)" }}>No titles yet.</p>}

      {suggested.length > 0 && (
        <section className="space-y-2">
          <h2 className="eyebrow">Suggestions</h2>
          {suggested.map((it) => (
            <div key={it.id} className="card p-3 flex items-center gap-3 text-sm">
              <span className="flex-1 truncate">{it.media.title} <span className="text-xs" style={{ color: "var(--text-muted)" }}>suggested by {memberMap.get(it.addedBy ?? "")?.username ?? "someone"}</span></span>
              {can("editor") && <button className="btn btn-primary !py-1 !px-2.5 text-xs" onClick={() => run(() => api(`/api/social/collab-lists/${listId}/items/${it.id}`, { method: "PATCH", body: { state: "accepted" } }))}><Check size={12} /> Accept</button>}
              {(can("editor") || it.addedBy === viewerId) && <button className="btn btn-ghost !py-1 !px-2.5 text-xs" onClick={() => run(() => api(`/api/social/collab-lists/${listId}/items/${it.id}`, { method: "DELETE" }))}>{can("editor") ? "Decline" : "Withdraw"}</button>}
            </div>
          ))}
        </section>
      )}

      <section className="space-y-2">
        <h2 className="eyebrow">Members</h2>
        <ul className="flex flex-wrap gap-2">
          {d.members.map((m) => (
            <li key={m.user.id} className="flex items-center gap-1.5 text-xs pl-2.5 pr-1.5 py-1 rounded-full" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)", opacity: m.state === "invited" ? 0.6 : 1 }}>
              <Link href={`/profile/${encodeURIComponent(m.user.username)}`} className="hover:underline">@{m.user.username}</Link>
              <span style={{ color: "var(--text-muted)" }}>{m.state === "invited" ? "invited" : m.role}</span>
              {role === "owner" && m.role !== "owner" && m.state === "active" && (
                <select value={m.role} onChange={(e) => run(() => api(`/api/social/collab-lists/${listId}/members`, { method: "PATCH", body: { userId: m.user.id, role: e.target.value } }))} className="rounded px-1 py-0.5 text-[0.7rem]" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }} aria-label={`Role for ${m.user.username}`}>
                  <option value="editor">editor</option><option value="contributor">contributor</option><option value="viewer">viewer</option>
                </select>
              )}
            </li>
          ))}
        </ul>
        {can("editor") && (
          <form onSubmit={inviteByUsername} className="flex gap-2 max-w-sm">
            <input value={invite} onChange={(e) => setInvite(e.target.value)} placeholder="Invite by @username" className="flex-1 px-3 py-1.5 text-sm rounded-lg" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} aria-label="Username to invite" />
            <button className="btn btn-secondary !py-1.5" disabled={!invite.trim()}>Invite</button>
          </form>
        )}
      </section>

      {role === "owner" && (
        <button className="text-xs hover:underline cursor-pointer" style={{ color: "var(--destructive)" }} onClick={() => run(async () => { await api(`/api/social/collab-lists/${listId}`, { method: "DELETE" }); window.location.href = "/lists/collab"; })}>Delete list</button>
      )}
      {reporting && <ReportDialog targetType="collab_list" targetId={listId} targetLabel="this list" onClose={() => setReporting(false)} />}
    </div>
  );
}

function WatchPartyRow({ item, party, memberMap, canEdit, onSave }: {
  item: Item; party?: { members: { userId: string; progress: number; status: string | null }[]; groupLine: number };
  memberMap: Map<string, ProfileLite>; canEdit: boolean; onSave: (body: Record<string, unknown>) => void;
}) {
  const [unit, setUnit] = useState(item.targetUnit?.toString() ?? "");
  const [date, setDate] = useState(item.targetDate ?? "");
  const word = item.media.mediaType === "manga" ? "ch" : "ep";
  return (
    <div className="space-y-1.5 text-xs">
      <div className="flex items-center gap-2 flex-wrap" style={{ color: "var(--text-muted)" }}>
        {item.targetUnit ? <span>Goal: through {word} {item.targetUnit}{item.targetDate ? ` by ${new Date(item.targetDate).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}</span> : <span>No goal set</span>}
        {party && <span>· Spoiler line: {word} {party.groupLine} (slowest member)</span>}
      </div>
      {party && (
        <div className="flex flex-wrap gap-1.5">
          {party.members.map((m) => {
            const u = memberMap.get(m.userId);
            const pct = item.episodes ? Math.min(100, Math.round((m.progress / item.episodes) * 100)) : null;
            return (
              <span key={m.userId} className="px-1.5 py-0.5 rounded font-mono-nums" style={{ backgroundColor: "var(--surface-2)", color: item.targetUnit && m.progress >= item.targetUnit ? "var(--success)" : "var(--text)" }} title={m.status ?? "not on list"}>
                @{u?.username ?? "?"} {m.progress}{item.episodes ? `/${item.episodes}` : ""}{pct === 100 ? " · done" : ""}
              </span>
            );
          })}
        </div>
      )}
      {canEdit && (
        <div className="flex items-center gap-1.5">
          <input type="number" min={1} value={unit} onChange={(e) => setUnit(e.target.value)} placeholder={word} className="w-16 rounded px-1.5 py-0.5" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} aria-label="Goal unit" />
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="rounded px-1.5 py-0.5" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} aria-label="Goal date" />
          <button className="btn btn-ghost !py-0.5 !px-2 text-xs" onClick={() => onSave({ targetUnit: unit ? Number(unit) : null, targetDate: date || null })}>Set goal</button>
        </div>
      )}
    </div>
  );
}
