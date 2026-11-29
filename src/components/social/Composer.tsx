"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { ChartColumn, Plus, Tag, TriangleAlert, X } from "lucide-react";
import type { MediaLite, PostView } from "@/lib/social/types";
import { api } from "./api";

interface Props {
  viewerId: string | null;
  parentId?: string;
  guildId?: string;
  defaultMedia?: MediaLite;
  placeholder?: string;
  autoFocus?: boolean;
  onPosted?: (post: PostView, state: string) => void;
  onCancel?: () => void;
}

const MAX = 5000;

export function Composer({ viewerId, parentId, guildId, defaultMedia, placeholder, autoFocus, onPosted, onCancel }: Props) {
  const [body, setBody] = useState("");
  const [media, setMedia] = useState<MediaLite[]>(defaultMedia ? [defaultMedia] : []);
  const [spoilerOn, setSpoilerOn] = useState(false);
  const [spoilerKey, setSpoilerKey] = useState<string>(defaultMedia ? `${defaultMedia.mediaType}:${defaultMedia.malId}` : "");
  const [spoilerUnit, setSpoilerUnit] = useState("");
  const [cwOn, setCwOn] = useState(false);
  const [cw, setCw] = useState("");
  const [audience, setAudience] = useState<"public" | "followers">("public");
  const [replyPolicy, setReplyPolicy] = useState<"everyone" | "following" | "mutuals" | "nobody">("everyone");
  const [pollOn, setPollOn] = useState(false);
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState<string[]>(["", ""]);
  const [hours, setHours] = useState(24);
  const [tagging, setTagging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  if (!viewerId) {
    return (
      <div className="card p-4 text-sm flex items-center justify-between gap-3">
        <span style={{ color: "var(--text-muted)" }}>Join the conversation.</span>
        <a href="/login" className="btn btn-primary">Log in</a>
      </div>
    );
  }

  const isReply = !!parentId;
  const spoilerTarget = media.find((m) => `${m.mediaType}:${m.malId}` === spoilerKey) ?? media[0];
  const unitWord = spoilerTarget?.mediaType === "manga" ? "chapter" : "episode";
  const canSend = !sending && (pollOn ? question.trim() && options.filter((o) => o.trim()).length >= 2 : body.trim().length > 0) && body.length <= MAX;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSend) return;
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api<{ post: PostView; state: string }>("/api/social/posts", {
        body: {
          kind: pollOn ? "poll" : "text",
          body,
          parentId,
          guildId,
          audience: guildId ? "guild" : audience,
          replyPolicy,
          mediaTags: media.map((m) => ({ mediaType: m.mediaType, malId: m.malId })),
          spoiler: spoilerOn && spoilerTarget
            ? { mediaType: spoilerTarget.mediaType, malId: spoilerTarget.malId, unit: spoilerUnit ? Number(spoilerUnit) : undefined }
            : null,
          contentWarning: cwOn && cw.trim() ? cw.trim() : undefined,
          poll: pollOn ? { question, options: options.filter((o) => o.trim()).map((label) => ({ label })), closesInHours: hours } : undefined,
        },
      });
      setBody(""); setPollOn(false); setQuestion(""); setOptions(["", ""]); setCw(""); setCwOn(false); setSpoilerOn(false); setSpoilerUnit("");
      if (!defaultMedia) setMedia([]);
      if (res.state === "pending_review") setNotice("Posted — it's being reviewed before others can see it.");
      onPosted?.(res.post, res.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't post.");
    } finally {
      setSending(false);
    }
  }

  return (
    <form onSubmit={submit} className={`card ${isReply ? "p-3" : "p-4"} space-y-3`}>
      {pollOn ? (
        <div className="space-y-2">
          <input value={question} onChange={(e) => setQuestion(e.target.value.slice(0, 300))} placeholder="Ask a question…" className="w-full px-3 py-2 text-sm rounded-lg font-medium" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} aria-label="Poll question" autoFocus />
          {options.map((o, i) => (
            <div key={i} className="flex gap-2">
              <input value={o} onChange={(e) => setOptions(options.map((x, j) => (j === i ? e.target.value.slice(0, 100) : x)))} placeholder={`Option ${i + 1}`} className="flex-1 px-3 py-1.5 text-sm rounded-lg" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} aria-label={`Option ${i + 1}`} />
              {options.length > 2 && <button type="button" onClick={() => setOptions(options.filter((_, j) => j !== i))} className="btn btn-ghost !px-2" aria-label="Remove option"><X size={14} /></button>}
            </div>
          ))}
          <div className="flex items-center gap-2 text-xs">
            {options.length < 6 && <button type="button" onClick={() => setOptions([...options, ""])} className="btn btn-ghost !py-1 !px-2 text-xs"><Plus size={12} /> Option</button>}
            <label className="ml-auto flex items-center gap-1.5" style={{ color: "var(--text-muted)" }}>
              Closes in
              <select value={hours} onChange={(e) => setHours(Number(e.target.value))} className="rounded px-1.5 py-1" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }}>
                {[1, 6, 24, 72, 168, 336].map((h) => <option key={h} value={h}>{h < 24 ? `${h}h` : `${h / 24}d`}</option>)}
              </select>
            </label>
          </div>
          <textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="Add context (optional)" rows={2} className="w-full px-3 py-2 text-sm rounded-lg resize-none" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} />
        </div>
      ) : (
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder={placeholder ?? (isReply ? "Write a reply…" : "What are you watching? Use ||spoiler|| or ||ep12: spoiler|| to hide spoilers.")}
          rows={isReply ? 2 : 3}
          autoFocus={autoFocus}
          className="w-full bg-transparent text-[0.95rem] resize-none focus:outline-none"
          aria-label={isReply ? "Reply" : "New post"}
        />
      )}

      {media.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {media.map((m) => (
            <span key={`${m.mediaType}:${m.malId}`} className="flex items-center gap-1.5 pl-1 pr-1 py-1 rounded-md text-xs" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }}>
              {m.imageUrl && <Image src={m.imageUrl} alt="" width={16} height={22} className="rounded-sm object-cover" style={{ width: 16, height: 22 }} unoptimized />}
              <span className="truncate max-w-[12rem]">{m.title}</span>
              {!(defaultMedia && defaultMedia.malId === m.malId) && (
                <button type="button" onClick={() => setMedia(media.filter((x) => x !== m))} aria-label={`Remove ${m.title}`} className="p-0.5 rounded hover:bg-[var(--border)]"><X size={12} /></button>
              )}
            </span>
          ))}
        </div>
      )}

      {tagging && <MediaPicker onPick={(m) => { if (!media.some((x) => x.malId === m.malId && x.mediaType === m.mediaType) && media.length < 4) setMedia([...media, m]); if (!spoilerKey) setSpoilerKey(`${m.mediaType}:${m.malId}`); setTagging(false); }} onClose={() => setTagging(false)} />}

      {spoilerOn && (
        <div className="flex flex-wrap items-center gap-2 text-xs rounded-lg px-3 py-2" style={{ backgroundColor: "var(--surface-2)" }}>
          <TriangleAlert size={14} style={{ color: "var(--warning)" }} />
          {media.length === 0 ? (
            <span style={{ color: "var(--text-muted)" }}>Tag the title this spoils first.</span>
          ) : (
            <>
              <span>Spoils</span>
              <select value={spoilerKey} onChange={(e) => setSpoilerKey(e.target.value)} className="rounded px-1.5 py-1 max-w-[12rem]" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }}>
                {media.map((m) => <option key={`${m.mediaType}:${m.malId}`} value={`${m.mediaType}:${m.malId}`}>{m.title}</option>)}
              </select>
              <span>up to {unitWord}</span>
              <input type="number" min={1} value={spoilerUnit} onChange={(e) => setSpoilerUnit(e.target.value)} placeholder="all" className="w-16 rounded px-1.5 py-1" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }} aria-label={`Spoils up to ${unitWord}`} />
              <span style={{ color: "var(--text-muted)" }}>Hidden from people who haven&apos;t reached it.</span>
            </>
          )}
        </div>
      )}
      {cwOn && (
        <input value={cw} onChange={(e) => setCw(e.target.value.slice(0, 100))} placeholder="Content warning (e.g. gore, flashing lights)" className="w-full px-3 py-1.5 text-xs rounded-lg" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} aria-label="Content warning" />
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        <ToolButton active={tagging || media.length > 0} onClick={() => setTagging((t) => !t)} label="Tag a title" icon={<Tag size={15} />} />
        <ToolButton active={spoilerOn} onClick={() => setSpoilerOn((s) => !s)} label="Spoiler" icon={<TriangleAlert size={15} />} text="Spoiler" />
        <ToolButton active={cwOn} onClick={() => setCwOn((s) => !s)} label="Content warning" text="CW" />
        {!isReply && <ToolButton active={pollOn} onClick={() => setPollOn((p) => !p)} label="Poll" icon={<ChartColumn size={15} />} />}
        {!isReply && !guildId && (
          <select value={audience} onChange={(e) => setAudience(e.target.value as "public")} className="text-xs rounded-lg px-2 py-1.5" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} aria-label="Who can see this">
            <option value="public">Everyone</option>
            <option value="followers">Followers</option>
          </select>
        )}
        {!isReply && (
          <select value={replyPolicy} onChange={(e) => setReplyPolicy(e.target.value as "everyone")} className="text-xs rounded-lg px-2 py-1.5" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} aria-label="Who can reply">
            <option value="everyone">Anyone can reply</option>
            <option value="following">People I follow</option>
            <option value="mutuals">Mutuals</option>
            <option value="nobody">No replies</option>
          </select>
        )}
        <span className="ml-auto text-xs font-mono-nums" style={{ color: body.length > MAX ? "var(--destructive)" : "var(--text-muted)" }}>
          {body.length > MAX * 0.8 ? `${body.length}/${MAX}` : ""}
        </span>
        {onCancel && <button type="button" className="btn btn-ghost !py-1.5" onClick={onCancel}>Cancel</button>}
        <button type="submit" className="btn btn-primary !py-1.5" disabled={!canSend}>{sending ? "Posting…" : isReply ? "Reply" : "Post"}</button>
      </div>
      {error && <p className="text-sm" style={{ color: "var(--destructive)" }} role="alert">{error}</p>}
      {notice && <p className="text-sm" style={{ color: "var(--warning)" }} role="status">{notice}</p>}
    </form>
  );
}

function ToolButton({ active, onClick, label, icon, text }: { active: boolean; onClick: () => void; label: string; icon?: React.ReactNode; text?: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} aria-label={label} title={label}
      className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors"
      style={{ backgroundColor: active ? "var(--accent-dim)" : "var(--surface-2)", color: active ? "var(--accent)" : "var(--text-muted)", border: `1px solid ${active ? "var(--accent-dim-border)" : "var(--border)"}` }}>
      {icon}{text}
    </button>
  );
}

interface SearchHit { mal_id: number; mediaType: "anime" | "manga"; title: string; title_english: string | null; images: { jpg: { image_url: string } }; year: number | null }

export function MediaPicker({ onPick, onClose }: { onPick: (m: MediaLite) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [type, setType] = useState<"anime" | "manga">("anime");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (q.trim().length < 2) { setHits([]); return; }
    timer.current = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/media/search?q=${encodeURIComponent(q.trim())}&type=${type}`);
        const json = await res.json();
        setHits((json.data ?? []).slice(0, 8));
      } catch {
        setHits([]);
      } finally {
        setLoading(false);
      }
    }, 300);
  }, [q, type]);

  return (
    <div className="rounded-lg p-2 space-y-2" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }}>
      <div className="flex gap-2">
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${type}…`} className="flex-1 px-2.5 py-1.5 text-sm rounded-md" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }} aria-label="Search titles" onKeyDown={(e) => e.key === "Escape" && onClose()} />
        <select value={type} onChange={(e) => setType(e.target.value as "anime")} className="text-xs rounded-md px-2" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }} aria-label="Type">
          <option value="anime">Anime</option>
          <option value="manga">Manga</option>
        </select>
        <button type="button" className="btn btn-ghost !px-2" onClick={onClose} aria-label="Close"><X size={14} /></button>
      </div>
      {loading && <p className="text-xs px-1" style={{ color: "var(--text-muted)" }}>Searching…</p>}
      <ul className="max-h-60 overflow-y-auto">
        {hits.map((h) => (
          <li key={h.mal_id}>
            <button type="button" className="w-full flex items-center gap-2 px-1.5 py-1.5 rounded-md text-left text-sm hover:bg-[var(--surface)] cursor-pointer"
              onClick={() => onPick({ mediaType: type, malId: h.mal_id, title: h.title_english || h.title, imageUrl: h.images.jpg.image_url })}>
              {h.images.jpg.image_url && <Image src={h.images.jpg.image_url} alt="" width={24} height={34} className="rounded-sm object-cover" style={{ width: 24, height: 34 }} unoptimized />}
              <span className="flex-1 truncate">{h.title_english || h.title}</span>
              {h.year && <span className="text-xs font-mono-nums" style={{ color: "var(--text-muted)" }}>{h.year}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
