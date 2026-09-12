import type { Anime, MediaProvider, MediaType, SearchResult, TopFilter } from "./types";
import { currentSeason } from "./types";

const BASE = "https://kitsu.io/api/edge";
const PAGE_MAX = 20; // Kitsu hard-caps page[limit] at 20

// Our genre labels → Kitsu category slugs. Anything not listed is skipped.
const CATEGORY_SLUG: Record<string, string> = {
  Action: "action",
  Adventure: "adventure",
  Comedy: "comedy",
  Drama: "drama",
  Fantasy: "fantasy",
  Horror: "horror",
  Mystery: "mystery",
  Romance: "romance",
  "Sci-Fi": "science-fiction",
  "Slice of Life": "slice-of-life",
  Supernatural: "supernatural",
  Psychological: "psychological",
  Sports: "sports",
  Mecha: "mecha",
  Historical: "historical",
  Isekai: "isekai",
  Shounen: "shounen",
  Shoujo: "shoujo",
  Seinen: "seinen",
  Josei: "josei",
};

const STATUS_MAP: Record<string, string> = {
  current: "Currently Airing",
  finished: "Finished Airing",
  tba: "Not yet aired",
  unreleased: "Not yet aired",
  upcoming: "Not yet aired",
};

interface JsonApiResource {
  id: string;
  type: string;
  attributes: Record<string, unknown>;
  relationships?: Record<string, { data?: { id: string; type: string } | { id: string; type: string }[] }>;
}

interface JsonApiDoc {
  data?: JsonApiResource | JsonApiResource[];
  included?: JsonApiResource[];
  meta?: { count?: number };
  errors?: unknown;
}

function malSite(mediaType: MediaType): string {
  return `myanimelist/${mediaType}`;
}

/** Build a query string with literal `[` / `]` in keys (Kitsu accepts them). */
function qs(params: Record<string, string | number>): string {
  return Object.entries(params)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join("&");
}

async function kfetch(path: string, revalidate: number): Promise<JsonApiDoc | null> {
  try {
    const res = await fetch(`${BASE}${path}`, {
      headers: { Accept: "application/vnd.api+json" },
      next: { revalidate },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as JsonApiDoc;
    if (json.errors) return null;
    return json;
  } catch {
    return null;
  }
}

type IncludedIndex = Map<string, JsonApiResource>;

function indexIncluded(doc: JsonApiDoc): IncludedIndex {
  const idx: IncludedIndex = new Map();
  for (const r of doc.included ?? []) idx.set(`${r.type}:${r.id}`, r);
  return idx;
}

function relList(
  resource: JsonApiResource,
  rel: string
): { id: string; type: string }[] {
  const data = resource.relationships?.[rel]?.data;
  if (!data) return [];
  return Array.isArray(data) ? data : [data];
}

function malIdFrom(resource: JsonApiResource, idx: IncludedIndex, mediaType: MediaType): number | null {
  const want = malSite(mediaType);
  for (const ref of relList(resource, "mappings")) {
    const m = idx.get(`mappings:${ref.id}`);
    if (m && m.attributes.externalSite === want) {
      const n = parseInt(String(m.attributes.externalId), 10);
      if (!Number.isNaN(n)) return n;
    }
  }
  return null;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function num(v: unknown): number | null {
  return typeof v === "number" ? v : null;
}

function mapKitsu(
  resource: JsonApiResource,
  idx: IncludedIndex,
  mediaType: MediaType,
  knownMalId?: number
): Anime | null {
  const malId = knownMalId ?? malIdFrom(resource, idx, mediaType);
  if (malId == null) return null;

  const a = resource.attributes;
  const titles = (a.titles ?? {}) as Record<string, string>;
  const poster = (a.posterImage ?? {}) as Record<string, string>;
  const canonical = str(a.canonicalTitle);
  const romaji = str(titles.en_jp) ?? canonical ?? str(titles.en) ?? "Untitled";
  const english = str(titles.en) ?? (canonical && canonical !== romaji ? canonical : null);

  const genres = relList(resource, "categories")
    .map((ref) => idx.get(`categories:${ref.id}`))
    .filter((c): c is JsonApiResource => Boolean(c))
    .map((c, i) => ({ mal_id: i + 1, name: String(c.attributes.title ?? "") }))
    .filter((g) => g.name)
    .slice(0, 8);

  const startDate = str(a.startDate);
  const yearNum = startDate ? parseInt(startDate.slice(0, 4), 10) : NaN;
  const rating = str(a.averageRating);
  const status = str(a.status);

  return {
    mal_id: malId,
    mediaType,
    title: romaji,
    title_english: english,
    images: {
      jpg: {
        image_url: poster.small || poster.medium || poster.original || poster.large || "",
        large_image_url: poster.large || poster.original || poster.medium || poster.small || "",
      },
    },
    synopsis: str(a.synopsis) ?? str(a.description),
    episodes: num(a.episodeCount),
    chapters: num(a.chapterCount),
    volumes: num(a.volumeCount),
    score: rating ? Math.round((parseFloat(rating) / 10) * 10) / 10 : null,
    genres,
    status: (status && STATUS_MAP[status]) || status || "",
    aired: { string: startDate ?? "", from: startDate },
    year: Number.isNaN(yearNum) ? null : yearNum,
    broadcast: null, // Kitsu has no broadcast-schedule data
  };
}

function mapMany(doc: JsonApiDoc, mediaType: MediaType): Anime[] {
  const list = Array.isArray(doc.data) ? doc.data : doc.data ? [doc.data] : [];
  const idx = indexIncluded(doc);
  return list
    .map((r) => mapKitsu(r, idx, mediaType))
    .filter((a): a is Anime => a !== null);
}

/**
 * Fetch a filtered list, paging in blocks of 20 (Kitsu's max) until `limit`
 * items are collected. `query` is everything after `?` except paging.
 * `startOffset` shifts the whole window (used to emulate page N).
 */
async function paged(
  query: string,
  limit: number,
  mediaType: MediaType,
  revalidate = 3600,
  startOffset = 0
): Promise<Anime[] | null> {
  const per = Math.min(limit, PAGE_MAX);
  const blocks = Math.ceil(limit / per);
  const out: Anime[] = [];
  let anySuccess = false;

  for (let b = 0; b < blocks; b++) {
    const paging = qs({ "page[limit]": per, "page[offset]": startOffset + b * per });
    const doc = await kfetch(`/${mediaType}?${query}&${paging}&include=mappings,categories`, revalidate);
    if (!doc) break;
    anySuccess = true;
    out.push(...mapMany(doc, mediaType));
    const returned = Array.isArray(doc.data) ? doc.data.length : doc.data ? 1 : 0;
    if (returned < per) break;
  }

  if (!anySuccess) return null;
  // de-dupe by mal_id, then trim
  const seen = new Set<number>();
  return out.filter((a) => !seen.has(a.mal_id) && seen.add(a.mal_id)).slice(0, limit);
}

export const kitsu: MediaProvider = {
  name: "kitsu",

  async search(q, page, mediaType): Promise<SearchResult | null> {
    const offset = (page - 1) * PAGE_MAX;
    const query = qs({
      "filter[text]": q,
      "page[limit]": PAGE_MAX,
      "page[offset]": offset,
    });
    const doc = await kfetch(`/${mediaType}?${query}&include=mappings,categories`, 60);
    if (!doc) return null;
    const data = mapMany(doc, mediaType);
    const total = doc.meta?.count ?? offset + data.length;
    return {
      data,
      pagination: { last_visible_page: Math.max(1, Math.ceil(total / PAGE_MAX)) },
    };
  },

  async getByMalId(malId, mediaType): Promise<Anime | null> {
    // Exact reverse lookup: MAL id → Kitsu resource
    const query = qs({
      "filter[externalSite]": malSite(mediaType),
      "filter[externalId]": malId,
    });
    const mapDoc = await kfetch(`/mappings?${query}&include=item`, 86400);
    if (!mapDoc) return null;
    const item = (mapDoc.included ?? []).find((r) => r.type === mediaType);
    if (!item) return null;

    // Re-fetch the full record so we get categories + all mappings
    const full = await kfetch(`/${mediaType}/${item.id}?include=mappings,categories`, 86400);
    if (full && !Array.isArray(full.data) && full.data) {
      const mapped = mapKitsu(full.data, indexIncluded(full), mediaType, malId);
      if (mapped) return mapped;
    }
    // Fall back to the lean record from the mappings call
    return mapKitsu(item, indexIncluded(mapDoc), mediaType, malId);
  },

  async top(filter, limit, mediaType): Promise<Anime[] | null> {
    // "favorite" == "top rated all time"; others == popularity
    const sort =
      filter === "favorite" ? "ratingRank" : filter === "airing" ? "-userCount" : "-userCount";
    const parts = [qs({ sort })];
    if (filter === "airing") parts.push(qs({ "filter[status]": "current" }));
    return paged(parts.join("&"), limit, mediaType);
  },

  async seasonNow(limit): Promise<Anime[] | null> {
    const { season, year } = currentSeason();
    const query = qs({
      "filter[season]": season.toLowerCase(),
      "filter[seasonYear]": year,
      sort: "-userCount",
    });
    return paged(query, limit, "anime");
  },

  async byGenre(genre, limit, mediaType, page): Promise<Anime[] | null> {
    const slug = CATEGORY_SLUG[genre];
    if (!slug) return [];
    const query = qs({ "filter[categories]": slug, sort: "ratingRank" });
    return paged(query, limit, mediaType, 3600, (page - 1) * limit);
  },

  async topMovies(limit): Promise<Anime[] | null> {
    const query = qs({ "filter[subtype]": "movie", sort: "ratingRank" });
    return paged(query, limit, "anime");
  },

  async season(year, season): Promise<Anime[] | null> {
    const query = qs({
      "filter[season]": season.toLowerCase(),
      "filter[seasonYear]": year,
      sort: "ratingRank",
    });
    return paged(query, 40, "anime");
  },

  async schedule(): Promise<Anime[] | null> {
    // No broadcast data on Kitsu — return currently-airing shows for this season,
    // most-watched first. The Season page groups these under "No fixed schedule".
    const { season, year } = currentSeason();
    const query = qs({
      "filter[season]": season.toLowerCase(),
      "filter[seasonYear]": year,
      "filter[status]": "current",
      sort: "-userCount",
    });
    return paged(query, 40, "anime");
  },
};
