import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { ApiError, forbidden, unauthorized } from "./http";
import { extractFacts, normalizeForCompare } from "./text";

// The write pipeline every social mutation goes through:
//   requireActor → assertCapability → rateLimit → (route-specific block/policy
//   checks) → checkContent → write with the service role → side effects.

export interface Actor {
  id: string;
  username: string;
  isTeen: boolean;
  isModerator: boolean;
  trustLevel: number;
  restrictions: string[];
  hasBirthDate: boolean;
  createdAt: string;
  /** RLS-bound client acting as the user (reads). */
  db: SupabaseClient;
  /** Service-role client (writes, after checks). */
  admin: SupabaseClient;
}

export function adminOrThrow(): SupabaseClient {
  const admin = getAdminClient();
  if (!admin) throw new ApiError(503, "unavailable", "Social features are temporarily unavailable.");
  return admin;
}

/** Optional viewer for read endpoints. */
export async function getViewer(): Promise<{ id: string | null; db: SupabaseClient }> {
  const db = await createClient();
  const { data } = await db.auth.getUser();
  return { id: data.user?.id ?? null, db };
}

export async function requireActor(opts: { needsAge?: boolean; allowSuspended?: boolean } = { needsAge: true }): Promise<Actor> {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) throw unauthorized();
  const admin = adminOrThrow();

  const [{ data: profile }, { data: trust }, { data: priv }, { data: mod }] = await Promise.all([
    admin.from("profiles").select("username, is_teen, account_state").eq("id", user.id).maybeSingle(),
    admin.from("user_trust").select("level, restrictions, restricted_until").eq("user_id", user.id).maybeSingle(),
    admin.from("user_private").select("user_id").eq("user_id", user.id).maybeSingle(),
    admin.from("moderators").select("user_id").eq("user_id", user.id).maybeSingle(),
  ]);
  if (!profile) throw unauthorized();
  if (!opts.allowSuspended && (profile.account_state === "suspended" || profile.account_state === "deleted")) {
    throw forbidden("Your account is suspended. Check your notifications for details and how to appeal.");
  }
  if (opts.needsAge !== false && !priv) {
    throw new ApiError(428, "age_required", "Please confirm your date of birth before posting.");
  }

  const restrictedActive = trust?.restricted_until ? new Date(trust.restricted_until) > new Date() : false;
  return {
    id: user.id,
    username: profile.username,
    isTeen: profile.is_teen,
    isModerator: !!mod,
    trustLevel: trust?.level ?? 0,
    restrictions: restrictedActive || !trust?.restricted_until ? (trust?.restrictions ?? []) : [],
    hasBirthDate: !!priv,
    createdAt: user.created_at,
    db,
    admin,
  };
}

// ─── Capabilities by trust level ────────────────────────────────────────────

export type Capability = "post" | "reply" | "poll" | "link" | "follow" | "react" | "report" | "collab" | "direct_rec" | "dm";

export function assertCapability(actor: Actor, cap: Capability) {
  if (actor.restrictions.includes("read_only") && cap !== "report") {
    throw forbidden("Your account is temporarily read-only.");
  }
  if (actor.restrictions.includes("reply_only") && (cap === "post" || cap === "poll" || cap === "collab")) {
    throw forbidden("Your account can only reply right now.");
  }
  if (cap === "dm" && actor.restrictions.includes("no_dm")) {
    throw forbidden("Messaging is turned off on your account right now.");
  }
  if (cap === "poll" && actor.trustLevel < 1) {
    throw forbidden("Polls unlock after your first day and 5 list entries.");
  }
  if (cap === "link" && (actor.trustLevel < 1 || actor.restrictions.includes("no_links"))) {
    throw forbidden("Links unlock after your first day and 5 list entries.");
  }
}

// ─── Rate limits (token buckets in Postgres) ────────────────────────────────

type Bucket = "post" | "reply" | "follow" | "react" | "report" | "bookmark" | "vote" | "collab" | "direct_rec" | "feedback" | "dm" | "dm_new";

/** [capacity (burst), refill per hour] by trust level 0 / 1 / 2+ */
const LIMITS: Record<Bucket, [number, number][]> = {
  post:       [[3, 10 / 24], [10, 50 / 24], [20, 200 / 24]],
  reply:      [[5, 30 / 24], [20, 200 / 24], [40, 600 / 24]],
  follow:     [[10, 20 / 24], [30, 100 / 24], [60, 300 / 24]],
  react:      [[30, 200 / 24], [60, 1000 / 24], [120, 3000 / 24]],
  report:     [[5, 20 / 24], [10, 50 / 24], [20, 100 / 24]],
  bookmark:   [[30, 300 / 24], [60, 1000 / 24], [120, 3000 / 24]],
  vote:       [[20, 100 / 24], [40, 300 / 24], [80, 1000 / 24]],
  collab:     [[10, 50 / 24], [40, 300 / 24], [80, 1000 / 24]],
  direct_rec: [[3, 10 / 24], [10, 40 / 24], [20, 100 / 24]],
  feedback:   [[50, 500 / 24], [100, 1000 / 24], [200, 2000 / 24]],
  dm:         [[20, 200 / 24], [60, 1500 / 24], [120, 5000 / 24]],
  dm_new:     [[3, 5 / 24], [10, 30 / 24], [20, 80 / 24]],
};

export async function rateLimit(actor: Actor, bucket: Bucket) {
  if (actor.isModerator) return;
  const [capacity, perHour] = LIMITS[bucket][Math.min(actor.trustLevel, 2)];
  const { data, error } = await actor.admin.rpc("take_token", {
    uid: actor.id, p_bucket: bucket, capacity, per_hour: perHour,
  });
  if (error) {
    console.error("[social] rate limit check failed:", error.message);
    return; // fail open on infrastructure errors; abuse is still caught by moderation
  }
  if (data === false) {
    throw new ApiError(429, "rate_limited", "You're doing that too often. Take a breather and try again soon.", Math.ceil(3600 / perHour));
  }
}

// ─── Content checks ─────────────────────────────────────────────────────────

export interface ContentVerdict {
  state: "published" | "pending_review";
  signals: Record<string, number | string | boolean>;
}

const MAX_LINKS = [0, 2, 10];
const DENY_TERMS = (process.env.MODERATION_DENY_TERMS ?? "")
  .split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);

/**
 * Cheap, deterministic checks run before every post/reply is written.
 * Hard violations throw (400/403); suspicious content is published as
 * `pending_review` with signals recorded on an auto-opened mod case.
 *
 * Hook point for a classifier: add a provider call here and fold its score
 * into `signals` / `state`.
 */
export async function checkContent(actor: Actor, body: string): Promise<ContentVerdict> {
  const facts = extractFacts(body);
  const signals: ContentVerdict["signals"] = {};

  const linkCap = actor.restrictions.includes("no_links") ? 0 : MAX_LINKS[Math.min(actor.trustLevel, 2)];
  if (facts.links.length > linkCap) {
    throw forbidden(
      linkCap === 0
        ? "Links unlock after your first day and 5 list entries."
        : `You can include at most ${linkCap} links in a post.`,
    );
  }
  if (facts.mentions.length > 10) throw forbidden("You can mention at most 10 people in a post.");
  if (facts.hashtags.length > 10) throw forbidden("You can use at most 10 hashtags in a post.");

  // Duplicate posting: the same normalized text by this author within an hour.
  const norm = normalizeForCompare(body);
  if (norm.length >= 20) {
    const since = new Date(Date.now() - 3600_000).toISOString();
    const { data: recent } = await actor.admin
      .from("posts").select("body").eq("author_id", actor.id).gte("created_at", since).limit(30);
    const dupes = (recent ?? []).filter((r) => normalizeForCompare(r.body) === norm).length;
    if (dupes >= 2) throw forbidden("You've already posted that. Try saying something new.");
    if (dupes === 1) signals.duplicate = true;
  }

  // Spam heuristic: links from brand-new accounts, shouting, repeated chars.
  let spam = 0;
  const letters = body.replace(/[^A-Za-z]/g, "");
  if (letters.length > 30 && letters.replace(/[^A-Z]/g, "").length / letters.length > 0.8) spam += 0.3;
  if (/(.)\1{9,}/u.test(body)) spam += 0.2;
  if (facts.links.length > 0 && actor.trustLevel === 0) spam += 0.4;
  if (signals.duplicate) spam += 0.3;
  if (facts.mentions.length >= 6) spam += 0.2;
  signals.spam = Math.round(spam * 100) / 100;

  const lowered = body.toLowerCase();
  const hit = DENY_TERMS.find((t) => lowered.includes(t));
  if (hit) signals.deny_term = true;

  const state = hit || spam >= 0.8 ? "pending_review" : "published";
  return { state, signals };
}

/** Open (or merge into) a moderation case for automatically flagged content. */
export async function openAutoCase(actor: Actor, postId: string, signals: ContentVerdict["signals"]) {
  const { error } = await actor.admin.from("mod_cases").insert({
    target_type: "post",
    target_id: postId,
    target_owner_id: actor.id,
    priority: signals.deny_term ? 1 : 2,
    top_reason: signals.deny_term ? "hate" : "spam",
    auto_signals: signals,
    report_count: 0,
    sla_due_at: new Date(Date.now() + (signals.deny_term ? 24 : 72) * 3600_000).toISOString(),
  });
  if (error && !error.message.includes("duplicate")) console.error("[social] auto case:", error.message);
}

/** Record an append-only activity (feeds, stats, trust). Never throws. */
export async function logActivity(
  admin: SupabaseClient,
  a: { actor: string; verb: string; objectType: string; objectId: string; mediaType?: string; malId?: number; meta?: object },
) {
  const { error } = await admin.from("activities").insert({
    actor_id: a.actor, verb: a.verb, object_type: a.objectType, object_id: a.objectId,
    media_type: a.mediaType ?? null, mal_id: a.malId ?? null, meta: a.meta ?? {},
  });
  if (error) console.warn("[social] activity log:", error.message);
}

/** Fire a grouped notification. Never throws — notifications are best-effort. */
export async function notify(
  admin: SupabaseClient,
  n: { recipient: string; type: string; groupKey: string; actor: string | null; subjectType?: string; subjectId?: string; preview?: string | null },
) {
  const { error } = await admin.rpc("notify", {
    p_recipient: n.recipient, p_type: n.type, p_group_key: n.groupKey, p_actor: n.actor,
    p_subject_type: n.subjectType ?? null, p_subject_id: n.subjectId ?? null, p_preview: n.preview ?? null,
  });
  if (error) console.warn("[social] notify:", error.message);
}

// ─── Relationship checks used by several routes ─────────────────────────────

export async function relationship(admin: SupabaseClient, a: string, b: string) {
  const [{ data: blocks }, { data: follows }] = await Promise.all([
    admin.from("blocks").select("blocker_id, blocked_id")
      .or(`and(blocker_id.eq.${a},blocked_id.eq.${b}),and(blocker_id.eq.${b},blocked_id.eq.${a})`),
    admin.from("follows").select("follower_id, following_id, status")
      .or(`and(follower_id.eq.${a},following_id.eq.${b}),and(follower_id.eq.${b},following_id.eq.${a})`),
  ]);
  const aFollowsB = (follows ?? []).some((f) => f.follower_id === a && f.status === "accepted");
  const bFollowsA = (follows ?? []).some((f) => f.follower_id === b && f.status === "accepted");
  return {
    blocked: (blocks ?? []).length > 0,
    aFollowsB,
    bFollowsA,
    mutual: aFollowsB && bFollowsA,
    aRequestedB: (follows ?? []).some((f) => f.follower_id === a && f.status === "pending"),
  };
}

/**
 * Policy check for "can `actor` reach `target` via <policy>" (replies, mentions,
 * direct recs, invites). Applies teen floors: a non-mutual adult can never reach
 * a teen through these channels.
 */
export async function canReach(
  actor: Actor,
  targetId: string,
  policy: "everyone" | "following" | "mutuals" | "nobody" | "none",
): Promise<boolean> {
  if (actor.id === targetId) return true;
  const rel = await relationship(actor.admin, actor.id, targetId);
  if (rel.blocked) return false;
  const { data: target } = await actor.admin.from("profiles").select("is_teen").eq("id", targetId).maybeSingle();
  if (target?.is_teen && !actor.isTeen && !rel.mutual) return false;
  switch (policy) {
    case "everyone": return true;
    case "following": return rel.bFollowsA; // target follows actor
    case "mutuals": return rel.mutual;
    default: return false;
  }
}
