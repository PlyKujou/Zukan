import { anilist } from "./anilist";
import { kitsu } from "./kitsu";
import type { Anime, MediaProvider, MediaType, SearchResult, TopFilter } from "./types";
import { after } from "next/server";
import { listDb, readByMalId, searchDb, upsertMany } from "./catalog";

export * from "./types";

// Order = preference. AniList first (richer data, broadcast schedules), Kitsu as
// the fallback. Add more providers here and everything downstream benefits.
const PROVIDERS: MediaProvider[] = [anilist, kitsu];

// ── Circuit breaker ──────────────────────────────────────────────────────────
// A provider that returns null (unreachable) repeatedly gets pushed to the back
// of the line for a cooldown window, so we stop paying a failed round-trip on
// every request while it's down. It's never fully disabled — if every other
// provider also fails, we still try it as a last resort.

const TRIP_AFTER = 3;
const COOLDOWN_MS = 5 * 60 * 1000;
const breaker = new Map<string, { fails: number; until: number }>();

function isTripped(name: string): boolean {
  const b = breaker.get(name);
  return !!b && b.fails >= TRIP_AFTER && Date.now() < b.until;
}

function noteFail(name: string) {
  const b = breaker.get(name) ?? { fails: 0, until: 0 };
  b.fails += 1;
  if (b.fails >= TRIP_AFTER) b.until = Date.now() + COOLDOWN_MS;
  breaker.set(name, b);
}

function noteOk(name: string) {
  breaker.delete(name);
}
/**
 * Call `fn` against each provider in preference order (tripped ones last).
 * Returns the first result that passes `usable` along with the provider that
 * produced it; if none do, returns the last non-null result seen (e.g. a
 * legitimately empty list), else null.
 */
async function withFallback<T>(
  fn: (p: MediaProvider) => Promise<T | null>,
  usable: (v: T) => boolean
): Promise<{ value: T; source: string } | null> {
  const ordered = [
    ...PROVIDERS.filter((p) => !isTripped(p.name)),
    ...PROVIDERS.filter((p) => isTripped(p.name)),
  ];

  let fallback: { value: T; source: string } | null = null;
  for (const p of ordered) {
    let value: T | null = null;
    try {
      value = await fn(p);
    } catch {
      noteFail(p.name);
      continue;
    }
    if (value == null) {
      noteFail(p.name);
      continue;
    }
    noteOk(p.name);
    if (usable(value)) return { value, source: p.name };
    fallback = { value, source: p.name };
  }
  return fallback;
}

const nonEmpty = (a: unknown[]) => a.length > 0;

// ── Catalog write-through ────────────────────────────────────────────────────
// Every provider result is copied into our own catalog (see ./catalog.ts) so it
// grows from real usage and can serve pages when every provider is down. A
// per-instance memo skips re-writing titles we upserted recently.

const REMEMBER_MS = 60 * 60 * 1000;
const remembered = new Map<string, number>();

function remember(items: Anime[], source: string) {
  const now = Date.now();
  const fresh = items.filter((a) => {
    const key = `${a.mediaType}:${a.mal_id}`;
    if ((remembered.get(key) ?? 0) > now) return false;
    remembered.set(key, now + REMEMBER_MS);
    return true;
  });
  if (fresh.length === 0) return;
  const write = () => upsertMany(fresh, source);
  try {
    after(write); // runs after the response is sent
  } catch {
    void write(); // outside a request scope (scripts, build)
  }
}

/** Provider list with catalog write-through and a DB fallback on total failure. */
async function listWithCatalog(
  fn: (p: MediaProvider) => Promise<Anime[] | null>,
  dbFallback: () => Promise<Anime[] | null>
): Promise<Anime[]> {
  const res = await withFallback<Anime[]>(fn, nonEmpty);
  if (res && res.value.length > 0) {
    remember(res.value, res.source);
    return res.value;
  }
  return (await dbFallback()) ?? res?.value ?? [];
}

// ── Public API — same signatures the app already imports ─────────────────────

export async function searchAnime(
  q: string,
  page = 1,
  mediaType: MediaType = "anime"
): Promise<SearchResult | null> {
  const res = await withFallback<SearchResult>(
    (p) => p.search(q, page, mediaType),
    (r) => r.data.length > 0
  );
  if (res && res.value.data.length > 0) {
    remember(res.value.data, res.source);
    return res.value;
  }
  return (await searchDb(q, page, mediaType)) ?? res?.value ?? null;
}

export async function getAnime(
  malId: number,
  mediaType: MediaType = "anime"
): Promise<{ data: Anime } | null> {
  const cached = await readByMalId(malId, mediaType);
  if (cached && !cached.stale) return { data: cached.anime };

  const res = await withFallback<Anime>(
    (p) => p.getByMalId(malId, mediaType),
    () => true
  );
  if (res) {
    // Detail pages bypass the memo: a stale row should always get refreshed.
    remembered.delete(`${mediaType}:${malId}`);
    remember([res.value], res.source);
    return { data: res.value };
  }
  // Every provider is down — a stale copy beats a 404.
  return cached ? { data: cached.anime } : null;
}

/** Re-fetch one title from the providers and write it to the catalog (cron/backfill). */
export async function refreshAnime(malId: number, mediaType: MediaType): Promise<boolean> {
  const res = await withFallback<Anime>(
    (p) => p.getByMalId(malId, mediaType),
    () => true
  );
  if (!res) return false;
  await upsertMany([res.value], res.source);
  return true;
}

export function getTopAnime(
  filter: TopFilter = "bypopularity",
  limit = 12,
  mediaType: MediaType = "anime"
): Promise<Anime[]> {
  return listWithCatalog(
    (p) => p.top(filter, limit, mediaType),
    () =>
      listDb({
        mediaType,
        status: filter === "airing" ? "Currently Airing" : undefined,
        limit,
      })
  );
}

export function getSeasonNow(limit = 12): Promise<Anime[]> {
  return listWithCatalog(
    (p) => p.seasonNow(limit),
    () => listDb({ mediaType: "anime", status: "Currently Airing", limit })
  );
}

export function getAnimeByGenre(
  genre: string,
  limit = 14,
  mediaType: MediaType = "anime",
  page = 1
): Promise<Anime[]> {
  return listWithCatalog(
    (p) => p.byGenre(genre, limit, mediaType, page),
    () => listDb({ mediaType, genre, limit, offset: (page - 1) * limit })
  );
}

// The catalog doesn't store format (movie vs TV) or season, so these two have
// no meaningful DB fallback yet — they still write through, though.
export function getTopMovies(limit = 14): Promise<Anime[]> {
  return listWithCatalog((p) => p.topMovies(limit), async () => null);
}

export function getSeason(year: number, season: string): Promise<Anime[]> {
  return listWithCatalog((p) => p.season(year, season), async () => null);
}

export function getSchedule(): Promise<Anime[]> {
  return listWithCatalog(
    (p) => p.schedule(),
    async () =>
      (await listDb({ mediaType: "anime", status: "Currently Airing", limit: 200 }))?.filter(
        (a) => a.broadcast?.day
      ) ?? null
  );
}
