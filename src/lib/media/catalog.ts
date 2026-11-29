import { createPublicClient } from "@/lib/supabase/public";
import { getAdminClient } from "@/lib/supabase/admin";
import type { Anime, MediaType, SearchResult } from "./types";

// ── Media catalog ────────────────────────────────────────────────────────────
// Our own copy of provider metadata in Postgres (supabase/migrations/001_media_catalog.sql).
// Reads use the anon client (public RLS); writes need the service role. Every
// function swallows errors and returns null/void, so a missing table or key
// just means "no catalog" and the app behaves as if it were provider-only.

const DAY = 24 * 60 * 60 * 1000;
const TTL_AIRING = DAY;
const TTL_DEFAULT = 7 * DAY;

export interface MediaRow {
  mal_id: number;
  media_type: MediaType;
  title: string;
  title_english: string | null;
  synopsis: string | null;
  episodes: number | null;
  chapters: number | null;
  volumes: number | null;
  score: number | string | null;
  status: string;
  year: number | null;
  aired_from: string | null;
  aired_string: string;
  broadcast: Anime["broadcast"];
  image_url: string;
  image_large_url: string;
  genres: Anime["genres"];
  source: string;
  fetched_at: string;
}

export function rowToAnime(r: MediaRow): Anime {
  return {
    mal_id: r.mal_id,
    mediaType: r.media_type,
    title: r.title,
    title_english: r.title_english,
    images: { jpg: { image_url: r.image_url, large_image_url: r.image_large_url } },
    synopsis: r.synopsis,
    episodes: r.episodes,
    chapters: r.chapters,
    volumes: r.volumes,
    score: r.score == null ? null : Number(r.score),
    genres: r.genres ?? [],
    status: r.status,
    aired: { string: r.aired_string, from: r.aired_from },
    year: r.year,
    broadcast: r.broadcast,
  };
}

export function isStale(fetchedAt: string, status: string): boolean {
  const ttl = status === "Currently Airing" ? TTL_AIRING : TTL_DEFAULT;
  return Date.now() - new Date(fetchedAt).getTime() > ttl;
}

export async function readByMalId(
  malId: number,
  mediaType: MediaType
): Promise<{ anime: Anime; stale: boolean } | null> {
  try {
    const { data, error } = await createPublicClient()
      .from("media_with_mal")
      .select("*")
      .eq("mal_id", malId)
      .eq("media_type", mediaType)
      .maybeSingle<MediaRow>();
    if (error || !data) return null;
    return { anime: rowToAnime(data), stale: isStale(data.fetched_at, data.status) };
  } catch {
    return null;
  }
}

/** Several titles at once, returned in the order of `malIds` (missing ones skipped). */
export async function readManyByMalId(malIds: number[], mediaType: MediaType): Promise<Anime[]> {
  if (malIds.length === 0) return [];
  try {
    const { data, error } = await createPublicClient()
      .from("media_with_mal")
      .select("*")
      .in("mal_id", malIds)
      .eq("media_type", mediaType);
    if (error || !data) return [];
    const byId = new Map((data as MediaRow[]).map((r) => [r.mal_id, rowToAnime(r)]));
    return malIds.flatMap((id) => byId.get(id) ?? []);
  } catch {
    return [];
  }
}

export async function upsertMany(items: Anime[], source: string): Promise<void> {
  const admin = getAdminClient();
  if (!admin || items.length === 0) return;
  try {
    const { error } = await admin.rpc("upsert_media", { items, src: source });
    if (error) console.warn("[catalog] upsert failed:", error.message);
  } catch (e) {
    console.warn("[catalog] upsert failed:", e);
  }
}

export async function searchDb(
  q: string,
  page: number,
  mediaType: MediaType,
  perPage = 24
): Promise<SearchResult | null> {
  try {
    const { data, error } = await createPublicClient().rpc("search_media", {
      q,
      mtype: mediaType,
      lim: perPage + 1, // one extra to know if there's a next page
      off: (page - 1) * perPage,
    });
    if (error || !data) return null;
    const rows = data as MediaRow[];
    return {
      data: rows.slice(0, perPage).map(rowToAnime),
      pagination: { last_visible_page: rows.length > perPage ? page + 1 : page },
    };
  } catch {
    return null;
  }
}

/** Generic list read for outage fallbacks (top/season/genre/etc). */
export async function listDb(opts: {
  mediaType?: MediaType;
  status?: string;
  genre?: string;
  year?: number;
  limit: number;
  offset?: number;
}): Promise<Anime[] | null> {
  try {
    let query = createPublicClient().from("media_with_mal").select("*");
    if (opts.mediaType) query = query.eq("media_type", opts.mediaType);
    if (opts.status) query = query.eq("status", opts.status);
    if (opts.year) query = query.eq("year", opts.year);
    if (opts.genre) query = query.contains("genres", JSON.stringify([{ name: opts.genre }])); // jsonb needs a JSON string, not a PG array
    const offset = opts.offset ?? 0;
    const { data, error } = await query
      .order("score", { ascending: false, nullsFirst: false })
      .range(offset, offset + opts.limit - 1);
    if (error || !data) return null;
    return (data as MediaRow[]).map(rowToAnime);
  } catch {
    return null;
  }
}

/** Rows due for refresh, stalest first — used by the sync cron. */
export async function staleRows(
  limit: number
): Promise<{ mal_id: number; media_type: MediaType }[]> {
  const admin = getAdminClient();
  if (!admin) return [];
  const now = Date.now();
  const airingCutoff = new Date(now - TTL_AIRING).toISOString();
  const defaultCutoff = new Date(now - TTL_DEFAULT).toISOString();
  const { data, error } = await admin
    .from("media_with_mal")
    .select("mal_id, media_type")
    .or(
      `and(status.eq."Currently Airing",fetched_at.lt.${airingCutoff}),fetched_at.lt.${defaultCutoff}`
    )
    .order("fetched_at", { ascending: true })
    .limit(limit);
  if (error || !data) return [];
  return data as { mal_id: number; media_type: MediaType }[];
}
