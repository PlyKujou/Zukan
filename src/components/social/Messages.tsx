"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, BellOff, Flag, LoaderCircle, Send, ShieldAlert, Trash2 } from "lucide-react";
import type { ProfileLite } from "@/lib/social/types";
import { createClient } from "@/lib/supabase/client";
import { api, timeAgo } from "./api";
import { ReportDialog } from "./ReportDialog";

interface ConvRow { id: string; state: string; muted: boolean; other: ProfileLite; lastMessage: { body: string; mine: boolean; at: string } | null; unread: boolean }
interface Msg { id: string; body: string; state: string; mine: boolean; createdAt: string }
interface Conv { id: string; state: string; muted: boolean; other: ProfileLite | null; otherState: string | null; canSend: boolean; safetyNotice: boolean; messages: Msg[]; nextBefore: string | null }

function Avatar({ p, size = 36 }: { p: ProfileLite; size?: number }) {
  return p.avatarUrl
    ? <Image src={p.avatarUrl} alt="" width={size} height={size} className="rounded-full object-cover shrink-0" style={{ width: size, height: size }} unoptimized />
    : <span className="rounded-full shrink-0 flex items-center justify-center text-sm font-bold" style={{ width: size, height: size, backgroundColor: "var(--surface-2)", color: "var(--accent)" }}>{p.username[0]?.toUpperCase()}</span>;
}

export function MessagesApp({ viewerId, initialConversation, newTo }: { viewerId: string; initialConversation: string | null; newTo: ProfileLite | null }) {
  const [tab, setTab] = useState<"inbox" | "requests">("inbox");
  const [lists, setLists] = useState<{ inbox: ConvRow[]; requests: ConvRow[] } | null>(null);
  const [active, setActive] = useState<string | null>(initialConversation);
  const [composeTo, setComposeTo] = useState<ProfileLite | null>(newTo);

  const loadLists = useCallback(() => api<{ inbox: ConvRow[]; requests: ConvRow[] }>("/api/social/conversations").then(setLists).catch(() => setLists({ inbox: [], requests: [] })), []);
  useEffect(() => { void loadLists(); }, [loadLists]);

  // refresh the list whenever anything changes in my memberships
  useEffect(() => {
    const supabase = createClient();
    const ch = supabase.channel(`dm-list:${viewerId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "conversation_members", filter: `user_id=eq.${viewerId}` }, () => void loadLists())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, () => void loadLists())
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [viewerId, loadLists]);

  const rows = lists ? lists[tab] : [];
  const showThread = !!active || !!composeTo;

  return (
    <div className="grid md:grid-cols-[300px_minmax(0,1fr)] gap-4 h-[calc(100vh-8rem)]">
      <aside className={`card flex flex-col overflow-hidden ${showThread ? "hidden md:flex" : "flex"}`}>
        <div className="flex gap-1 p-2" role="tablist" style={{ borderBottom: "1px solid var(--border)" }}>
          {(["inbox", "requests"] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className="flex-1 px-3 py-1.5 rounded-lg text-sm font-medium cursor-pointer"
              style={{ backgroundColor: tab === t ? "var(--surface-2)" : "transparent", color: tab === t ? "var(--text)" : "var(--text-muted)" }}>
              {t === "inbox" ? "Inbox" : `Requests${lists?.requests.length ? ` (${lists.requests.length})` : ""}`}
            </button>
          ))}
        </div>
        <ul className="flex-1 overflow-y-auto">
          {!lists && <li className="p-4 flex justify-center"><LoaderCircle className="animate-spin" size={18} /></li>}
          {lists && rows.length === 0 && (
            <li className="p-6 text-sm text-center" style={{ color: "var(--text-muted)" }}>
              {tab === "inbox" ? "No conversations yet. Message someone from their profile." : "No message requests."}
            </li>
          )}
          {rows.map((c) => (
            <li key={c.id}>
              <button onClick={() => { setActive(c.id); setComposeTo(null); }} className="w-full flex items-center gap-3 px-3 py-3 text-left cursor-pointer hover:bg-[var(--surface-2)]"
                style={{ backgroundColor: active === c.id ? "var(--surface-2)" : undefined }}>
                <Avatar p={c.other} />
                <span className="flex-1 min-w-0">
                  <span className="flex items-center gap-1.5">
                    <span className={`text-sm truncate ${c.unread ? "font-bold" : "font-medium"}`}>{c.other.displayName || c.other.username}</span>
                    {c.muted && <BellOff size={12} style={{ color: "var(--text-muted)" }} aria-label="Muted" />}
                    {c.lastMessage && <span className="ml-auto text-xs font-mono-nums shrink-0" style={{ color: "var(--text-muted)" }}>{timeAgo(c.lastMessage.at)}</span>}
                  </span>
                  <span className="block text-xs truncate" style={{ color: c.unread ? "var(--text)" : "var(--text-muted)" }}>
                    {c.lastMessage ? `${c.lastMessage.mine ? "You: " : ""}${c.lastMessage.body}` : "No messages"}
                  </span>
                </span>
                {c.unread && <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: "var(--accent)" }} aria-label="Unread" />}
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <section className={`card flex flex-col overflow-hidden ${showThread ? "flex" : "hidden md:flex"}`}>
        {composeTo ? (
          <NewConversation to={composeTo} onBack={() => setComposeTo(null)} onStarted={(id) => { setComposeTo(null); setActive(id); void loadLists(); }} />
        ) : active ? (
          <Thread key={active} id={active} onBack={() => setActive(null)} onChanged={loadLists} />
        ) : (
          <div className="flex-1 flex items-center justify-center text-sm" style={{ color: "var(--text-muted)" }}>Select a conversation</div>
        )}
      </section>
    </div>
  );
}

function SafetyBanner() {
  return (
    <div className="mx-3 mt-3 rounded-lg px-3 py-2 text-xs flex gap-2" style={{ backgroundColor: "var(--accent-2-dim)", color: "var(--text)" }} role="note">
      <ShieldAlert size={16} className="shrink-0" style={{ color: "var(--accent-2)" }} />
      <span>Stay safe: never share your address, school, phone number or other accounts, and never send photos to people you don&apos;t know in real life. If anyone asks you to keep secrets or makes you uncomfortable, block and report them — we&apos;ll review it fast.</span>
    </div>
  );
}

function NewConversation({ to, onBack, onStarted }: { to: ProfileLite; onBack: () => void; onStarted: (id: string) => void }) {
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  async function send(e: React.FormEvent) {
    e.preventDefault();
    setSending(true); setError(null);
    try {
      const r = await api<{ conversationId: string }>("/api/social/conversations", { body: { toUserId: to.id, body } });
      onStarted(r.conversationId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send.");
      setSending(false);
    }
  }
  return (
    <>
      <header className="flex items-center gap-3 px-3 py-2.5" style={{ borderBottom: "1px solid var(--border)" }}>
        <button className="md:hidden p-1" onClick={onBack} aria-label="Back"><ArrowLeft size={18} /></button>
        <Avatar p={to} size={32} />
        <span className="font-semibold text-sm">New message to {to.displayName || to.username}</span>
      </header>
      <div className="flex-1" />
      <form onSubmit={send} className="p-3 space-y-2" style={{ borderTop: "1px solid var(--border)" }}>
        {error && <p className="text-sm" style={{ color: "var(--destructive)" }} role="alert">{error}</p>}
        <div className="flex gap-2">
          <textarea value={body} onChange={(e) => setBody(e.target.value.slice(0, 2000))} rows={2} placeholder="Write a message…" className="flex-1 px-3 py-2 text-sm rounded-lg resize-none" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} aria-label="Message" autoFocus />
          <button className="btn btn-primary self-end" disabled={!body.trim() || sending} aria-label="Send"><Send size={15} /></button>
        </div>
        <p className="text-xs" style={{ color: "var(--text-muted)" }}>If they don&apos;t follow you, this arrives as a request and you can send one message until they accept.</p>
      </form>
    </>
  );
}

function Thread({ id, onBack, onChanged }: { id: string; onBack: () => void; onChanged: () => void }) {
  const [c, setC] = useState<Conv | null>(null);
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [reporting, setReporting] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try { setC(await api<Conv>(`/api/social/conversations/${id}`)); }
    catch (e) { setError(e instanceof Error ? e.message : "Couldn't load."); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [c?.messages.length]);

  useEffect(() => {
    const supabase = createClient();
    const ch = supabase.channel(`dm:${id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "messages", filter: `conversation_id=eq.${id}` }, () => void load())
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [id, load]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    setSending(true); setError(null);
    try {
      await api(`/api/social/conversations/${id}/messages`, { body: { body } });
      setBody("");
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send.");
    } finally {
      setSending(false);
    }
  }
  async function act(action: "accept" | "decline" | "leave" | "mute" | "unmute") {
    await api(`/api/social/conversations/${id}`, { method: "PATCH", body: { action } });
    if (action === "decline" || action === "leave") { onChanged(); onBack(); return; }
    await load(); onChanged();
  }
  async function block() {
    if (!c?.other) return;
    await api(`/api/social/blocks/${c.other.id}`, { method: "PUT" });
    onChanged(); onBack();
  }

  if (error && !c) return <div className="p-6 text-sm" style={{ color: "var(--text-muted)" }}>{error}</div>;
  if (!c) return <div className="flex-1 flex items-center justify-center"><LoaderCircle className="animate-spin" size={18} /></div>;

  return (
    <>
      <header className="flex items-center gap-3 px-3 py-2.5" style={{ borderBottom: "1px solid var(--border)" }}>
        <button className="md:hidden p-1" onClick={onBack} aria-label="Back"><ArrowLeft size={18} /></button>
        {c.other && <Link href={`/profile/${encodeURIComponent(c.other.username)}`} className="flex items-center gap-2 min-w-0"><Avatar p={c.other} size={32} /><span className="font-semibold text-sm truncate">{c.other.displayName || c.other.username}</span></Link>}
        <div className="ml-auto flex items-center gap-1">
          <button className="btn btn-ghost !py-1 !px-2 text-xs" onClick={() => act(c.muted ? "unmute" : "mute")}>{c.muted ? "Unmute" : "Mute"}</button>
          <button className="btn btn-ghost !py-1 !px-2 text-xs" onClick={block} style={{ color: "var(--destructive)" }}>Block</button>
          <button className="btn btn-ghost !py-1 !px-2 text-xs" onClick={() => act("leave")}>Leave</button>
        </div>
      </header>
      {c.safetyNotice && <SafetyBanner />}
      {c.state === "request" && (
        <div className="mx-3 mt-3 rounded-lg p-3 text-sm space-y-2" style={{ backgroundColor: "var(--surface-2)" }}>
          <p><span className="font-semibold">{c.other?.displayName || c.other?.username}</span> wants to message you. They won&apos;t know you&apos;ve seen this unless you reply.</p>
          <div className="flex gap-2">
            <button className="btn btn-primary !py-1 text-xs" onClick={() => act("accept")}>Accept</button>
            <button className="btn btn-ghost !py-1 text-xs" onClick={() => act("decline")}>Decline</button>
            <button className="btn btn-ghost !py-1 text-xs" style={{ color: "var(--destructive)" }} onClick={block}>Block</button>
          </div>
        </div>
      )}
      <ol className="flex-1 overflow-y-auto p-3 space-y-2" aria-live="polite">
        {c.messages.map((m) => (
          <li key={m.id} className={`flex group ${m.mine ? "justify-end" : "justify-start"}`}>
            <div className="max-w-[80%]">
              <div className="rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap break-words"
                style={m.mine ? { backgroundColor: "var(--accent)", color: "var(--on-accent)" } : { backgroundColor: "var(--surface-2)" }}>
                {m.state === "deleted" ? <em style={{ opacity: 0.7 }}>Message unsent</em> : m.body}
              </div>
              <div className={`flex items-center gap-2 mt-0.5 text-[0.68rem] ${m.mine ? "justify-end" : ""}`} style={{ color: "var(--text-muted)" }}>
                <span className="font-mono-nums">{timeAgo(m.createdAt)}</span>
                {m.state === "pending_review" && <span style={{ color: "var(--warning)" }}>Not delivered — held for safety review</span>}
                {m.mine && m.state !== "deleted" && <button className="opacity-0 group-hover:opacity-100 focus:opacity-100 cursor-pointer" aria-label="Unsend" onClick={async () => { await api(`/api/social/messages/${m.id}`, { method: "DELETE" }); void load(); }}><Trash2 size={11} /></button>}
                {!m.mine && m.state === "sent" && <button className="opacity-0 group-hover:opacity-100 focus:opacity-100 cursor-pointer" aria-label="Report message" onClick={() => setReporting(m.id)}><Flag size={11} /></button>}
              </div>
            </div>
          </li>
        ))}
        <div ref={bottom} />
      </ol>
      <form onSubmit={send} className="p-3" style={{ borderTop: "1px solid var(--border)" }}>
        {error && <p className="text-sm mb-2" style={{ color: "var(--destructive)" }} role="alert">{error}</p>}
        {c.canSend ? (
          <div className="flex gap-2">
            <textarea value={body} onChange={(e) => setBody(e.target.value.slice(0, 2000))}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(e); } }}
              rows={1} placeholder="Message…" className="flex-1 px-3 py-2 text-sm rounded-lg resize-none" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} aria-label="Message" />
            <button className="btn btn-primary" disabled={!body.trim() || sending} aria-label="Send"><Send size={15} /></button>
          </div>
        ) : (
          <p className="text-xs text-center" style={{ color: "var(--text-muted)" }}>
            {c.otherState === "request" ? "Waiting for them to accept your request." : "You can't send messages in this conversation."}
          </p>
        )}
      </form>
      {reporting && <ReportDialog targetType="message" targetId={reporting} targetLabel="this message" onClose={() => setReporting(null)} />}
    </>
  );
}
