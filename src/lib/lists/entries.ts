import type { SupabaseClient } from "@supabase/supabase-js";

// Narrow write interface into the list domain, used by social features
// (e.g. "add this direct rec to Plan to Watch"). Lists code must never import
// from lib/social — dependencies point one way.

export interface ListMedia {
  mediaType: "anime" | "manga";
  malId: number;
  title: string;
  imageUrl: string;
  episodes?: number | null;
}

/**
 * Add a title to the user's Plan to Watch/Read unless it's already on a list.
 * `db` must be the user's own RLS-bound client. Returns true if it was added.
 */
export async function addToPlanToWatch(db: SupabaseClient, userId: string, m: ListMedia): Promise<boolean> {
  const { data: existing } = await db.from("list_entries").select("id")
    .eq("user_id", userId).eq("mal_id", m.malId).eq("media_type", m.mediaType).maybeSingle();
  if (existing) return false;
  const { error } = await db.from("list_entries").insert({
    user_id: userId, mal_id: m.malId, media_type: m.mediaType, title: m.title, image_url: m.imageUrl,
    episodes: m.episodes ?? null, status: "plan_to_watch", progress: 0,
  });
  if (error) throw new Error(`addToPlanToWatch: ${error.message}`);
  return true;
}

/** The user's progress on a set of titles, readable by `db` under list visibility RLS. */
export async function progressFor(db: SupabaseClient, userIds: string[], malIds: number[]) {
  if (!userIds.length || !malIds.length) return [];
  const { data } = await db.from("list_entries").select("user_id, media_type, mal_id, status, progress, rating")
    .in("user_id", userIds).in("mal_id", malIds);
  return data ?? [];
}
