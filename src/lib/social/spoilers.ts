import type { SpoilerInfo } from "./types";

export type SpoilerMode = "progress" | "hide_all" | "show_all";

/** key "anime:5114" → episodes/chapters seen. Completed = Infinity. Absent = 0. */
export type ProgressMap = Map<string, number>;

export interface ListRowForProgress {
  media_type: string;
  mal_id: number;
  status: string;
  progress: number | null;
}

export function buildProgressMap(rows: ListRowForProgress[]): ProgressMap {
  const m: ProgressMap = new Map();
  for (const r of rows) {
    const key = `${r.media_type}:${r.mal_id}`;
    m.set(key, r.status === "completed" ? Infinity : Math.max(0, r.progress ?? 0));
  }
  return m;
}

export interface SpoilerFields {
  spoiler_media_type: string | null;
  spoiler_mal_id: number | null;
  spoiler_unit: number | null;
  has_inline_spoilers: boolean;
}

/**
 * Decide whether a post is hidden behind a spoiler card for this viewer.
 *  - authors always see their own post
 *  - show_all: never hidden; hide_all: hidden whenever the post declares any spoiler
 *  - progress (default): hidden while the viewer's progress < spoiler unit;
 *    a whole-work spoiler (unit null) stays hidden until the viewer completes it
 */
export function spoilerState(
  post: SpoilerFields,
  opts: { isAuthor: boolean; mode: SpoilerMode; progress: ProgressMap; mediaTitle?: string },
): SpoilerInfo {
  if (!post.spoiler_mal_id || !post.spoiler_media_type || opts.isAuthor || opts.mode === "show_all") {
    return { hidden: false };
  }
  const key = `${post.spoiler_media_type}:${post.spoiler_mal_id}`;
  const progress = opts.progress.get(key) ?? 0;
  const unitWord = post.spoiler_media_type === "manga" ? "ch" : "ep";
  const label = `Spoilers: ${opts.mediaTitle ?? "this title"}${post.spoiler_unit ? ` · ${unitWord} ${post.spoiler_unit}` : ""}`;

  if (opts.mode === "hide_all") {
    return { hidden: true, reason: "hide_all", label, viewerProgress: progress };
  }
  const needed = post.spoiler_unit ?? Infinity;
  if (progress >= needed) return { hidden: false, label };
  return {
    hidden: true,
    reason: progress === 0 ? "unwatched" : "progress",
    label,
    viewerProgress: Number.isFinite(progress) ? progress : undefined,
  };
}

export function spoilerProgressFor(post: SpoilerFields, progress: ProgressMap): number {
  if (!post.spoiler_mal_id || !post.spoiler_media_type) return 0;
  return progress.get(`${post.spoiler_media_type}:${post.spoiler_mal_id}`) ?? 0;
}
