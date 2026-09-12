import type { Anime, MediaProvider, MediaType, SearchResult, TopFilter } from "./types";
import { currentSeason } from "./types";

const ENDPOINT = "https://graphql.anilist.co";

interface AnilistMedia {
  id: number;
  idMal: number | null;
  type: "ANIME" | "MANGA";
  title: { romaji: string; english: string | null };
  coverImage: { large: string; extraLarge: string };
  description: string | null;
  episodes: number | null;
  chapters: number | null;
  volumes: number | null;
  averageScore: number | null;
  genres: string[];
  status: string;
  startDate: { year: number | null; month: number | null; day: number | null };
  seasonYear: number | null;
  nextAiringEpisode: { episode: number; airingAt: number } | null;
}

function gqlType(mediaType: MediaType): "ANIME" | "MANGA" {
  return mediaType === "manga" ? "MANGA" : "ANIME";
}

const STATUS_MAP: Record<string, string> = {
  FINISHED: "Finished Airing",
  RELEASING: "Currently Airing",
  NOT_YET_RELEASED: "Not yet aired",
  CANCELLED: "Cancelled",
  HIATUS: "On Hiatus",
};

const DAY_NAMES = ["sundays", "mondays", "tuesdays", "wednesdays", "thursdays", "fridays", "saturdays"];

// Demographics and niche categories that AniList treats as tags, not genres
const TAG_GENRES = new Set(["Shounen", "Shoujo", "Seinen", "Josei", "Isekai"]);

const MEDIA_FIELDS = `
  id idMal type
  title { romaji english }
  coverImage { large extraLarge }
  description(asHtml: false)
  episodes chapters volumes averageScore genres status
  startDate { year month day }
  seasonYear
  nextAiringEpisode { episode airingAt }
`;

function stripHtml(s: string): string {
  return s
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#039;/g, "'")
    .replace(/&quot;/g, '"')
    .trim();
}

function mapMedia(m: AnilistMedia): Anime | null {
  if (m.idMal == null) return null;

  let broadcast: Anime["broadcast"] = null;
  if (m.nextAiringEpisode && m.type === "ANIME") {
    // Convert Unix timestamp to JST (UTC+9) to get correct broadcast day/time
    const jstMs = m.nextAiringEpisode.airingAt * 1000 + 9 * 3600 * 1000;
    const jst = new Date(jstMs);
    broadcast = {
      day: DAY_NAMES[jst.getUTCDay()],
      time: `${String(jst.getUTCHours()).padStart(2, "0")}:${String(jst.getUTCMinutes()).padStart(2, "0")}`,
      timezone: "Asia/Tokyo",
    };
  }

  const sd = m.startDate;
  const airedFrom = sd.year
    ? `${sd.year}-${String(sd.month ?? 1).padStart(2, "0")}-${String(sd.day ?? 1).padStart(2, "0")}`
    : null;

  return {
    mal_id: m.idMal,
    mediaType: m.type === "MANGA" ? "manga" : "anime",
    title: m.title.romaji,
    title_english: m.title.english,
    images: {
      jpg: {
        image_url: m.coverImage.large,
        large_image_url: m.coverImage.extraLarge || m.coverImage.large,
      },
    },
    synopsis: m.description ? stripHtml(m.description) : null,
    episodes: m.episodes,
    chapters: m.chapters,
    volumes: m.volumes,
    score: m.averageScore != null ? m.averageScore / 10 : null,
    genres: m.genres.map((name, i) => ({ mal_id: i + 1, name })),
    status: STATUS_MAP[m.status] ?? m.status,
    aired: { string: airedFrom ?? "", from: airedFrom },
    year: m.seasonYear,
    broadcast,
  };
}

/**
 * Returns `null` on any failure (network error, non-200, GraphQL `errors`) so
 * the orchestrator falls through to the next provider. AniList currently
 * responds 403 to every request ("API temporarily disabled"), which lands here.
 */
async function gql<T>(
  queryStr: string,
  variables: Record<string, unknown> = {},
  revalidate = 3600
): Promise<T | null> {
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query: queryStr, variables }),
      next: { revalidate },
    });
    if (!res.ok) return null;
    const json = await res.json();
    if (json.errors) return null;
    return json.data ?? null;
  } catch {
    return null;
  }
}

const sortMap: Record<TopFilter, string> = {
  airing: "TRENDING_DESC",
  bypopularity: "POPULARITY_DESC",
  favorite: "FAVOURITES_DESC",
};

export const anilist: MediaProvider = {
  name: "anilist",

  async search(q, page, mediaType): Promise<SearchResult | null> {
    const data = await gql<{ Page: { pageInfo: { lastPage: number }; media: AnilistMedia[] } }>(
      `query ($search: String, $page: Int) {
        Page(page: $page, perPage: 20) {
          pageInfo { lastPage }
          media(search: $search, type: ${gqlType(mediaType)}, sort: SEARCH_MATCH) { ${MEDIA_FIELDS} }
        }
      }`,
      { search: q, page },
      60
    );
    if (!data) return null;
    const items = data.Page.media.map(mapMedia).filter((a): a is Anime => a !== null);
    return { data: items, pagination: { last_visible_page: data.Page.pageInfo.lastPage } };
  },

  async getByMalId(malId, mediaType): Promise<Anime | null> {
    const data = await gql<{ Media: AnilistMedia }>(
      `query ($idMal: Int) {
        Media(idMal: $idMal, type: ${gqlType(mediaType)}) { ${MEDIA_FIELDS} }
      }`,
      { idMal: malId },
      86400
    );
    if (!data) return null;
    return mapMedia(data.Media);
  },

  async top(filter, limit, mediaType): Promise<Anime[] | null> {
    const data = await gql<{ Page: { media: AnilistMedia[] } }>(
      `query ($limit: Int) {
        Page(perPage: $limit) {
          media(type: ${gqlType(mediaType)}, sort: ${sortMap[filter]}, status_not: NOT_YET_RELEASED) { ${MEDIA_FIELDS} }
        }
      }`,
      { limit }
    );
    if (!data) return null;
    return data.Page.media.map(mapMedia).filter((a): a is Anime => a !== null);
  },

  async seasonNow(limit): Promise<Anime[] | null> {
    const { season, year } = currentSeason();
    const data = await gql<{ Page: { media: AnilistMedia[] } }>(
      `query ($season: MediaSeason, $year: Int, $limit: Int) {
        Page(perPage: $limit) {
          media(type: ANIME, season: $season, seasonYear: $year, sort: SCORE_DESC, status_not: NOT_YET_RELEASED) { ${MEDIA_FIELDS} }
        }
      }`,
      { season, year, limit }
    );
    if (!data) return null;
    return data.Page.media.map(mapMedia).filter((a): a is Anime => a !== null).slice(0, limit);
  },

  async byGenre(genre, limit, mediaType, page): Promise<Anime[] | null> {
    const filterKey = TAG_GENRES.has(genre) ? "tag" : "genre";
    const data = await gql<{ Page: { media: AnilistMedia[] } }>(
      `query ($limit: Int, $page: Int) {
        Page(page: $page, perPage: $limit) {
          media(type: ${gqlType(mediaType)}, ${filterKey}: "${genre}", sort: SCORE_DESC, averageScore_greater: 65, status_not: NOT_YET_RELEASED) { ${MEDIA_FIELDS} }
        }
      }`,
      { limit, page }
    );
    if (!data) return null;
    return data.Page.media.map(mapMedia).filter((a): a is Anime => a !== null);
  },

  async topMovies(limit): Promise<Anime[] | null> {
    const data = await gql<{ Page: { media: AnilistMedia[] } }>(
      `query ($limit: Int) {
        Page(perPage: $limit) {
          media(type: ANIME, format: MOVIE, sort: SCORE_DESC, averageScore_greater: 70) { ${MEDIA_FIELDS} }
        }
      }`,
      { limit }
    );
    if (!data) return null;
    return data.Page.media.map(mapMedia).filter((a): a is Anime => a !== null);
  },

  async season(year, season): Promise<Anime[] | null> {
    const data = await gql<{ Page: { media: AnilistMedia[] } }>(
      `query ($year: Int, $season: MediaSeason) {
        Page(perPage: 50) {
          media(type: ANIME, season: $season, seasonYear: $year, sort: SCORE_DESC) { ${MEDIA_FIELDS} }
        }
      }`,
      { year, season: season.toUpperCase() }
    );
    if (!data) return null;
    return data.Page.media.map(mapMedia).filter((a): a is Anime => a !== null);
  },

  async schedule(): Promise<Anime[] | null> {
    const { season, year } = currentSeason();
    const data = await gql<{ Page: { media: AnilistMedia[] } }>(
      `query ($season: MediaSeason, $year: Int) {
        Page(perPage: 50) {
          media(type: ANIME, season: $season, seasonYear: $year, status: RELEASING, sort: POPULARITY_DESC) { ${MEDIA_FIELDS} }
        }
      }`,
      { season, year }
    );
    if (!data) return null;
    return data.Page.media
      .map(mapMedia)
      .filter((a): a is Anime => a !== null && a.status === "Currently Airing");
  },
};
