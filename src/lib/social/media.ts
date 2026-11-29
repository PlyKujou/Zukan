import { getAnime } from "@/lib/media";
import { badRequest } from "./http";
import type { MediaRef } from "./validate";

export interface ResolvedMedia extends MediaRef {
  title: string;
  imageUrl: string;
  episodes: number | null;
  genres: string[];
  isAdult: boolean;
}

// Until the catalog carries a real age rating (media.is_adult / age_rating,
// audit item A6), explicit genres are the adult signal.
const ADULT_GENRES = new Set(["hentai", "erotica"]);

export async function resolveMedia(refs: MediaRef[]): Promise<ResolvedMedia[]> {
  const out = await Promise.all(
    refs.map(async (ref) => {
      const res = await getAnime(ref.malId, ref.mediaType);
      if (!res) throw badRequest(`Couldn't find that ${ref.mediaType} (id ${ref.malId}).`, "unknown_media");
      const a = res.data;
      const genres = a.genres.map((g) => g.name);
      return {
        ...ref,
        title: a.title_english || a.title,
        imageUrl: a.images.jpg.image_url,
        episodes: ref.mediaType === "manga" ? a.chapters : a.episodes,
        genres,
        isAdult: genres.some((g) => ADULT_GENRES.has(g.toLowerCase())),
      };
    }),
  );
  return out;
}
