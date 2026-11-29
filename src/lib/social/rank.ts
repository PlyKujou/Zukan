import type { FeedPreferences, RankReason } from "./types";

// For You ranking — pure functions so they can be tested and tuned.
//
//   score = Freshness × (w_rel·Rel + w_int·Int + w_eng·Eng + w_ctx·Ctx) × Penalties
//
// then a greedy diversity pass. See the social architecture memory for the
// rationale behind each weight.

export const WEIGHTS = { rel: 0.35, int: 0.3, eng: 0.2, ctx: 0.15 };
export const HALF_LIFE_H = { followed: 18, discovery: 10 };

export interface Candidate {
  id: string;
  source: "following" | "guild" | "interest" | "compat" | "trending" | "follow_reply";
  authorId: string;
  createdAt: string;
  media: string[];            // "anime:5114"
  genres: string[];
  reactionTotal: number;
  replies: number;
  bookmarks: number;
  reposts: number;
  impressions: number;
  isPoll: boolean;
  pollClosesAt?: string | null;
  viewerVoted?: boolean;
  isReplyToViewer: boolean;
  spoilerHidden: boolean;
  hasContentWarning: boolean;
  authorSpamScore: number;
  authorTrust: number;
  hasOpenCase: boolean;
  seenRecently: boolean;
}

export interface ViewerSignals {
  follows: Set<string>;
  mutuals: Set<string>;
  interactions: Map<string, number>;   // authorId → decayed interaction count (30d)
  compat: Map<string, number>;         // authorId → 0–100
  genreVec: Record<string, number>;    // L2-normalized
  mediaAffinity: Record<string, number>;
  watching: Set<string>;
  progressedToday: Set<string>;
  showLessAuthors: Map<string, number>; // authorId → days since feedback
  notInterestedMedia: Set<string>;
  prefs: FeedPreferences;
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** Wilson lower bound (95%) — rewards proven engagement, not tiny samples. */
export function wilson(positive: number, total: number): number {
  if (total <= 0) return 0;
  const z = 1.96;
  const p = Math.min(1, positive / total);
  const denom = 1 + (z * z) / total;
  const centre = p + (z * z) / (2 * total);
  const margin = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * total)) / total);
  return Math.max(0, (centre - margin) / denom);
}

export function freshness(c: Candidate, now: number): number {
  const ageH = Math.max(0, (now - new Date(c.createdAt).getTime()) / 3600_000);
  const h = c.source === "trending" || c.source === "compat" || c.source === "interest"
    ? HALF_LIFE_H.discovery : HALF_LIFE_H.followed;
  return Math.pow(2, -ageH / h);
}

export function relationship(c: Candidate, v: ViewerSignals): number {
  const follows = v.follows.has(c.authorId) ? 1 : 0;
  const mutual = v.mutuals.has(c.authorId) ? 1 : 0;
  const inter = (sigmoid((v.interactions.get(c.authorId) ?? 0) / 3) - 0.5) * 2; // 0..1
  const compat = (v.compat.get(c.authorId) ?? 0) / 100;
  return Math.min(1, 0.4 * follows + 0.3 * mutual + 0.3 * inter + 0.2 * compat);
}

export function interest(c: Candidate, v: ViewerSignals): number {
  // genre cosine: genreVec is normalized; the post's genres form a uniform unit vector
  let cos = 0;
  if (c.genres.length) {
    const w = 1 / Math.sqrt(c.genres.length);
    for (const g of c.genres) {
      const pref = v.prefs.genres[g] ?? 0;
      const mult = pref === 1 ? 1.5 : pref === -1 ? 0.3 : 1;
      cos += (v.genreVec[g] ?? 0) * w * mult;
    }
  }
  const aff = c.media.length ? Math.max(0, ...c.media.map((m) => v.mediaAffinity[m] ?? 0)) / 1.5 : 0;
  const watching = c.media.some((m) => v.watching.has(m)) ? 1 : 0;
  const raw = 0.5 * Math.max(0, cos) + 0.3 * Math.min(1, aff) + 0.2 * watching;
  return Math.min(1, c.media.length ? raw : raw * 0.5);
}

export function engagement(c: Candidate): number {
  if (c.impressions < 20) return 0.15; // prior so new posts aren't buried
  const positive = c.reactionTotal + 2 * c.replies + 3 * c.bookmarks + 1.5 * c.reposts;
  return wilson(positive, Math.max(c.impressions, positive));
}

export function context(c: Candidate, v: ViewerSignals, now: number): number {
  let x = 0;
  if (c.media.some((m) => v.progressedToday.has(m))) x += 0.3;
  if (c.isPoll && !c.viewerVoted && c.pollClosesAt) {
    const left = new Date(c.pollClosesAt).getTime() - now;
    if (left > 0 && left < 24 * 3600_000) x += 0.2;
  }
  if (c.isReplyToViewer) x += 0.2;
  return Math.min(1, x);
}

export function penalties(c: Candidate, v: ViewerSignals): number {
  let p = 1;
  if (c.spoilerHidden) p *= 0.2;
  if (c.hasContentWarning) p *= 0.8;
  const lessDays = v.showLessAuthors.get(c.authorId);
  if (lessDays !== undefined) p *= 0.4 + 0.6 * Math.min(1, lessDays / 30);
  if (c.media.some((m) => v.notInterestedMedia.has(m))) p *= 0.1;
  if (c.authorSpamScore > 0.5) p *= 1 - c.authorSpamScore;
  if (c.hasOpenCase) p *= 0.5;
  if (c.authorTrust === 0 && !v.follows.has(c.authorId)) p *= 0.6;
  if (c.seenRecently) p *= 0.3;
  return p;
}

export interface Scored {
  c: Candidate;
  score: number;
  reasons: RankReason[];
}

export function score(c: Candidate, v: ViewerSignals, now = Date.now()): Scored {
  const parts = {
    rel: relationship(c, v),
    int: v.prefs.personalized ? interest(c, v) : 0,
    eng: engagement(c),
    ctx: context(c, v, now),
  };
  const base = WEIGHTS.rel * parts.rel + WEIGHTS.int * parts.int + WEIGHTS.eng * parts.eng + WEIGHTS.ctx * parts.ctx;
  const s = freshness(c, now) * base * penalties(c, v);

  const reasons: RankReason[] = [];
  if (c.source === "following" || c.source === "follow_reply") reasons.push(c.source);
  if (c.source === "guild") reasons.push("guild");
  if (c.media.some((m) => v.watching.has(m))) reasons.push("watching");
  else if (parts.int > 0.3) reasons.push(c.source === "interest" ? "interest" : "genre");
  if (c.source === "compat") reasons.push("compat");
  if (c.source === "trending") reasons.push(parts.eng > 0.2 ? "popular" : "trending");
  return { c, score: s, reasons: reasons.slice(0, 3) };
}

/**
 * Greedy diversity re-rank:
 *  - no more than 2 consecutive posts from the same author, ≤ 3 per author per page
 *  - ≤ 3 posts per media per page unless the viewer is watching it
 *  - at least `followFloor` of each page from follows/guilds (when available)
 */
export function diversify(scored: Scored[], v: ViewerSignals, pageSize = 20): Scored[] {
  const remaining = [...scored].sort((a, b) => b.score - a.score);
  const out: Scored[] = [];
  const followFloor = (v.follows.size >= 20 ? 0.5 : 0.25) * (v.prefs.mix.following / 50);
  const fromFollows = (s: Scored) => ["following", "guild", "follow_reply"].includes(s.c.source);

  while (remaining.length) {
    const page = out.length % pageSize;
    const pageStart = out.length - page;
    const pageItems = out.slice(pageStart);
    const authorCount = new Map<string, number>();
    const mediaCount = new Map<string, number>();
    for (const s of pageItems) {
      authorCount.set(s.c.authorId, (authorCount.get(s.c.authorId) ?? 0) + 1);
      for (const m of s.c.media) mediaCount.set(m, (mediaCount.get(m) ?? 0) + 1);
    }
    const followShare = pageItems.filter(fromFollows).length;
    const needFollow = followShare < Math.ceil(followFloor * (page + 1)) && remaining.some(fromFollows);
    const lastTwo = out.slice(-2).map((s) => s.c.authorId);

    let pick = remaining.findIndex((s) => {
      if (needFollow && !fromFollows(s)) return false;
      if (lastTwo.length === 2 && lastTwo.every((a) => a === s.c.authorId)) return false;
      if ((authorCount.get(s.c.authorId) ?? 0) >= 3) return false;
      if (s.c.media.some((m) => !v.watching.has(m) && (mediaCount.get(m) ?? 0) >= 3)) return false;
      return true;
    });
    if (pick === -1) pick = 0; // constraints unsatisfiable — take the best remaining
    out.push(remaining.splice(pick, 1)[0]);
  }
  return out;
}
