"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { LoaderCircle, Settings } from "lucide-react";
import type { MediaLite, PostView, ProfileLite } from "@/lib/social/types";
import { STATUS_COLORS, getStatusLabels, type ListStatus } from "@/lib/listStatus";
import { api, timeAgo } from "./api";
import { Composer } from "./Composer";
import { PostCard } from "./PostCard";

interface ListActivity { mediaType: "anime" | "manga"; malId: number; title: string; imageUrl: string | null; status: string; rating: number | null; progress: number | null; at: string }
type FeedItem =
  | { type: "post"; post: PostView }
  | { type: "list_activity"; actor: ProfileLite; entries: ListActivity[]; at: string };

type Tab = "for_you" | "following";

interface Props {
  viewerId: string | null;
  /** Query string (without tab/cursor) for scoped feeds, e.g. "tab=media&mediaType=anime&malId=1". */
  scope?: string;
  defaultTab?: Tab;
  showTabs?: boolean;
  composer?: boolean;
  composerMedia?: MediaLite;
  guildId?: string;
  emptyText?: string;
  surface?: "for_you" | "following" | "media" | "tag" | "guild";
}

export function FeedView({ viewerId, scope, defaultTab = "for_you", showTabs = true, composer = true, composerMedia, guildId, emptyText, surface }: Props) {
  const [tab, setTab] = useState<Tab>(viewerId ? defaultTab : "for_you");
  const [items, setItems] = useState<FeedItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const loadingRef = useRef(false);
  const seen = useRef<Map<string, number>>(new Map());
  const pending = useRef<{ postId: string; position: number }[]>([]);

  const query = scope ?? `tab=${tab}`;
  const surfaceName = surface ?? (scope ? undefined : tab);

  const load = useCallback(async (reset: boolean) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError(null);
    try {
      const c = reset ? null : cursor;
      const res = await api<{ items: FeedItem[]; nextCursor: string | null }>(`/api/social/feed?${query}${c ? `&cursor=${encodeURIComponent(c)}` : ""}`);
      setItems((prev) => {
        const base = reset ? [] : prev;
        const have = new Set(base.map(keyOf));
        return [...base, ...res.items.filter((i) => !have.has(keyOf(i)))];
      });
      setCursor(res.nextCursor);
      setDone(!res.nextCursor);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load the feed.");
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [cursor, query]);

  // reset on tab/scope change
  useEffect(() => {
    setItems([]); setCursor(null); setDone(false);
    seen.current.clear();
    void load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  // infinite scroll
  useEffect(() => {
    const el = sentinel.current;
    if (!el || done) return;
    const io = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && !loadingRef.current && items.length) void load(false);
    }, { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [load, done, items.length]);

  // impressions: posts ≥ 50% visible for ≥ 1s, flushed in batches
  useEffect(() => {
    if (!viewerId || !surfaceName) return;
    const timers = new Map<Element, ReturnType<typeof setTimeout>>();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const id = (e.target as HTMLElement).dataset.postId;
        const pos = Number((e.target as HTMLElement).dataset.pos);
        if (!id) continue;
        if (e.isIntersecting) {
          timers.set(e.target, setTimeout(() => {
            if (!seen.current.has(id)) { seen.current.set(id, pos); pending.current.push({ postId: id, position: pos }); }
          }, 1000));
        } else {
          clearTimeout(timers.get(e.target));
        }
      }
    }, { threshold: 0.5 });
    document.querySelectorAll("[data-post-id]").forEach((el) => io.observe(el));
    const flush = () => {
      if (!pending.current.length) return;
      const batch = pending.current.splice(0, 50);
      const payload = JSON.stringify({ surface: surfaceName, items: batch });
      if (navigator.sendBeacon) navigator.sendBeacon("/api/social/feed/impressions", new Blob([payload], { type: "application/json" }));
      else void fetch("/api/social/feed/impressions", { method: "POST", body: payload, headers: { "Content-Type": "application/json" }, keepalive: true });
    };
    const interval = setInterval(flush, 10_000);
    const onHide = () => document.visibilityState === "hidden" && flush();
    document.addEventListener("visibilitychange", onHide);
    return () => { io.disconnect(); clearInterval(interval); document.removeEventListener("visibilitychange", onHide); timers.forEach(clearTimeout); flush(); };
  }, [items, viewerId, surfaceName]);

  return (
    <div className="space-y-3">
      {showTabs && viewerId && (
        <div className="flex items-center gap-1 sticky top-14 lg:top-0 z-10 py-2" style={{ backgroundColor: "var(--bg)" }} role="tablist">
          {(["for_you", "following"] as Tab[]).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
              className="px-3.5 py-1.5 rounded-lg text-sm font-semibold cursor-pointer"
              style={{ backgroundColor: tab === t ? "var(--surface-2)" : "transparent", color: tab === t ? "var(--text)" : "var(--text-muted)" }}>
              {t === "for_you" ? "For you" : "Following"}
            </button>
          ))}
          <Link href="/settings/privacy#feed" className="ml-auto btn btn-ghost !py-1.5 !px-2.5 text-xs" aria-label="Feed settings"><Settings size={14} /> Tune</Link>
        </div>
      )}
      {showTabs && tab === "following" && viewerId && (
        <p className="text-xs" style={{ color: "var(--text-muted)" }}>Newest first from people you follow — no ranking.</p>
      )}

      {composer && <Composer viewerId={viewerId} guildId={guildId} defaultMedia={composerMedia} onPosted={(p) => setItems((prev) => [{ type: "post", post: p }, ...prev])} />}

      {items.map((item, i) => item.type === "post" ? (
        <div key={keyOf(item)} data-post-id={item.post.id} data-pos={i}>
          <PostCard post={item.post} viewerId={viewerId} onRemoved={(id) => setItems((prev) => prev.filter((x) => !(x.type === "post" && x.post.id === id)))} />
        </div>
      ) : (
        <ListActivityCard key={keyOf(item)} item={item} />
      ))}

      {error && (
        <div className="card p-4 text-sm flex items-center justify-between">
          <span style={{ color: "var(--destructive)" }}>{error}</span>
          <button className="btn btn-ghost" onClick={() => load(items.length === 0)}>Retry</button>
        </div>
      )}
      {loading && <div className="flex justify-center py-6"><LoaderCircle className="animate-spin" size={20} style={{ color: "var(--text-muted)" }} /></div>}
      {!loading && !error && items.length === 0 && (
        <div className="card p-8 text-center text-sm" style={{ color: "var(--text-muted)" }}>
          {emptyText ?? (tab === "following" ? "Nothing yet — follow people whose taste you like." : "No posts yet. Start the conversation!")}
        </div>
      )}
      {done && items.length > 0 && <p className="text-center text-xs py-4" style={{ color: "var(--text-muted)" }}>You&apos;re all caught up.</p>}
      <div ref={sentinel} aria-hidden />
    </div>
  );
}

function keyOf(i: FeedItem) {
  return i.type === "post" ? `p:${i.post.id}` : `l:${i.actor.id}:${i.at}`;
}

function ListActivityCard({ item }: { item: Extract<FeedItem, { type: "list_activity" }> }) {
  const name = item.actor.displayName || item.actor.username;
  return (
    <div className="card p-3.5">
      <p className="text-sm mb-2">
        <Link href={`/profile/${encodeURIComponent(item.actor.username)}`} className="font-semibold hover:underline">{name}</Link>
        <span style={{ color: "var(--text-muted)" }}> updated {item.entries.length === 1 ? "their list" : `${item.entries.length} titles`} · {timeAgo(item.at)}</span>
      </p>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {item.entries.map((e) => {
          const labels = getStatusLabels(e.mediaType);
          const status = e.status as ListStatus;
          return (
            <Link key={`${e.mediaType}:${e.malId}`} href={`/${e.mediaType}/${e.malId}`} className="shrink-0 w-24 group">
              <div className="relative w-24 h-32 rounded-lg overflow-hidden" style={{ backgroundColor: "var(--surface-2)" }}>
                {e.imageUrl && <Image src={e.imageUrl} alt="" fill sizes="96px" className="object-cover group-hover:scale-105 transition-transform" unoptimized />}
              </div>
              <p className="text-xs mt-1 truncate">{e.title}</p>
              <p className="text-[0.68rem] font-medium" style={{ color: STATUS_COLORS[status] ?? "var(--text-muted)" }}>
                {labels[status] ?? e.status}{e.rating ? ` · ${e.rating}/10` : ""}
              </p>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
