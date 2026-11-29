import type { SupabaseClient } from "@supabase/supabase-js";
import { ApiError, badRequest, forbidden, must, notFound } from "./http";
import {
  type Actor, assertCapability, canReach, checkContent, logActivity, notify, openAutoCase, rateLimit,
} from "./pipeline";
import { resolveMedia } from "./media";
import { buildProgressMap, spoilerProgressFor, spoilerState, type ProgressMap, type SpoilerMode } from "./spoilers";
import { extractFacts, parseBody, previewText } from "./text";
import type { Audience, MediaLite, PollView, PostView, ProfileLite, ReactionKind, ThreadNode } from "./types";
import { arr, bool, int, mediaKey, mediaRef, oneOf, str, uuid, type MediaRef } from "./validate";

export const POST_COLS =
  "id, author_id, kind, body, parent_id, root_id, depth, guild_id, audience, repost_of_id, ref_review_id, ref_rec_id, ref_collab_list_id, " +
  "spoiler_media_type, spoiler_mal_id, spoiler_unit, has_inline_spoilers, content_warning, reply_policy, state, is_sensitive, " +
  "reply_count, thread_count, reaction_count, reaction_counts, bookmark_count, repost_count, created_at, edited_at";

export interface PostRow {
  id: string;
  author_id: string;
  kind: string;
  body: string;
  parent_id: string | null;
  root_id: string | null;
  depth: number;
  guild_id: string | null;
  audience: Audience;
  repost_of_id: string | null;
  ref_review_id: string | null;
  ref_rec_id: string | null;
  ref_collab_list_id: string | null;
  spoiler_media_type: string | null;
  spoiler_mal_id: number | null;
  spoiler_unit: number | null;
  has_inline_spoilers: boolean;
  content_warning: string | null;
  reply_policy: string;
  state: string;
  is_sensitive: boolean;
  reply_count: number;
  thread_count: number;
  reaction_count: number;
  reaction_counts: Partial<Record<ReactionKind, number>>;
  bookmark_count: number;
  repost_count: number;
  created_at: string;
  edited_at: string | null;
}

// ─── Hydration: rows → PostView for a specific viewer ───────────────────────

interface TagRow { post_id: string; media_type: "anime" | "manga"; mal_id: number; title: string; image_url: string; genres: string[]; is_adult: boolean }

export interface HydrateCtx {
  viewerId: string | null;
  db: SupabaseClient;   // RLS-bound (viewer)
}

export async function hydratePosts(ctx: HydrateCtx, rows: PostRow[], depth = 0): Promise<PostView[]> {
  if (rows.length === 0) return [];
  const { viewerId, db } = ctx;
  const ids = rows.map((r) => r.id);
  const authorIds = [...new Set(rows.map((r) => r.author_id))];
  const guildIds = [...new Set(rows.map((r) => r.guild_id).filter(Boolean))] as string[];
  const pollIds = rows.filter((r) => r.kind === "poll").map((r) => r.id);
  const quoteIds = [...new Set(rows.map((r) => r.repost_of_id).filter(Boolean))] as string[];

  const [authors, tags, myReactions, myBookmarks, guilds, polls, pollOptions, myVotes, settings, quoted, followRows] = await Promise.all([
    db.from("profiles").select("id, username, display_name, avatar_url").in("id", authorIds),
    db.from("post_media_tags").select("post_id, media_type, mal_id, title, image_url, genres, is_adult").in("post_id", ids),
    viewerId ? db.from("reactions").select("post_id, kind").eq("user_id", viewerId).in("post_id", ids) : Promise.resolve({ data: [] }),
    viewerId ? db.from("bookmarks").select("post_id").eq("user_id", viewerId).in("post_id", ids) : Promise.resolve({ data: [] }),
    guildIds.length ? db.from("guilds").select("id, name, slug").in("id", guildIds) : Promise.resolve({ data: [] }),
    pollIds.length ? db.from("polls").select("post_id, question, multi, max_choices, closes_at, results_visibility, voter_count").in("post_id", pollIds) : Promise.resolve({ data: [] }),
    pollIds.length ? db.from("poll_options").select("id, post_id, position, label, media_type, mal_id, image_url, vote_count").in("post_id", pollIds).order("position") : Promise.resolve({ data: [] }),
    viewerId && pollIds.length ? db.from("poll_votes").select("post_id, option_id").eq("user_id", viewerId).in("post_id", pollIds) : Promise.resolve({ data: [] }),
    viewerId ? db.from("user_settings").select("spoiler_mode").eq("user_id", viewerId).maybeSingle() : Promise.resolve({ data: null }),
    quoteIds.length && depth === 0 ? db.from("posts").select(POST_COLS).in("id", quoteIds) : Promise.resolve({ data: [] }),
    viewerId ? db.from("follows").select("follower_id, following_id").eq("status", "accepted")
      .or(`and(following_id.eq.${viewerId},follower_id.in.(${authorIds.join(",")})),and(follower_id.eq.${viewerId},following_id.in.(${authorIds.join(",")}))`)
      : Promise.resolve({ data: [] }),
  ]);

  const tagRows = (tags.data ?? []) as TagRow[];
  const mediaKeys = new Set<string>();
  for (const t of tagRows) mediaKeys.add(`${t.media_type}:${t.mal_id}`);
  for (const r of rows) if (r.spoiler_mal_id) mediaKeys.add(`${r.spoiler_media_type}:${r.spoiler_mal_id}`);

  let progress: ProgressMap = new Map();
  if (viewerId && mediaKeys.size) {
    const malIds = [...new Set([...mediaKeys].map((k) => Number(k.split(":")[1])))];
    const { data } = await db.from("list_entries").select("media_type, mal_id, status, progress").eq("user_id", viewerId).in("mal_id", malIds);
    progress = buildProgressMap(data ?? []);
  }

  const profileMap = new Map<string, ProfileLite>();
  for (const a of authors.data ?? []) {
    profileMap.set(a.id, { id: a.id, username: a.username, displayName: a.display_name, avatarUrl: a.avatar_url });
  }
  const tagsByPost = new Map<string, TagRow[]>();
  for (const t of tagRows) tagsByPost.set(t.post_id, [...(tagsByPost.get(t.post_id) ?? []), t]);
  const reactionMap = new Map((myReactions.data ?? []).map((r: { post_id: string; kind: ReactionKind }) => [r.post_id, r.kind]));
  const bookmarkSet = new Set((myBookmarks.data ?? []).map((b: { post_id: string }) => b.post_id));
  const guildMap = new Map((guilds.data ?? []).map((g: { id: string; name: string; slug: string }) => [g.id, g]));
  const authorFollowsViewer = new Set<string>();
  const viewerFollowsAuthor = new Set<string>();
  for (const f of (followRows.data ?? []) as { follower_id: string; following_id: string }[]) {
    if (f.following_id === viewerId) authorFollowsViewer.add(f.follower_id);
    if (f.follower_id === viewerId) viewerFollowsAuthor.add(f.following_id);
  }
  const mode = ((settings.data as { spoiler_mode?: SpoilerMode } | null)?.spoiler_mode ?? "progress") as SpoilerMode;

  const pollMap = new Map<string, PollView>();
  const now = Date.now();
  const votesByPoll = new Map<string, string[]>();
  for (const v of (myVotes.data ?? []) as { post_id: string; option_id: string }[]) {
    votesByPoll.set(v.post_id, [...(votesByPoll.get(v.post_id) ?? []), v.option_id]);
  }
  for (const p of (polls.data ?? []) as { post_id: string; question: string; multi: boolean; max_choices: number; closes_at: string; results_visibility: string; voter_count: number }[]) {
    const closed = new Date(p.closes_at).getTime() <= now;
    const viewerVotes = votesByPoll.get(p.post_id) ?? [];
    const isAuthor = rows.find((r) => r.id === p.post_id)?.author_id === viewerId;
    const showResults = p.results_visibility === "always" || closed || isAuthor
      || (p.results_visibility === "after_vote" && viewerVotes.length > 0);
    pollMap.set(p.post_id, {
      question: p.question, multi: p.multi, maxChoices: p.max_choices, closesAt: p.closes_at, closed,
      voterCount: p.voter_count, showResults, viewerVotes,
      options: ((pollOptions.data ?? []) as { id: string; post_id: string; label: string; media_type: "anime" | "manga" | null; mal_id: number | null; image_url: string | null; vote_count: number }[])
        .filter((o) => o.post_id === p.post_id)
        .map((o) => ({
          id: o.id,
          label: o.label,
          media: o.mal_id && o.media_type ? { mediaType: o.media_type, malId: o.mal_id, title: o.label, imageUrl: o.image_url ?? "" } : null,
          votes: showResults ? o.vote_count : null,
        })),
    });
  }

  const quotedViews = new Map<string, PostView>();
  if (quoted.data?.length) {
    for (const q of await hydratePosts(ctx, quoted.data as unknown as PostRow[], depth + 1)) quotedViews.set(q.id, q);
  }

  return rows.map((r) => {
    const isAuthor = r.author_id === viewerId;
    const ptags = tagsByPost.get(r.id) ?? [];
    const media: MediaLite[] = ptags.map((t) => ({ mediaType: t.media_type, malId: t.mal_id, title: t.title, imageUrl: t.image_url }));
    const spoilerTitle = ptags.find((t) => t.media_type === r.spoiler_media_type && t.mal_id === r.spoiler_mal_id)?.title;
    const spoiler = spoilerState(r, { isAuthor, mode, progress, mediaTitle: spoilerTitle });
    const canReply = !!viewerId && r.state === "published" && (
      isAuthor || r.reply_policy === "everyone"
      || (r.reply_policy === "following" && authorFollowsViewer.has(r.author_id))
      || (r.reply_policy === "mutuals" && authorFollowsViewer.has(r.author_id) && viewerFollowsAuthor.has(r.author_id))
    );
    const guild = r.guild_id ? guildMap.get(r.guild_id) : undefined;
    return {
      id: r.id,
      kind: r.kind,
      author: profileMap.get(r.author_id) ?? { id: r.author_id, username: "unknown", displayName: "Unknown", avatarUrl: null },
      segments: r.state === "deleted" ? [{ t: "text", v: "[deleted]" }] : parseBody(r.body, isAuthor ? Infinity : spoilerProgressFor(r, progress)),
      media,
      poll: pollMap.get(r.id),
      quoted: r.repost_of_id ? (quotedViews.get(r.repost_of_id) ?? { unavailable: true as const }) : undefined,
      parentId: r.parent_id,
      rootId: r.root_id,
      depth: r.depth,
      guild: guild ? { id: guild.id, name: guild.name, slug: guild.slug } : undefined,
      audience: r.audience,
      contentWarning: r.content_warning,
      spoiler,
      state: r.state,
      counts: {
        replies: r.reply_count, thread: r.thread_count, reactions: r.reaction_counts ?? {},
        reactionTotal: r.reaction_count, reposts: r.repost_count,
      },
      viewer: { reaction: reactionMap.get(r.id) ?? null, bookmarked: bookmarkSet.has(r.id), canReply, isAuthor },
      createdAt: r.created_at,
      editedAt: r.edited_at,
    } satisfies PostView;
  });
}

export async function getPostRow(db: SupabaseClient, id: string): Promise<PostRow> {
  const { data } = await db.from("posts").select(POST_COLS).eq("id", id).maybeSingle();
  if (!data) throw notFound("That post");
  return data as unknown as PostRow;
}

// ─── Create ─────────────────────────────────────────────────────────────────

export interface CreatePostInput {
  kind: "text" | "poll" | "repost";
  body: string;
  parentId?: string;
  repostOfId?: string;
  guildId?: string;
  audience: Audience;
  replyPolicy: "everyone" | "following" | "mutuals" | "nobody";
  mediaTags: MediaRef[];
  spoiler: { ref: MediaRef; unit: number | null } | null;
  contentWarning?: string;
  poll?: {
    question: string;
    options: { label: string; media?: MediaRef }[];
    multi: boolean;
    maxChoices: number;
    closesInHours: number;
    resultsVisibility: "after_vote" | "after_close" | "always";
  };
}

export function parseCreatePost(b: Record<string, unknown>): CreatePostInput {
  const kind = oneOf(b.kind, "kind", ["text", "poll", "repost"] as const, "text");
  const spoilerRaw = b.spoiler as Record<string, unknown> | null | undefined;
  const pollRaw = b.poll as Record<string, unknown> | undefined;
  const input: CreatePostInput = {
    kind,
    body: str(b.body ?? "", "body", { max: 5000 }) ?? "",
    parentId: uuid(b.parentId, "parentId", true),
    repostOfId: uuid(b.repostOfId, "repostOfId", true),
    guildId: uuid(b.guildId, "guildId", true),
    audience: oneOf(b.audience, "audience", ["public", "followers", "guild"] as const, "public"),
    replyPolicy: oneOf(b.replyPolicy, "replyPolicy", ["everyone", "following", "mutuals", "nobody"] as const, "everyone"),
    mediaTags: arr(b.mediaTags, "mediaTags", 4, (m, i) => mediaRef(m, `mediaTags[${i}]`)),
    spoiler: spoilerRaw
      ? { ref: mediaRef(spoilerRaw, "spoiler"), unit: int(spoilerRaw.unit, "spoiler.unit", { min: 1, max: 100000, optional: true }) ?? null }
      : null,
    contentWarning: str(b.contentWarning, "contentWarning", { max: 100, optional: true }),
  };
  if (kind === "poll") {
    if (!pollRaw || typeof pollRaw !== "object") throw badRequest("poll is required for a poll post.");
    const options = arr(pollRaw.options, "poll.options", 6, (o, i) => {
      const oo = (o ?? {}) as Record<string, unknown>;
      return {
        label: str(oo.label ?? "", `poll.options[${i}].label`, { max: 100 }) ?? "",
        media: oo.media ? mediaRef(oo.media, `poll.options[${i}].media`) : undefined,
      };
    });
    if (options.length < 2) throw badRequest("A poll needs at least 2 options.");
    if (options.some((o) => !o.label && !o.media)) throw badRequest("Every poll option needs a label or a title.");
    const multi = bool(pollRaw.multi, "poll.multi", false);
    input.poll = {
      question: str(pollRaw.question, "poll.question", { min: 1, max: 300 }),
      options,
      multi,
      maxChoices: multi ? int(pollRaw.maxChoices, "poll.maxChoices", { min: 2, max: options.length, optional: true }) ?? options.length : 1,
      closesInHours: int(pollRaw.closesInHours, "poll.closesInHours", { min: 1, max: 24 * 14 })!,
      resultsVisibility: oneOf(pollRaw.resultsVisibility, "poll.resultsVisibility", ["after_vote", "after_close", "always"] as const, "after_vote"),
    };
  }
  if (kind === "text" && !input.body) throw badRequest("Write something first.");
  if (kind === "repost" && !input.repostOfId) throw badRequest("repostOfId is required for a repost.");
  return input;
}

function escapeIlike(s: string) {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export async function createPost(actor: Actor, input: CreatePostInput): Promise<{ post: PostView; state: string }> {
  const { admin, db } = actor;
  const isReply = !!input.parentId;
  assertCapability(actor, isReply ? "reply" : "post");
  if (input.kind === "poll") assertCapability(actor, "poll");
  if (input.kind === "poll" && isReply) throw badRequest("Polls can't be replies.");
  await rateLimit(actor, isReply ? "reply" : "post");

  let parent: PostRow | null = null;
  let root: PostRow | null = null;
  let audience: Audience = input.audience;
  let guildId: string | null = input.guildId ?? null;
  let spoiler = input.spoiler;

  if (input.parentId) {
    parent = await getPostRow(db, input.parentId); // RLS: must be visible to the replier
    if (parent.state !== "published") throw forbidden("That post isn't accepting replies.");
    const policy = parent.reply_policy as "everyone" | "following" | "mutuals" | "nobody";
    if (!(await canReach(actor, parent.author_id, policy))) {
      throw forbidden("The author has limited who can reply to this post.");
    }
    root = parent.root_id ? await getPostRow(db, parent.root_id).catch(() => null) : parent;
    audience = parent.audience; // replies stay inside the parent's audience
    guildId = parent.guild_id;
    // Implicit spoiler context: replies inherit the thread's spoiler unless they set their own.
    if (!spoiler && root?.spoiler_mal_id && root.spoiler_media_type) {
      spoiler = { ref: { mediaType: root.spoiler_media_type as "anime" | "manga", malId: root.spoiler_mal_id }, unit: root.spoiler_unit };
    }
  }

  if (guildId && !parent) {
    const { data: member } = await admin.from("guild_members").select("user_id").eq("guild_id", guildId).eq("user_id", actor.id).maybeSingle();
    if (!member) throw forbidden("Join the guild to post in it.");
    audience = "guild";
  }
  if (audience === "guild" && !guildId) throw badRequest("Guild posts need a guildId.");

  let repostOf: PostRow | null = null;
  if (input.repostOfId) {
    repostOf = await getPostRow(db, input.repostOfId);
    if (repostOf.audience !== "public" || repostOf.state !== "published") throw forbidden("That post can't be shared.");
    if (repostOf.kind === "repost" && !repostOf.body) throw badRequest("Share the original post instead.");
  }

  // Media tags (+ the spoiler media, which must be tagged)
  const refs = [...input.mediaTags];
  if (spoiler && !refs.some((r) => mediaKey(r) === mediaKey(spoiler!.ref))) refs.unshift(spoiler.ref);
  if (input.poll) for (const o of input.poll.options) if (o.media && !refs.some((r) => mediaKey(r) === mediaKey(o.media!))) refs.push(o.media);
  const uniqueRefs = refs.filter((r, i) => refs.findIndex((x) => mediaKey(x) === mediaKey(r)) === i);
  if (uniqueRefs.length > 10) throw badRequest("Too many titles in one post.");
  const media = await resolveMedia(uniqueRefs);
  if (actor.isTeen && media.some((m) => m.isAdult)) throw forbidden("That title isn't available on your account.");

  const facts = extractFacts(input.body + (input.poll ? `\n${input.poll.question}` : ""));
  const verdict = input.body || input.poll ? await checkContent(actor, input.body + (input.poll ? `\n${input.poll.question}\n${input.poll.options.map((o) => o.label).join("\n")}` : "")) : { state: "published" as const, signals: {} };

  // Mentions: only people the author is allowed to reach get linked + notified.
  let mentionIds: string[] = [];
  if (facts.mentions.length) {
    const { data: found } = await admin.from("profiles").select("id, username")
      .or(facts.mentions.map((m) => `username.ilike.${escapeIlike(m)}`).join(","));
    const { data: policies } = await admin.from("user_settings").select("user_id, mention_policy").in("user_id", (found ?? []).map((f) => f.id));
    const policyMap = new Map((policies ?? []).map((p) => [p.user_id, p.mention_policy]));
    for (const f of found ?? []) {
      if (f.id === actor.id) continue;
      if (await canReach(actor, f.id, (policyMap.get(f.id) ?? "everyone") as "everyone")) mentionIds.push(f.id);
    }
    mentionIds = [...new Set(mentionIds)];
  }

  const insert = {
    author_id: actor.id,
    kind: input.kind,
    body: input.body,
    parent_id: parent?.id ?? null,
    root_id: parent ? (parent.root_id ?? parent.id) : null,
    depth: parent ? parent.depth + 1 : 0,
    guild_id: guildId,
    audience,
    repost_of_id: repostOf?.id ?? null,
    spoiler_media_type: spoiler?.ref.mediaType ?? null,
    spoiler_mal_id: spoiler?.ref.malId ?? null,
    spoiler_unit: spoiler?.unit ?? null,
    has_inline_spoilers: facts.hasInlineSpoilers,
    content_warning: input.contentWarning ?? null,
    reply_policy: input.replyPolicy,
    state: verdict.state,
  };
  const row = must(await admin.from("posts").insert(insert).select(POST_COLS).single(), "insert post") as unknown as PostRow;

  const writes: PromiseLike<unknown>[] = [];
  if (media.length) {
    writes.push(admin.from("post_media_tags").insert(media.map((m) => ({
      post_id: row.id, media_type: m.mediaType, mal_id: m.malId, title: m.title, image_url: m.imageUrl,
      genres: m.genres, is_adult: m.isAdult,
    }))));
  }
  if (mentionIds.length) writes.push(admin.from("post_mentions").insert(mentionIds.map((u) => ({ post_id: row.id, user_id: u }))));
  if (facts.hashtags.length) writes.push(admin.from("post_hashtags").insert(facts.hashtags.map((t) => ({ post_id: row.id, tag: t.slice(0, 50) }))));
  if (input.poll) {
    const p = input.poll;
    const res = await admin.from("polls").insert({
      post_id: row.id, question: p.question, multi: p.multi, max_choices: p.maxChoices,
      closes_at: new Date(Date.now() + p.closesInHours * 3600_000).toISOString(), results_visibility: p.resultsVisibility,
    });
    must(res, "insert poll");
    writes.push(admin.from("poll_options").insert(p.options.map((o, i) => {
      const m = o.media ? media.find((x) => mediaKey(x) === mediaKey(o.media!)) : undefined;
      return { post_id: row.id, position: i, label: o.label || m?.title || "", media_type: m?.mediaType ?? null, mal_id: m?.malId ?? null, image_url: m?.imageUrl ?? null };
    })));
  }
  const results = await Promise.all(writes);
  for (const r of results as { error: { message: string } | null }[]) if (r?.error) console.error("[social] post child write:", r.error.message);

  if (verdict.state === "pending_review") {
    await openAutoCase(actor, row.id, verdict.signals);
  } else {
    const preview = previewText(input.body || input.poll?.question || "");
    const side: Promise<unknown>[] = [];
    if (parent) side.push(notify(admin, { recipient: parent.author_id, type: "reply", groupKey: `reply:${parent.id}`, actor: actor.id, subjectType: "post", subjectId: row.id, preview: spoiler ? "contains spoilers" : preview }));
    if (repostOf) side.push(notify(admin, { recipient: repostOf.author_id, type: "repost", groupKey: `repost:${repostOf.id}`, actor: actor.id, subjectType: "post", subjectId: repostOf.id }));
    for (const u of mentionIds) {
      if (u === parent?.author_id) continue;
      side.push(notify(admin, { recipient: u, type: "mention", groupKey: `mention:${row.id}`, actor: actor.id, subjectType: "post", subjectId: row.id, preview: spoiler ? "contains spoilers" : preview }));
    }
    side.push(logActivity(admin, { actor: actor.id, verb: isReply ? "reply.created" : "post.created", objectType: "post", objectId: row.id, mediaType: media[0]?.mediaType, malId: media[0]?.malId }));
    await Promise.all(side);
  }

  const [view] = await hydratePosts({ viewerId: actor.id, db: actor.admin }, [row]);
  return { post: view, state: verdict.state };
}

// ─── Edit / delete ──────────────────────────────────────────────────────────

const EDIT_WINDOW_MS = 24 * 3600_000;

export async function editPost(actor: Actor, id: string, b: Record<string, unknown>): Promise<PostView> {
  const row = await getPostRow(actor.admin, id);
  if (row.author_id !== actor.id) throw forbidden("You can only edit your own posts.");
  if (row.state === "removed" || row.state === "deleted") throw forbidden("This post can't be edited.");
  if (Date.now() - new Date(row.created_at).getTime() > EDIT_WINDOW_MS) throw forbidden("Posts can only be edited for 24 hours.");
  await rateLimit(actor, row.parent_id ? "reply" : "post");

  const body = b.body !== undefined ? str(b.body, "body", { max: 5000 }) : row.body;
  if (!body && row.kind === "text") throw badRequest("Write something first.");
  const contentWarning = b.contentWarning !== undefined ? (str(b.contentWarning, "contentWarning", { max: 100, optional: true }) ?? null) : row.content_warning;
  const verdict = body !== row.body ? await checkContent(actor, body) : { state: row.state as "published", signals: {} };
  const facts = extractFacts(body);

  if (body !== row.body) must(await actor.admin.from("post_edits").insert({ post_id: id, body: row.body }), "save edit history");
  const updated = must(await actor.admin.from("posts").update({
    body, content_warning: contentWarning, has_inline_spoilers: facts.hasInlineSpoilers, edited_at: new Date().toISOString(),
    state: verdict.state === "pending_review" ? "pending_review" : row.state,
  }).eq("id", id).select(POST_COLS).single(), "update post") as unknown as PostRow;
  await actor.admin.from("post_hashtags").delete().eq("post_id", id);
  if (facts.hashtags.length) await actor.admin.from("post_hashtags").insert(facts.hashtags.map((t) => ({ post_id: id, tag: t.slice(0, 50) })));
  if (verdict.state === "pending_review") await openAutoCase(actor, id, verdict.signals);

  const [view] = await hydratePosts({ viewerId: actor.id, db: actor.admin }, [updated]);
  return view;
}

export async function deletePost(actor: Actor, id: string) {
  const row = await getPostRow(actor.admin, id);
  if (row.author_id !== actor.id) throw forbidden("You can only delete your own posts.");
  if (row.state === "deleted") return;
  must(await actor.admin.from("posts").update({ state: "deleted", body: "", deleted_at: new Date().toISOString() }).eq("id", id), "delete post");
  await actor.admin.from("post_media_tags").delete().eq("post_id", id);
}

// ─── Threads ────────────────────────────────────────────────────────────────

export type ThreadSort = "top" | "new" | "oldest";

function topScore(p: PostView) {
  const pos = p.counts.reactionTotal + 2 * p.counts.replies;
  const n = pos + 5;
  const phat = pos / n;
  return (phat + 1.9208 / n - 1.96 * Math.sqrt((phat * (1 - phat) + 0.9604 / n) / n)) / (1 + 3.8416 / n);
}

export async function getThread(ctx: HydrateCtx & { admin: SupabaseClient }, postId: string, sort: ThreadSort) {
  const focus = await getPostRow(ctx.db, postId);
  const rootId = focus.root_id ?? focus.id;
  const rootRow = rootId === focus.id ? focus : await getPostRow(ctx.db, rootId).catch(() => null);

  const { data: replyRows } = await ctx.db.from("posts").select(POST_COLS).eq("root_id", rootId).order("created_at").limit(500);
  const { filterAdult } = await import("./feed");
  if (rootRow && (await filterAdult(ctx.db, ctx.viewerId, [rootRow])).length === 0) {
    throw forbidden("This post is about a title that isn't available on your account.");
  }
  const visible = await filterAdult(ctx.db, ctx.viewerId, (replyRows ?? []) as unknown as PostRow[]);
  const views = await hydratePosts(ctx, rootRow ? [rootRow, ...visible] : visible);
  const byId = new Map<string, ThreadNode>(views.map((v) => [v.id, { ...v, children: [] }]));

  // Deleted/hidden replies that still have visible children become placeholders
  // so the conversation keeps its shape.
  const missingParents = new Set(visible.map((r) => r.parent_id).filter((p): p is string => !!p && !byId.has(p)));
  if (missingParents.size) {
    const { data: ghosts } = await ctx.admin.from("posts").select("id, parent_id, depth, root_id, created_at").in("id", [...missingParents]);
    for (const g of ghosts ?? []) {
      byId.set(g.id, {
        id: g.id, kind: "text", author: { id: "", username: "", displayName: null, avatarUrl: null },
        segments: [{ t: "text", v: "[this reply isn't available]" }], media: [], parentId: g.parent_id, rootId: g.root_id, depth: g.depth,
        audience: "public", contentWarning: null, spoiler: { hidden: false }, state: "unavailable",
        counts: { replies: 0, thread: 0, reactions: {}, reactionTotal: 0, reposts: 0 },
        viewer: { reaction: null, bookmarked: false, canReply: false, isAuthor: false },
        createdAt: g.created_at, editedAt: null, children: [],
      });
    }
  }

  let root: ThreadNode | null = rootRow ? byId.get(rootRow.id) ?? null : null;
  for (const node of byId.values()) {
    if (node.id === rootId) continue;
    const parent = node.parentId ? byId.get(node.parentId) : root;
    if (parent) parent.children.push(node);
    else if (root) root.children.push(node);
  }
  const cmp = sort === "new"
    ? (a: ThreadNode, b: ThreadNode) => b.createdAt.localeCompare(a.createdAt)
    : sort === "oldest"
      ? (a: ThreadNode, b: ThreadNode) => a.createdAt.localeCompare(b.createdAt)
      : (a: ThreadNode, b: ThreadNode) => topScore(b) - topScore(a);
  const sortRec = (n: ThreadNode) => { n.children.sort(cmp); n.children.forEach(sortRec); };
  if (!root) {
    root = {
      ...byId.get(focus.id)!, segments: [{ t: "text", v: "[the original post isn't available]" }],
    };
  }
  sortRec(root);
  return { root, focusId: focus.id };
}
