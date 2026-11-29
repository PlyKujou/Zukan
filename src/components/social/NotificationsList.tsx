"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Bell, Gavel, ListPlus, LoaderCircle, MessageCircle, Repeat2, Smile, UserCheck, UserPlus, Users } from "lucide-react";
import type { MediaLite, NotificationView, ProfileLite } from "@/lib/social/types";
import { api, timeAgo } from "./api";

type Filter = "all" | "mentions" | "follows" | "recs";

const ICONS: Record<string, React.ReactNode> = {
  reply: <MessageCircle size={16} />, mention: <MessageCircle size={16} />, reaction: <Smile size={16} />,
  follow: <UserPlus size={16} />, follow_request: <UserPlus size={16} />, follow_accepted: <UserCheck size={16} />,
  repost: <Repeat2 size={16} />, poll_closed: <Bell size={16} />, direct_rec: <ListPlus size={16} />,
  direct_rec_added: <ListPlus size={16} />, collab_invite: <Users size={16} />, collab_item: <Users size={16} />,
  mod_action: <Gavel size={16} />, report_outcome: <Gavel size={16} />,
  message: <MessageCircle size={16} />, message_request: <MessageCircle size={16} />,
};

function sentence(n: NotificationView): string {
  const first = n.actors[0] ? (n.actors[0].displayName || n.actors[0].username) : "Someone";
  const others = n.actorCount - 1;
  const who = others > 0 ? `${first} and ${others} other${others === 1 ? "" : "s"}` : first;
  switch (n.type) {
    case "reply": return `${who} replied to your post`;
    case "mention": return `${who} mentioned you`;
    case "reaction": return `${who} reacted to your post`;
    case "follow": return `${who} followed you`;
    case "follow_request": return `${who} asked to follow you`;
    case "follow_accepted": return `${who} accepted your follow request`;
    case "repost": return `${who} shared your post`;
    case "poll_closed": return "A poll you voted in has closed";
    case "direct_rec": return `${who} recommended something to you`;
    case "direct_rec_added": return `${who} added your recommendation to their list`;
    case "collab_invite": return `${who} invited you to a collaborative list`;
    case "collab_item": return `${who} added to your collaborative list`;
    case "message": return `${who} sent you a message`;
    case "message_request": return `${who} sent you a message request`;
    case "mod_action": return "Moderation notice";
    case "report_outcome": return "Update on your report";
    default: return "New activity";
  }
}

export function NotificationsList() {
  const [filter, setFilter] = useState<Filter>("all");
  const [items, setItems] = useState<NotificationView[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (reset: boolean, c: string | null) => {
    setLoading(true);
    try {
      const r = await api<{ items: NotificationView[]; nextCursor: string | null }>(`/api/social/notifications?filter=${filter}${c && !reset ? `&cursor=${encodeURIComponent(c)}` : ""}`);
      setItems((prev) => (reset ? r.items : [...prev, ...r.items]));
      setCursor(r.nextCursor);
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void load(true, null);
    void api("/api/social/notifications", { body: { action: "seen" } }).then(() => window.dispatchEvent(new CustomEvent("zukan:notifications-seen"))).catch(() => {});
  }, [load]);

  async function markAllRead() {
    await api("/api/social/notifications", { body: { action: "read", all: true } });
    setItems((prev) => prev.map((n) => ({ ...n, read: true })));
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1 flex-wrap" role="tablist">
        {(["all", "mentions", "follows", "recs"] as Filter[]).map((f) => (
          <button key={f} role="tab" aria-selected={filter === f} onClick={() => setFilter(f)} className="px-3 py-1.5 rounded-lg text-sm font-medium cursor-pointer"
            style={{ backgroundColor: filter === f ? "var(--surface-2)" : "transparent", color: filter === f ? "var(--text)" : "var(--text-muted)" }}>
            {f === "all" ? "All" : f === "mentions" ? "Mentions & replies" : f === "follows" ? "Follows" : "Recommendations"}
          </button>
        ))}
        <button onClick={markAllRead} className="ml-auto text-xs hover:underline cursor-pointer" style={{ color: "var(--text-muted)" }}>Mark all read</button>
      </div>

      {filter === "recs" && <DirectRecsInbox />}

      <ul className="space-y-1.5">
        {items.map((n) => (
          <li key={n.id}>
            <Link href={n.href} onClick={() => !n.read && api("/api/social/notifications", { body: { action: "read", ids: [n.id] } }).catch(() => {})}
              className="flex items-start gap-3 card px-3.5 py-3 hover:border-[var(--accent-dim-border)]"
              style={{ backgroundColor: n.read ? "var(--surface)" : "var(--surface-2)" }}>
              <span className="mt-0.5" style={{ color: n.read ? "var(--text-muted)" : "var(--accent)" }} aria-hidden>{ICONS[n.type] ?? <Bell size={16} />}</span>
              <div className="flex-1 min-w-0">
                {n.actors.length > 0 && (
                  <div className="flex -space-x-1.5 mb-1">
                    {n.actors.slice(0, 3).map((a) => <MiniAvatar key={a.id} p={a} />)}
                  </div>
                )}
                <p className="text-sm">{sentence(n)}</p>
                {n.preview && <p className="text-xs mt-0.5 truncate" style={{ color: "var(--text-muted)" }}>{n.preview}</p>}
              </div>
              <span className="text-xs font-mono-nums shrink-0" style={{ color: "var(--text-muted)" }}>{timeAgo(n.updatedAt)}</span>
            </Link>
          </li>
        ))}
      </ul>
      {loading && <div className="flex justify-center py-4"><LoaderCircle className="animate-spin" size={18} style={{ color: "var(--text-muted)" }} /></div>}
      {!loading && items.length === 0 && filter !== "recs" && <div className="card p-8 text-center text-sm" style={{ color: "var(--text-muted)" }}>Nothing here yet.</div>}
      {cursor && !loading && <div className="flex justify-center"><button className="btn btn-ghost" onClick={() => load(false, cursor)}>Load more</button></div>}
    </div>
  );
}

function MiniAvatar({ p }: { p: ProfileLite }) {
  return p.avatarUrl
    ? <Image src={p.avatarUrl} alt="" width={22} height={22} className="rounded-full object-cover ring-2 ring-[var(--surface)]" style={{ width: 22, height: 22 }} unoptimized />
    : <span className="w-[22px] h-[22px] rounded-full flex items-center justify-center text-[0.6rem] font-bold ring-2 ring-[var(--surface)]" style={{ backgroundColor: "var(--surface-2)", color: "var(--accent)" }}>{p.username[0]?.toUpperCase()}</span>;
}

interface DirectRec { id: string; state: string; note: string | null; createdAt: string; person: ProfileLite; media: MediaLite }

function DirectRecsInbox() {
  const [items, setItems] = useState<DirectRec[] | null>(null);
  useEffect(() => { api<{ items: DirectRec[] }>("/api/social/direct-recs").then((r) => setItems(r.items)).catch(() => setItems([])); }, []);
  if (!items) return null;
  if (!items.length) return <div className="card p-6 text-center text-sm" style={{ color: "var(--text-muted)" }}>No recommendations yet.</div>;

  async function act(id: string, action: "add" | "dismiss") {
    const r = await api<{ state: string }>(`/api/social/direct-recs/${id}`, { method: "PATCH", body: { action } });
    setItems((prev) => prev!.map((x) => (x.id === id ? { ...x, state: r.state } : x)));
  }

  return (
    <ul className="space-y-2">
      {items.map((r) => (
        <li key={r.id} className="card p-3 flex gap-3 items-center">
          <Link href={`/${r.media.mediaType}/${r.media.malId}`} className="relative w-12 h-16 rounded overflow-hidden shrink-0" style={{ backgroundColor: "var(--surface-2)" }}>
            {r.media.imageUrl && <Image src={r.media.imageUrl} alt="" fill sizes="48px" className="object-cover" unoptimized />}
          </Link>
          <div className="flex-1 min-w-0">
            <p className="text-sm"><span className="font-semibold">{r.person.displayName || r.person.username}</span> recommends <Link href={`/${r.media.mediaType}/${r.media.malId}`} className="font-semibold hover:underline">{r.media.title}</Link></p>
            {r.note && <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>&ldquo;{r.note}&rdquo;</p>}
          </div>
          {r.state === "sent" ? (
            <div className="flex gap-1.5 shrink-0">
              <button className="btn btn-primary !py-1 !px-2.5 text-xs" onClick={() => act(r.id, "add")}>Add to list</button>
              <button className="btn btn-ghost !py-1 !px-2.5 text-xs" onClick={() => act(r.id, "dismiss")}>Dismiss</button>
            </div>
          ) : (
            <span className="text-xs" style={{ color: "var(--text-muted)" }}>{r.state === "added" ? "Added" : "Dismissed"}</span>
          )}
        </li>
      ))}
    </ul>
  );
}
