export type MediaType = "anime" | "manga";

export interface Anime {
  mal_id: number;
  mediaType: MediaType;
  title: string;
  title_english: string | null;
  images: { jpg: { image_url: string; large_image_url: string } };
  synopsis: string | null;
  episodes: number | null;
  chapters: number | null;
  volumes: number | null;
  score: number | null;
  genres: { mal_id: number; name: string }[];
  status: string;
  aired: { string: string; from: string | null };
  year: number | null;
  broadcast: { day: string | null; time: string | null; timezone: string | null } | null;
}

// Aliases — older files reference these names. Keep them working without edits.
export type Media = Anime;
export type JikanAnime = Anime;

export type TopFilter = "airing" | "bypopularity" | "favorite";

export interface SearchResult {
  data: Anime[];
  pagination: { last_visible_page: number };
}

/**
 * A single anime/manga data source. Every method returns data already mapped to
 * the `Anime` shape (MAL-id keyed), or `null` when the source is unreachable so
 * the orchestrator can fall through to the next provider.
 */
export interface MediaProvider {
  name: string;
  search(q: string, page: number, mediaType: MediaType): Promise<SearchResult | null>;
  getByMalId(malId: number, mediaType: MediaType): Promise<Anime | null>;
  top(filter: TopFilter, limit: number, mediaType: MediaType): Promise<Anime[] | null>;
  seasonNow(limit: number): Promise<Anime[] | null>;
  byGenre(genre: string, limit: number, mediaType: MediaType, page: number): Promise<Anime[] | null>;
  topMovies(limit: number): Promise<Anime[] | null>;
  season(year: number, season: string): Promise<Anime[] | null>;
  schedule(): Promise<Anime[] | null>;
}

export function currentSeason(): { season: string; year: number } {
  const month = new Date().getMonth() + 1;
  const year = new Date().getFullYear();
  const season = month <= 3 ? "WINTER" : month <= 6 ? "SPRING" : month <= 9 ? "SUMMER" : "FALL";
  return { season, year };
}
