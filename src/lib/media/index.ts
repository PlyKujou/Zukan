import { anilist } from "./anilist";
import { kitsu } from "./kitsu";
import type { Anime, MediaProvider, MediaType, SearchResult, TopFilter } from "./types";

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
 * Returns the first result that passes `usable`; if none do, returns the last
 * non-null result seen (e.g. a legitimately empty list), else null.
 */
async function withFallback<T>(
  fn: (p: MediaProvider) => Promise<T | null>,
  usable: (v: T) => boolean
): Promise<T | null> {
  const ordered = [
    ...PROVIDERS.filter((p) => !isTripped(p.name)),
    ...PROVIDERS.filter((p) => isTripped(p.name)),
  ];

  let fallback: T | null = null;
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
    if (usable(value)) return value;
    fallback = value;
  }
  return fallback;
}

const nonEmpty = (a: unknown[]) => a.length > 0;

// ── Public API — same signatures the app already imports ─────────────────────

export function searchAnime(
  q: string,
  page = 1,
  mediaType: MediaType = "anime"
): Promise<SearchResult | null> {
  return withFallback<SearchResult>(
    (p) => p.search(q, page, mediaType),
    (r) => r.data.length > 0
  );
}

export async function getAnime(
  malId: number,
  mediaType: MediaType = "anime"
): Promise<{ data: Anime } | null> {
  const media = await withFallback<Anime>(
    (p) => p.getByMalId(malId, mediaType),
    () => true
  );
  return media ? { data: media } : null;
}

export async function getTopAnime(
  filter: TopFilter = "bypopularity",
  limit = 12,
  mediaType: MediaType = "anime"
): Promise<Anime[]> {
  return (await withFallback<Anime[]>((p) => p.top(filter, limit, mediaType), nonEmpty)) ?? [];
}

export async function getSeasonNow(limit = 12): Promise<Anime[]> {
  return (await withFallback<Anime[]>((p) => p.seasonNow(limit), nonEmpty)) ?? [];
}

export async function getAnimeByGenre(
  genre: string,
  limit = 14,
  mediaType: MediaType = "anime",
  page = 1
): Promise<Anime[]> {
  return (
    (await withFallback<Anime[]>((p) => p.byGenre(genre, limit, mediaType, page), nonEmpty)) ?? []
  );
}

export async function getTopMovies(limit = 14): Promise<Anime[]> {
  return (await withFallback<Anime[]>((p) => p.topMovies(limit), nonEmpty)) ?? [];
}

export async function getSeason(year: number, season: string): Promise<Anime[]> {
  return (await withFallback<Anime[]>((p) => p.season(year, season), nonEmpty)) ?? [];
}

export async function getSchedule(): Promise<Anime[]> {
  return (await withFallback<Anime[]>((p) => p.schedule(), nonEmpty)) ?? [];
}
