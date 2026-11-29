import type { SupabaseClient } from "@supabase/supabase-js";
import { getAdminClient } from "@/lib/supabase/admin";
import { POST_COLS, hydratePosts, type PostRow } from "./posts";
import { diversify, score, type Candidate, type ViewerSignals } from "./rank";
import { buildProgressMap, spoilerState } from "./spoilers";
import { DEFAULT_FEED_PREFS, type FeedPreferences, type PostView, type ProfileLite, type RankReason } from "./types";

export const PAGE_SIZE = 20;

export interface ListActivity {
  mediaType: "anime" | "manga";
  malId: number;
  title: string;
  imageUrl: string | null;
  status: string;
  rating: number | null;
  progress: number | null;
  at: string;
}

export type FeedItem =
  | { type: "post"; post: PostView }
  | { type: "list_activity"; actor: ProfileLite; entries: ListActivity[]; at: string };

export interface FeedPage {
  items: FeedItem[];
  nextCursor: string | null;
}

interface Viewer { id: string; db: SupabaseClient }

export async function loadFeedPrefs(db: SupabaseClient, viewerId: string): Promise<FeedPreferences> {
  const { data } = await db.from("user_settings").select("feed_prefs, feed_default").eq("user_id", viewerId).maybeSingle();
  const stored = (data?.feed_prefs ?? {}) as Partial<FeedPreferences>;
  return {
    ...DEFAULT_FEED_PREFS,
    ...stored,
    defaultTab: (data?.feed_default as FeedPreferences["defaultTab"]) ?? DEFAULT_FEED_PREFS.defaultTab,
    mix: { ...DEFAULT_FEED_PREFS.mix, ...(stored.mix ?? {}) },
    mediaTypes: { ...DEFAULT_FEED_PREFS.mediaTypes, ...(stored.mediaTypes ?? {}) },
    genres: stored.genres ?? {},
  };
}

interface Mutes { users: Set<string>; terms: string[]; media: Set<string> }

async function loadMutes(db: SupabaseClient, viewerId: string): Promise<Mutes> {
  const now = new Date().toISOString();
  const [{ data: users }, { data: terms }] = await Promise.all([
    db.from("mutes").select("muted_id, scope, expires_at").eq("muter_id", viewerId),
    db.from("muted_terms").select("term, media_type, mal_id, applies_to, expires_at").eq("user_id", viewerId),
  ]);
  const active = <T extends { expires_at: string | null }>(r: T) => !r.expires_at || r.expires_at > now;
  return {
    users: new Set((users ?? []).filter(active).filter((u) => u.scope === "all").map((u) => u.muted_id)),
    terms: (terms ?? []).filter(active).filter((t) => t.term && (t.applies_to ?? []).includes("feed")).map((t) => t.term!.toLowerCase()),
    media: new Set((terms ?? []).filter(active).filter((t) => t.mal_id).map((t) => `${t.media_type}:${t.mal_id}`)),
  };
}

function mutedOut(row: PostRow & { tagKeys?: string[] }, m: Mutes) {
  if (m.users.has(row.author_id)) return true;
  const body = row.body.toLowerCase();
  if (m.terms.some((t) => body.includes(t))) return true;
  if (row.tagKeys?.some((k) => m.media.has(k))) return true;
  return false;
}

async function attachTagKeys(db: SupabaseClient, rows: PostRow[]) {
  if (!rows.length) return rows as (PostRow & { tagKeys: string[]; hasAdult: boolean })[];
  const { data } = await db.from("post_media_tags").select("post_id, media_type, mal_id, is_adult").in("post_id", rows.map((r) => r.id));
  const map = new Map<string, string[]>();
  const adult = new Set<string>();
  for (const t of data ?? []) {
    map.set(t.post_id, [...(map.get(t.post_id) ?? []), `${t.media_type}:${t.mal_id}`]);
    if (t.is_adult) adult.add(t.post_id);
  }
  return rows.map((r) => ({ ...r, tagKeys: map.get(r.id) ?? [], hasAdult: adult.has(r.id) }));
}

/**
 * Whether posts about adult titles may be shown: never to logged-out visitors
 * or under-18s, and only to adults who opted in.
 */
export async function adultAllowed(db: SupabaseClient, viewerId: string | null): Promise<boolean> {
  if (!viewerId) return false;
  const [{ data: p }, { data: s }] = await Promise.all([
    db.from("profiles").select("is_teen").eq("id", viewerId).maybeSingle(),
    db.from("user_settings").select("show_adult_media").eq("user_id", viewerId).maybeSingle(),
  ]);
  return !!s?.show_adult_media && p?.is_teen === false;
}

/** Drop posts tagged with adult titles unless the viewer may see them. */
export async function filterAdult<T extends PostRow>(db: SupabaseClient, viewerId: string | null, rows: T[]): Promise<T[]> {
  if (!rows.length || (await adultAllowed(db, viewerId))) return rows;
  const tagged = await attachTagKeys(db, rows);
  const adult = new Set(tagged.filter((r) => r.hasAdult).map((r) => r.id));
  return rows.filter((r) => !adult.has(r.id));
}

// ─── Following: strictly chronological ──────────────────────────────────────

export async function followingFeed(v: Viewer, cursor: string | null): Promise<FeedPage> {
  const [{ data: follows }, prefs, mutes] = await Promise.all([
    v.db.from("follows").select("following_id").eq("follower_id", v.id).eq("status", "accepted"),
    loadFeedPrefs(v.db, v.id),
    loadMutes(v.db, v.id),
  ]);
  const authorIds = [...(follows ?? []).map((f) => f.following_id), v.id];

  let q = v.db.from("posts").select(POST_COLS).in("author_id", authorIds).is("parent_id", null)
    .in("state", ["published", "limited"]).order("created_at", { ascending: false }).limit(PAGE_SIZE + 10);
  if (cursor) q = q.lt("created_at", cursor);
  if (!prefs.showReposts) q = q.neq("kind", "repost");
  const { data } = await q;
  const adultOk = await adultAllowed(v.db, v.id);
  const rows = (await attachTagKeys(v.db, (data ?? []) as unknown as PostRow[]))
    .filter((r) => !mutedOut(r, mutes) && (adultOk || !r.hasAdult)).slice(0, PAGE_SIZE);
  const posts = await hydratePosts({ viewerId: v.id, db: v.db }, rows);

  const items: FeedItem[] = posts.map((p) => ({ type: "post", post: p }));
  const reachedEnd = (data ?? []).length < PAGE_SIZE + 10 && rows.length < PAGE_SIZE;
  const oldest = rows.length ? rows[rows.length - 1].created_at : null;

  // Interleave list activity from the same time window, grouped per person.
  if (prefs.showListActivity && authorIds.length > 1) {
    const admin = getAdminClient();
    const others = authorIds.filter((a) => a !== v.id && !mutes.users.has(a));
    const { data: sharing } = admin
      ? await admin.from("user_settings").select("user_id").in("user_id", others).eq("auto_share_list_activity", true)
      : { data: others.map((user_id) => ({ user_id })) };
    const shareIds = (sharing ?? []).map((s) => s.user_id);
    if (shareIds.length) {
      let lq = v.db.from("list_entries").select("user_id, media_type, mal_id, title, image_url, status, rating, progress, updated_at")
        .in("user_id", shareIds).order("updated_at", { ascending: false }).limit(60);
      if (cursor) lq = lq.lt("updated_at", cursor);
      if (oldest && !reachedEnd) lq = lq.gte("updated_at", oldest);
      const { data: entries } = await lq;
      const { data: profiles } = await v.db.from("profiles").select("id, username, display_name, avatar_url").in("id", shareIds);
      const pmap = new Map((profiles ?? []).map((p) => [p.id, { id: p.id, username: p.username, displayName: p.display_name, avatarUrl: p.avatar_url }]));
      // group consecutive updates by the same person within 6 hours
      const groups: Extract<FeedItem, { type: "list_activity" }>[] = [];
      for (const e of entries ?? []) {
        if (prefs.mediaTypes[e.media_type as "anime" | "manga"] === false) continue;
        const actor = pmap.get(e.user_id);
        if (!actor) continue;
        const g = groups.find((x) => x.actor.id === e.user_id && new Date(x.at).getTime() - new Date(e.updated_at).getTime() < 6 * 3600_000);
        const entry: ListActivity = { mediaType: e.media_type, malId: e.mal_id, title: e.title, imageUrl: e.image_url, status: e.status, rating: e.rating, progress: e.progress, at: e.updated_at };
        if (g) { if (g.entries.length < 8) g.entries.push(entry); }
        else groups.push({ type: "list_activity", actor, entries: [entry], at: e.updated_at });
      }
      items.push(...groups);
      items.sort((a, b) => itemTime(b).localeCompare(itemTime(a)));
    }
  }

  return { items, nextCursor: reachedEnd ? null : oldest };
}

const itemTime = (i: FeedItem) => (i.type === "post" ? i.post.createdAt : i.at);

// ─── For You: ranked ────────────────────────────────────────────────────────

const SNAPSHOT_TTL_MS = 30 * 60_000;

export async function forYouFeed(v: Viewer, cursor: string | null): Promise<FeedPage> {
  const admin = getAdminClient();
  if (!admin) return followingFeed(v, null);

  if (cursor?.startsWith("snap:")) {
    const [, snapId, offStr] = cursor.split(":");
    const { data: snap } = await admin.from("feed_snapshots").select("user_id, post_ids, reasons, created_at").eq("id", snapId).maybeSingle();
    if (snap && snap.user_id === v.id && Date.now() - new Date(snap.created_at).getTime() < SNAPSHOT_TTL_MS) {
      return pageFromSnapshot(v, snapId, snap.post_ids, snap.reasons, Number(offStr) || 0);
    }
    // expired snapshot → fall through and build a fresh one
  }

  const prefs = await loadFeedPrefs(v.db, v.id);
  const mix = prefs.personalized ? prefs.mix : { ...prefs.mix, interests: 0 };
  const { data: cands, error } = await admin.rpc("feed_candidates", { viewer: v.id, mix });
  if (error) {
    console.error("[feed] candidates:", error.message);
    return followingFeed(v, null);
  }
  let candidateRows = (cands ?? []) as { post_id: string; source: Candidate["source"] }[];

  // Small community / cold start: top up with recent public posts.
  if (candidateRows.length < PAGE_SIZE * 2) {
    const { data: recent } = await v.db.from("posts").select("id").is("parent_id", null).eq("audience", "public")
      .eq("state", "published").gte("created_at", new Date(Date.now() - 7 * 86400_000).toISOString())
      .order("created_at", { ascending: false }).limit(100);
    const have = new Set(candidateRows.map((c) => c.post_id));
    for (const r of recent ?? []) if (!have.has(r.id)) candidateRows.push({ post_id: r.id, source: "trending" });
  }
  if (!candidateRows.length) return { items: [], nextCursor: null };

  const ids = candidateRows.map((c) => c.post_id);
  const sourceOf = new Map(candidateRows.map((c) => [c.post_id, c.source]));
  const { data: rowData } = await v.db.from("posts").select(POST_COLS).in("id", ids);
  const rows = await attachTagKeys(v.db, (rowData ?? []) as unknown as PostRow[]);
  const authorIds = [...new Set(rows.map((r) => r.author_id))];
  const since30 = new Date(Date.now() - 30 * 86400_000).toISOString();
  const since48h = new Date(Date.now() - 48 * 3600_000).toISOString();
  const since24h = new Date(Date.now() - 24 * 3600_000).toISOString();

  const [mutes, follows, followers, myReactions, myReplies, compat, interest, myList, feedback, seen, trust, cases, tags, pollVotes, polls] = await Promise.all([
    loadMutes(v.db, v.id),
    admin.from("follows").select("following_id").eq("follower_id", v.id).eq("status", "accepted"),
    admin.from("follows").select("follower_id").eq("following_id", v.id).eq("status", "accepted"),
    admin.from("reactions").select("created_at, posts(author_id)").eq("user_id", v.id).gte("created_at", since30).limit(500),
    admin.from("posts").select("created_at, parent:parent_id(author_id)").eq("author_id", v.id).not("parent_id", "is", null).gte("created_at", since30).limit(300),
    admin.from("taste_compat").select("user_a, user_b, score, confidence").or(`user_a.eq.${v.id},user_b.eq.${v.id}`).gte("confidence", 0.3),
    admin.from("user_interest_profiles").select("genre_vec, media_affinity").eq("user_id", v.id).maybeSingle(),
    v.db.from("list_entries").select("media_type, mal_id, status, progress, updated_at").eq("user_id", v.id),
    admin.from("feed_feedback").select("post_id, signal, author_id, media_keys, created_at").eq("user_id", v.id).gte("created_at", since30),
    admin.from("feed_impressions").select("post_id").eq("user_id", v.id).gte("created_at", since48h).in("post_id", ids),
    admin.from("user_trust").select("user_id, level, spam_score").in("user_id", authorIds),
    admin.from("mod_cases").select("target_id").eq("target_type", "post").in("target_id", ids).in("status", ["open", "in_review"]),
    v.db.from("post_media_tags").select("post_id, genres").in("post_id", ids),
    admin.from("poll_votes").select("post_id").eq("user_id", v.id).in("post_id", ids),
    v.db.from("polls").select("post_id, closes_at").in("post_id", ids),
  ]);

  const followSet = new Set((follows.data ?? []).map((f) => f.following_id));
  const followerSet = new Set((followers.data ?? []).map((f) => f.follower_id));
  const interactions = new Map<string, number>();
  const bump = (author: string | undefined, w: number, at: string) => {
    if (!author || author === v.id) return;
    const decay = Math.pow(0.5, (Date.now() - new Date(at).getTime()) / (14 * 86400_000));
    interactions.set(author, (interactions.get(author) ?? 0) + w * decay);
  };
  for (const r of (myReactions.data ?? []) as unknown as { created_at: string; posts: { author_id: string } | null }[]) bump(r.posts?.author_id, 1, r.created_at);
  for (const r of (myReplies.data ?? []) as unknown as { created_at: string; parent: { author_id: string } | null }[]) bump(r.parent?.author_id, 3, r.created_at);

  const progress = buildProgressMap(myList.data ?? []);
  const showLess = new Map<string, number>();
  const notInterested = new Set<string>();
  const hidden = new Set<string>();
  for (const f of feedback.data ?? []) {
    const days = (Date.now() - new Date(f.created_at).getTime()) / 86400_000;
    if ((f.signal === "show_less" || f.signal === "not_interested_author") && f.author_id) showLess.set(f.author_id, Math.min(showLess.get(f.author_id) ?? 30, days));
    if (f.signal === "not_interested_media") for (const k of f.media_keys ?? []) notInterested.add(k);
    if (f.signal === "hide") hidden.add(f.post_id);
  }
  const genresByPost = new Map<string, string[]>();
  for (const t of tags.data ?? []) genresByPost.set(t.post_id, [...new Set([...(genresByPost.get(t.post_id) ?? []), ...(t.genres ?? [])])]);
  const trustMap = new Map((trust.data ?? []).map((t) => [t.user_id, t]));
  const openCases = new Set((cases.data ?? []).map((c) => c.target_id));
  const seenSet = new Set((seen.data ?? []).map((s) => s.post_id));
  const votedSet = new Set((pollVotes.data ?? []).map((p) => p.post_id));
  const pollClose = new Map((polls.data ?? []).map((p) => [p.post_id, p.closes_at]));
  const { data: settings } = await v.db.from("user_settings").select("spoiler_mode").eq("user_id", v.id).maybeSingle();

  const signals: ViewerSignals = {
    follows: followSet,
    mutuals: new Set([...followSet].filter((f) => followerSet.has(f))),
    interactions,
    compat: new Map((compat.data ?? []).map((c) => [c.user_a === v.id ? c.user_b : c.user_a, c.score])),
    genreVec: (interest.data?.genre_vec ?? {}) as Record<string, number>,
    mediaAffinity: (interest.data?.media_affinity ?? {}) as Record<string, number>,
    watching: new Set((myList.data ?? []).filter((e) => e.status === "watching").map((e) => `${e.media_type}:${e.mal_id}`)),
    progressedToday: new Set((myList.data ?? []).filter((e) => e.updated_at > since24h).map((e) => `${e.media_type}:${e.mal_id}`)),
    showLessAuthors: showLess,
    notInterestedMedia: notInterested,
    prefs,
  };

  const candidates: Candidate[] = rows
    .filter((r) => r.author_id !== v.id && !hidden.has(r.id) && !mutedOut(r, mutes))
    .filter((r) => prefs.showReposts || r.kind !== "repost")
    .filter((r) => !prefs.hideSeenPosts || !seenSet.has(r.id))
    .filter((r) => r.tagKeys.length === 0 || r.tagKeys.some((k) => prefs.mediaTypes[k.split(":")[0] as "anime" | "manga"] !== false))
    .map((r) => ({
      id: r.id,
      source: sourceOf.get(r.id) ?? "trending",
      authorId: r.author_id,
      createdAt: r.created_at,
      media: r.tagKeys,
      genres: genresByPost.get(r.id) ?? [],
      reactionTotal: r.reaction_count,
      replies: r.reply_count,
      bookmarks: r.bookmark_count,
      reposts: r.repost_count,
      impressions: 0,
      isPoll: r.kind === "poll",
      pollClosesAt: pollClose.get(r.id) ?? null,
      viewerVoted: votedSet.has(r.id),
      isReplyToViewer: false,
      spoilerHidden: spoilerState(r, { isAuthor: false, mode: (settings?.spoiler_mode ?? "progress") as "progress", progress }).hidden,
      hasContentWarning: !!r.content_warning,
      authorSpamScore: trustMap.get(r.author_id)?.spam_score ?? 0,
      authorTrust: trustMap.get(r.author_id)?.level ?? 0,
      hasOpenCase: openCases.has(r.id),
      seenRecently: seenSet.has(r.id),
    }));

  // impressions per post (for the engagement rate)
  if (candidates.length) {
    const { data: imp } = await admin.from("feed_impressions").select("post_id").in("post_id", candidates.map((c) => c.id)).limit(10000);
    const counts = new Map<string, number>();
    for (const i of imp ?? []) counts.set(i.post_id, (counts.get(i.post_id) ?? 0) + 1);
    for (const c of candidates) c.impressions = counts.get(c.id) ?? 0;
  }

  const ranked = diversify(candidates.map((c) => score(c, signals)), signals);
  const postIds = ranked.map((r) => r.c.id).slice(0, 300);
  const reasons: Record<string, RankReason[]> = {};
  for (const r of ranked.slice(0, 300)) reasons[r.c.id] = r.reasons;

  const { data: snap } = await admin.from("feed_snapshots").insert({ user_id: v.id, post_ids: postIds, reasons }).select("id").single();
  return pageFromSnapshot(v, snap?.id ?? null, postIds, reasons, 0);
}

async function pageFromSnapshot(v: Viewer, snapId: string | null, postIds: string[], reasons: Record<string, RankReason[]>, offset: number): Promise<FeedPage> {
  const slice = postIds.slice(offset, offset + PAGE_SIZE);
  if (!slice.length) return { items: [], nextCursor: null };
  const { data } = await v.db.from("posts").select(POST_COLS).in("id", slice); // re-checks visibility
  const byId = new Map(((data ?? []) as unknown as PostRow[]).map((r) => [r.id, r]));
  const ordered = await filterAdult(v.db, v.id, slice.map((id) => byId.get(id)).filter((r): r is PostRow => !!r));
  const posts = await hydratePosts({ viewerId: v.id, db: v.db }, ordered);
  const next = offset + PAGE_SIZE;
  return {
    items: posts.map((p) => ({ type: "post", post: { ...p, rank: { reasons: reasons[p.id] ?? [] } } })),
    nextCursor: snapId && next < postIds.length ? `snap:${snapId}:${next}` : null,
  };
}

// ─── Scoped chronological feeds ─────────────────────────────────────────────

type Scope =
  | { kind: "media"; mediaType: "anime" | "manga"; malId: number; sort: "new" | "top" }
  | { kind: "tag"; tag: string }
  | { kind: "guild"; guildId: string }
  | { kind: "author"; authorId: string; replies: boolean }
  | { kind: "bookmarks" };

export async function scopedFeed(viewerId: string | null, db: SupabaseClient, scope: Scope, cursor: string | null): Promise<FeedPage> {
  let rows: PostRow[] = [];
  if (scope.kind === "bookmarks") {
    if (!viewerId) return { items: [], nextCursor: null };
    let q = db.from("bookmarks").select("post_id, created_at").eq("user_id", viewerId).order("created_at", { ascending: false }).limit(PAGE_SIZE);
    if (cursor) q = q.lt("created_at", cursor);
    const { data: bm } = await q;
    const { data } = await db.from("posts").select(POST_COLS).in("id", (bm ?? []).map((b) => b.post_id));
    const byId = new Map(((data ?? []) as unknown as PostRow[]).map((r) => [r.id, r]));
    rows = await filterAdult(db, viewerId, (bm ?? []).map((b) => byId.get(b.post_id)).filter((r): r is PostRow => !!r));
    const posts = await hydratePosts({ viewerId, db }, rows);
    return {
      items: posts.map((p) => ({ type: "post", post: p })),
      nextCursor: (bm ?? []).length === PAGE_SIZE ? bm![bm!.length - 1].created_at : null,
    };
  }

  const top = scope.kind === "media" && scope.sort === "top";
  let q;
  if (scope.kind === "media") {
    q = db.from("posts").select(`${POST_COLS}, post_media_tags!inner(media_type, mal_id)`)
      .eq("post_media_tags.media_type", scope.mediaType).eq("post_media_tags.mal_id", scope.malId).is("parent_id", null);
  } else if (scope.kind === "tag") {
    q = db.from("posts").select(`${POST_COLS}, post_hashtags!inner(tag)`).eq("post_hashtags.tag", scope.tag.toLowerCase());
  } else if (scope.kind === "guild") {
    q = db.from("posts").select(POST_COLS).eq("guild_id", scope.guildId).is("parent_id", null);
  } else {
    q = db.from("posts").select(POST_COLS).eq("author_id", scope.authorId);
    if (!scope.replies) q = q.is("parent_id", null);
  }
  q = q.in("state", ["published", "limited"]);
  if (top) {
    const offset = Number(cursor ?? 0) || 0;
    q = q.gte("created_at", new Date(Date.now() - 30 * 86400_000).toISOString())
      .order("reaction_count", { ascending: false }).order("created_at", { ascending: false }).range(offset, offset + PAGE_SIZE - 1);
  } else {
    q = q.order("created_at", { ascending: false }).limit(PAGE_SIZE);
    if (cursor) q = q.lt("created_at", cursor);
  }
  const { data } = await q;
  rows = await filterAdult(db, viewerId, (data ?? []) as unknown as PostRow[]);
  if (viewerId) {
    const mutes = await loadMutes(db, viewerId);
    rows = (await attachTagKeys(db, rows)).filter((r) => !mutedOut(r, mutes));
  }
  const posts = await hydratePosts({ viewerId, db }, rows);
  const full = (data ?? []).length === PAGE_SIZE;
  return {
    items: posts.map((p) => ({ type: "post", post: p })),
    nextCursor: !full ? null : top ? String((Number(cursor ?? 0) || 0) + PAGE_SIZE) : (data as unknown as PostRow[])[data!.length - 1].created_at,
  };
}

export const REASON_TEXT: Record<RankReason, string> = {
  following: "You follow this person",
  follow_reply: "Someone you follow replied",
  guild: "From a guild you're in",
  interest: "About titles you rate highly",
  genre: "Matches genres you like",
  watching: "About something you're watching",
  compat: "From someone with very similar taste",
  trending: "Popular right now",
  popular: "Getting a lot of love",
};
