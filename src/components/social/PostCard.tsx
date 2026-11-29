"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  Ban, Bookmark, BookmarkCheck, Ellipsis, EyeOff, Flag, Flame, Frown, Heart, Info, Laugh, Link2, Lock, MessageCircle,
  MountainSnow, Pencil, Repeat2, Smile, ThumbsUp, Trash2, TriangleAlert, Users, VolumeX, Zap, type LucideIcon,
} from "lucide-react";
import type { PollView, PostView, ReactionKind } from "@/lib/social/types";
import { REACTIONS } from "@/lib/social/types";
import { api, timeAgo } from "./api";
import { RichText } from "./RichText";
import { ReportDialog } from "./ReportDialog";

export const REACTION_ICON: Record<ReactionKind, { Icon: LucideIcon; color: string }> = {
  like: { Icon: ThumbsUp, color: "#5eb0ff" },
  love: { Icon: Heart, color: "#ff5c8a" },
  laugh: { Icon: Laugh, color: "#ffb257" },
  wow: { Icon: Zap, color: "#c48bff" },
  sad: { Icon: Frown, color: "#9fb0c4" },
  fire: { Icon: Flame, color: "#ff4e2a" },
  peak: { Icon: MountainSnow, color: "#46d69a" },
};

export function ReactionIcon({ kind, size = 16 }: { kind: ReactionKind; size?: number }) {
  const { Icon, color } = REACTION_ICON[kind];
  return <Icon size={size} style={{ color }} aria-hidden />;
}
export const REACTION_LABEL: Record<ReactionKind, string> = {
  like: "Like", love: "Love", laugh: "Haha", wow: "Wow", sad: "Sad", fire: "Fire", peak: "Peak",
};

interface Props {
  post: PostView;
  viewerId: string | null;
  onReply?: (post: PostView) => void;
  onRemoved?: (id: string) => void;
  compact?: boolean;

}

function Avatar({ url, name, size = 36 }: { url: string | null; name: string; size?: number }) {
  return url ? (
    <Image src={url} alt="" width={size} height={size} className="rounded-full object-cover shrink-0" style={{ width: size, height: size }} unoptimized />
  ) : (
    <div className="rounded-full shrink-0 flex items-center justify-center text-sm font-bold" style={{ width: size, height: size, backgroundColor: "var(--surface-2)", color: "var(--accent)" }} aria-hidden>
      {name.slice(0, 1).toUpperCase()}
    </div>
  );
}

export function PostCard({ post: initial, viewerId, onReply, onRemoved, compact }: Props) {
  const [post, setPost] = useState(initial);
  const [revealed, setRevealed] = useState(!initial.spoiler.hidden && !initial.contentWarning);
  const [menu, setMenu] = useState(false);
  const [picker, setPicker] = useState(false);
  const [reporting, setReporting] = useState<null | "post" | "profile">(null);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);
  const [why, setWhy] = useState<string[] | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu && !picker) return;
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) { setMenu(false); setPicker(false); }
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu, picker]);

  if (hidden) {
    return notice ? (
      <div className="card px-4 py-3 text-sm" style={{ color: "var(--text-muted)" }}>{notice}</div>
    ) : null;
  }

  const name = post.author.displayName || post.author.username;
  const unavailable = post.state === "unavailable" || post.state === "deleted";
  const authorHref = `/profile/${encodeURIComponent(post.author.username)}`;

  async function react(kind: ReactionKind) {
    if (!viewerId) { window.location.href = "/login"; return; }
    setPicker(false);
    const prev = post;
    const removing = post.viewer.reaction === kind;
    // optimistic
    const counts = { ...post.counts.reactions };
    if (post.viewer.reaction) counts[post.viewer.reaction] = Math.max(0, (counts[post.viewer.reaction] ?? 1) - 1);
    if (!removing) counts[kind] = (counts[kind] ?? 0) + 1;
    setPost({ ...post, viewer: { ...post.viewer, reaction: removing ? null : kind }, counts: { ...post.counts, reactions: counts, reactionTotal: post.counts.reactionTotal + (removing ? -1 : post.viewer.reaction ? 0 : 1) } });
    try {
      const res = await api<{ viewerReaction: ReactionKind | null; reactions: Record<string, number>; reactionTotal: number }>(
        `/api/social/posts/${post.id}/reaction`, removing ? { method: "DELETE" } : { method: "PUT", body: { kind } });
      setPost((p) => ({ ...p, viewer: { ...p.viewer, reaction: res.viewerReaction }, counts: { ...p.counts, reactions: res.reactions, reactionTotal: res.reactionTotal } }));
    } catch (e) {
      setPost(prev);
      setNotice(e instanceof Error ? e.message : "Couldn't react.");
    }
  }

  async function toggleBookmark() {
    if (!viewerId) { window.location.href = "/login"; return; }
    const was = post.viewer.bookmarked;
    setPost({ ...post, viewer: { ...post.viewer, bookmarked: !was } });
    try {
      await api(`/api/social/posts/${post.id}/bookmark`, { method: was ? "DELETE" : "PUT", body: was ? undefined : {} });
    } catch (e) {
      setPost((p) => ({ ...p, viewer: { ...p.viewer, bookmarked: was } }));
      setNotice(e instanceof Error ? e.message : "Couldn't save.");
    }
  }

  async function repost() {
    if (!viewerId) { window.location.href = "/login"; return; }
    try {
      await api("/api/social/posts", { body: { kind: "repost", repostOfId: post.id, body: "" } });
      setPost({ ...post, counts: { ...post.counts, reposts: post.counts.reposts + 1 } });
      setNotice("Shared to your followers.");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Couldn't share.");
    }
  }

  async function feedback(signal: "show_less" | "not_interested_media" | "hide", msg: string) {
    setMenu(false);
    try {
      await api("/api/social/feed/feedback", { body: { postId: post.id, signal } });
      setNotice(msg);
      setHidden(true);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Couldn't save that.");
    }
  }

  async function muteAuthor() {
    setMenu(false);
    await api(`/api/social/mutes/${post.author.id}`, { method: "PUT", body: {} });
    setNotice(`Muted @${post.author.username}. You won't see their posts in your feeds.`);
    setHidden(true);
  }

  async function blockAuthor() {
    setMenu(false);
    await api(`/api/social/blocks/${post.author.id}`, { method: "PUT" });
    setNotice(`Blocked @${post.author.username}.`);
    setHidden(true);
  }

  async function remove() {
    setMenu(false);
    await api(`/api/social/posts/${post.id}`, { method: "DELETE" });
    onRemoved?.(post.id);
    setNotice("Post deleted.");
    setHidden(true);
  }

  async function loadWhy() {
    setMenu(false);
    const res = await api<{ reasons: { text: string }[] }>(`/api/social/feed/why/${post.id}`);
    setWhy(res.reasons.length ? res.reasons.map((r) => r.text) : ["It's recent and public."]);
  }

  const topReactions = (Object.entries(post.counts.reactions) as [ReactionKind, number][])
    .filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 3);

  return (
    <article className={`card ${compact ? "p-3" : "p-4"} relative`} aria-label={`Post by ${name}`}>
      {post.kind === "repost" && !post.segments.length && post.quoted && !("unavailable" in post.quoted) ? (
        <p className="text-xs mb-2 flex items-center gap-1.5" style={{ color: "var(--text-muted)" }}>
          <Repeat2 size={13} /> <Link href={authorHref} className="hover:underline">{name}</Link> shared
        </p>
      ) : null}

      <header className="flex items-start gap-3">
        {!unavailable && <Link href={authorHref} aria-label={name}><Avatar url={post.author.avatarUrl} name={name} size={compact ? 30 : 36} /></Link>}
        <div className="flex-1 min-w-0">
          {!unavailable && (
            <div className="flex items-center gap-1.5 flex-wrap text-sm leading-tight">
              <Link href={authorHref} className="font-semibold hover:underline truncate max-w-[12rem]">{name}</Link>
              <span className="truncate max-w-[8rem]" style={{ color: "var(--text-muted)" }}>@{post.author.username}</span>
              <span style={{ color: "var(--text-muted)" }}>·</span>
              <Link href={`/post/${post.id}`} className="font-mono-nums text-xs hover:underline" style={{ color: "var(--text-muted)" }} title={new Date(post.createdAt).toLocaleString()}>
                {timeAgo(post.createdAt)}
              </Link>
              {post.editedAt && <span className="text-xs" style={{ color: "var(--text-muted)" }}>(edited)</span>}
              {post.audience === "followers" && <Lock size={12} aria-label="Followers only" style={{ color: "var(--text-muted)" }} />}
              {post.guild && (
                <Link href={`/guilds/${post.guild.slug}`} className="text-xs px-1.5 py-0.5 rounded flex items-center gap-1" style={{ backgroundColor: "var(--surface-2)", color: "var(--text-muted)" }}>
                  <Users size={11} /> {post.guild.name}
                </Link>
              )}
            </div>
          )}
          {post.state === "pending_review" && post.viewer.isAuthor && (
            <p className="text-xs mt-1" style={{ color: "var(--warning)" }}>Only you can see this while it&apos;s reviewed.</p>
          )}
          {post.state === "limited" && post.viewer.isAuthor && (
            <p className="text-xs mt-1" style={{ color: "var(--warning)" }}>A moderator limited this post&apos;s reach.</p>
          )}

          {/* body */}
          <div className="mt-1.5">
            {!revealed && !unavailable ? (
              <button
                type="button"
                onClick={() => setRevealed(true)}
                className="w-full text-left rounded-lg px-3 py-3 text-sm flex items-start gap-2"
                style={{ backgroundColor: "var(--surface-2)", border: "1px dashed var(--border)" }}
              >
                <TriangleAlert size={16} className="shrink-0 mt-0.5" style={{ color: "var(--warning)" }} />
                <span>
                  <span className="font-medium block">
                    {post.spoiler.hidden ? post.spoiler.label : `Content warning: ${post.contentWarning}`}
                  </span>
                  <span className="text-xs" style={{ color: "var(--text-muted)" }}>
                    {post.spoiler.hidden && post.spoiler.reason === "progress" && post.spoiler.viewerProgress !== undefined
                      ? `You're at ${post.spoiler.viewerProgress}. `
                      : post.spoiler.hidden && post.spoiler.reason === "unwatched" ? "You haven't started this. " : ""}
                    Tap to show anyway.
                  </span>
                </span>
              </button>
            ) : (
              <>
                {post.segments.length > 0 && (
                  <div className={`${compact ? "text-sm" : "text-[0.95rem]"} leading-relaxed whitespace-pre-wrap break-words`} style={{ color: unavailable ? "var(--text-muted)" : "var(--text)" }}>
                    <RichText segments={post.segments} />
                  </div>
                )}
                {post.poll && <PollBlock postId={post.id} poll={post.poll} viewerId={viewerId} onChange={(poll) => setPost({ ...post, poll })} />}
                {post.quoted && (
                  "unavailable" in post.quoted ? (
                    <div className="mt-2 rounded-lg px-3 py-2 text-sm" style={{ border: "1px solid var(--border)", color: "var(--text-muted)" }}>This post isn&apos;t available.</div>
                  ) : (
                    <div className="mt-2"><PostCard post={post.quoted} viewerId={viewerId} compact /></div>
                  )
                )}
              </>
            )}
          </div>

          {post.media.length > 0 && !unavailable && (
            <div className="flex flex-wrap gap-1.5 mt-2.5">
              {post.media.map((m) => (
                <Link key={`${m.mediaType}:${m.malId}`} href={`/${m.mediaType}/${m.malId}`}
                  className="flex items-center gap-1.5 pl-1 pr-2 py-1 rounded-md text-xs hover:underline"
                  style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }}>
                  {m.imageUrl && <Image src={m.imageUrl} alt="" width={16} height={22} className="rounded-sm object-cover" style={{ width: 16, height: 22 }} unoptimized />}
                  <span className="truncate max-w-[14rem]">{m.title}</span>
                </Link>
              ))}
            </div>
          )}

          {why && (
            <div className="mt-2 rounded-lg px-3 py-2 text-xs" style={{ backgroundColor: "var(--surface-2)" }}>
              <p className="font-medium mb-1 flex items-center gap-1"><Info size={12} /> Why you&apos;re seeing this</p>
              <ul className="list-disc pl-4 space-y-0.5" style={{ color: "var(--text-muted)" }}>{why.map((w) => <li key={w}>{w}</li>)}</ul>
              <Link href="/settings/privacy#feed" className="inline-block mt-1.5 hover:underline" style={{ color: "var(--accent)" }}>Tune your feed</Link>
            </div>
          )}

          {/* actions */}
          {!unavailable && (
            <div className="flex items-center gap-1 mt-2.5 -ml-2 relative" ref={menuRef}>
              <ActionButton
                label={post.viewer.canReply ? "Reply" : "Replies limited"}
                onClick={() => (onReply && post.viewer.canReply ? onReply(post) : (window.location.href = `/post/${post.id}`))}
                icon={<MessageCircle size={16} />}
                count={post.counts.thread || post.counts.replies}
              />
              {post.audience === "public" && post.kind !== "repost" && (
                <ActionButton label="Share to followers" onClick={repost} icon={<Repeat2 size={16} />} count={post.counts.reposts} />
              )}
              <div className="relative">
                <ActionButton
                  label={post.viewer.reaction ? `Reacted ${REACTION_LABEL[post.viewer.reaction]}` : "React"}
                  onClick={() => (post.viewer.reaction ? react(post.viewer.reaction) : setPicker((p) => !p))}
                  onContextMenu={(e) => { e.preventDefault(); setPicker(true); }}
                  icon={post.viewer.reaction ? <ReactionIcon kind={post.viewer.reaction} /> : <Smile size={16} />}
                  count={post.counts.reactionTotal}
                  active={!!post.viewer.reaction}
                />
                {picker && (
                  <div className="absolute bottom-full left-0 mb-1 flex gap-0.5 p-1 rounded-full z-20 shadow-lg" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }} role="menu">
                    {REACTIONS.map((k) => (
                      <button key={k} type="button" role="menuitem" onClick={() => react(k)} title={REACTION_LABEL[k]} aria-label={REACTION_LABEL[k]}
                        className="w-8 h-8 rounded-full flex items-center justify-center hover:scale-125 transition-transform cursor-pointer">
                        <ReactionIcon kind={k} size={18} />
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {topReactions.length > 0 && (
                <span className="flex items-center -space-x-0.5 mr-1" aria-hidden>{topReactions.map(([k]) => <ReactionIcon key={k} kind={k} size={12} />)}</span>
              )}
              <ActionButton label={post.viewer.bookmarked ? "Saved" : "Save"} onClick={toggleBookmark}
                icon={post.viewer.bookmarked ? <BookmarkCheck size={16} /> : <Bookmark size={16} />} active={post.viewer.bookmarked} />
              <div className="ml-auto relative">
                <ActionButton label="More" onClick={() => setMenu((m) => !m)} icon={<Ellipsis size={16} />} />
                {menu && (
                  <div className="absolute right-0 bottom-full mb-1 w-60 rounded-xl py-1 z-30 shadow-xl text-sm" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }} role="menu">
                    <MenuItem icon={<Link2 size={14} />} onClick={() => { navigator.clipboard?.writeText(`${location.origin}/post/${post.id}`); setMenu(false); setNotice("Link copied."); }}>Copy link</MenuItem>
                    {post.rank && <MenuItem icon={<Info size={14} />} onClick={loadWhy}>Why am I seeing this?</MenuItem>}
                    {post.viewer.isAuthor ? (
                      <>
                        <MenuItem icon={<Pencil size={14} />} onClick={() => { setEditing(true); setMenu(false); }}>Edit</MenuItem>
                        <MenuItem icon={<Trash2 size={14} />} danger onClick={remove}>Delete</MenuItem>
                      </>
                    ) : viewerId ? (
                      <>
                        {post.rank && <MenuItem icon={<EyeOff size={14} />} onClick={() => feedback("show_less", "Got it — you'll see fewer posts like this.")}>Show less like this</MenuItem>}
                        {post.media[0] && <MenuItem icon={<EyeOff size={14} />} onClick={() => feedback("not_interested_media", `You'll see less about ${post.media[0].title}.`)}>Not interested in {post.media[0].title.slice(0, 22)}</MenuItem>}
                        <MenuItem icon={<VolumeX size={14} />} onClick={muteAuthor}>Mute @{post.author.username}</MenuItem>
                        <MenuItem icon={<Ban size={14} />} danger onClick={blockAuthor}>Block @{post.author.username}</MenuItem>
                        <MenuItem icon={<Flag size={14} />} danger onClick={() => { setReporting("post"); setMenu(false); }}>Report post</MenuItem>
                      </>
                    ) : null}
                  </div>
                )}
              </div>
            </div>
          )}

          {editing && <EditBox post={post} onDone={(p) => { if (p) setPost(p); setEditing(false); }} />}
          {notice && !hidden && <p className="text-xs mt-2" style={{ color: "var(--text-muted)" }} role="status">{notice}</p>}
        </div>
      </header>

      {reporting && (
        <ReportDialog
          targetType={reporting}
          targetId={reporting === "post" ? post.id : post.author.id}
          targetLabel={reporting === "post" ? "this post" : `@${post.author.username}`}
          onClose={() => setReporting(null)}
        />
      )}
    </article>
  );
}

function ActionButton({ label, onClick, onContextMenu, icon, count, active }: {
  label: string; onClick: () => void; onContextMenu?: (e: React.MouseEvent) => void; icon: React.ReactNode; count?: number; active?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} onContextMenu={onContextMenu} aria-label={label} title={label}
      className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-xs font-mono-nums transition-colors cursor-pointer hover:bg-[var(--surface-2)]"
      style={{ color: active ? "var(--accent)" : "var(--text-muted)" }}>
      {icon}{count ? <span>{count}</span> : null}
    </button>
  );
}

function MenuItem({ icon, children, onClick, danger }: { icon: React.ReactNode; children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" role="menuitem" onClick={onClick}
      className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-[var(--surface-2)] cursor-pointer"
      style={{ color: danger ? "var(--destructive)" : "var(--text)" }}>
      {icon}<span className="truncate">{children}</span>
    </button>
  );
}

function EditBox({ post, onDone }: { post: PostView; onDone: (p: PostView | null) => void }) {
  const initialText = post.segments.map(function flat(s): string {
    switch (s.t) {
      case "text": return s.v;
      case "br": return "\n";
      case "mention": return `@${s.v}`;
      case "tag": return `#${s.v}`;
      case "link": return s.v;
      case "spoiler": return `||${s.unit ? `ep${s.unit}: ` : ""}${s.children.map(flat).join("")}||`;
    }
  }).join("");
  const [text, setText] = useState(initialText);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true);
    try {
      const res = await api<{ post: PostView }>(`/api/social/posts/${post.id}`, { method: "PATCH", body: { body: text } });
      onDone(res.post);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
      setSaving(false);
    }
  }
  return (
    <div className="mt-2 space-y-2">
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} className="w-full px-3 py-2 text-sm rounded-lg" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} aria-label="Edit post" />
      {error && <p className="text-xs" style={{ color: "var(--destructive)" }}>{error}</p>}
      <div className="flex gap-2 justify-end">
        <button type="button" className="btn btn-ghost" onClick={() => onDone(null)}>Cancel</button>
        <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</button>
      </div>
    </div>
  );
}

function PollBlock({ postId, poll, viewerId, onChange }: { postId: string; poll: PollView; viewerId: string | null; onChange: (p: PollView) => void }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const voted = poll.viewerVotes.length > 0;
  const canVote = !!viewerId && !voted && !poll.closed;
  const total = poll.options.reduce((s, o) => s + (o.votes ?? 0), 0);

  async function vote() {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ poll: PollView }>(`/api/social/polls/${postId}/votes`, { body: { optionIds: selected } });
      onChange(res.poll);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't vote.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 space-y-1.5" role="group" aria-label={poll.question}>
      <p className="font-medium text-sm">{poll.question}</p>
      {poll.options.map((o) => {
        const pct = poll.showResults && total ? Math.round(((o.votes ?? 0) / total) * 100) : 0;
        const mine = poll.viewerVotes.includes(o.id);
        const isSel = selected.includes(o.id);
        return (
          <button
            key={o.id}
            type="button"
            disabled={!canVote}
            onClick={() => setSelected((s) => poll.multi ? (isSel ? s.filter((x) => x !== o.id) : s.length < poll.maxChoices ? [...s, o.id] : s) : [o.id])}
            className="relative w-full text-left rounded-lg px-3 py-2 text-sm overflow-hidden flex items-center gap-2"
            style={{ border: `1px solid ${isSel || mine ? "var(--accent-dim-border)" : "var(--border)"}`, backgroundColor: "var(--surface-2)", cursor: canVote ? "pointer" : "default" }}
            aria-pressed={isSel}
          >
            {poll.showResults && <span className="absolute inset-y-0 left-0" style={{ width: `${pct}%`, backgroundColor: "var(--accent-dim)" }} aria-hidden />}
            {o.media?.imageUrl && <Image src={o.media.imageUrl} alt="" width={18} height={26} className="relative rounded-sm object-cover" style={{ width: 18, height: 26 }} unoptimized />}
            <span className="relative flex-1 truncate">{o.label}{mine ? " (your vote)" : ""}</span>
            {poll.showResults && <span className="relative font-mono-nums text-xs">{pct}%</span>}
          </button>
        );
      })}
      <div className="flex items-center gap-3 text-xs" style={{ color: "var(--text-muted)" }}>
        <span className="font-mono-nums">{poll.voterCount} vote{poll.voterCount === 1 ? "" : "s"}</span>
        <span>·</span>
        <span>{poll.closed ? "Final results" : `Closes ${new Date(poll.closesAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`}</span>
        {canVote && <button type="button" className="btn btn-primary ml-auto !py-1 !px-3 text-xs" disabled={!selected.length || busy} onClick={vote}>{busy ? "…" : "Vote"}</button>}
      </div>
      {!poll.showResults && !poll.closed && voted && <p className="text-xs" style={{ color: "var(--text-muted)" }}>Results appear when the poll closes.</p>}
      {error && <p className="text-xs" style={{ color: "var(--destructive)" }}>{error}</p>}
    </div>
  );
}
