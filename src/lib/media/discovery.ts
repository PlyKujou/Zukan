import type { SupabaseClient } from "@supabase/supabase-js";
import { readManyByMalId } from "./catalog";
import type { Anime, MediaType } from "./types";

// ── Discovery ────────────────────────────────────────────────────────────────
// Catalog-powered suggestions (supabase/migrations/002_discovery.sql). These run
// against our own database, so they keep working when every provider is down.

export type SuggestionReason = "fans" | "genres";

export interface Suggestions {
  items: Anime[];
  /** Strongest signal behind the list — "fans" if any collaborative picks exist. */
  reason: SuggestionReason | null;
}

/**
 * Suggestions for the signed-in user. Pass the cookie-aware server client — the
 * SQL function keys on auth.uid(), so an anonymous client just gets nothing.
 */
export async function getSuggestions(
  supabase: SupabaseClient,
  mediaType: MediaType = "anime",
  limit = 14
): Promise<Suggestions> {
  try {
    const { data, error } = await supabase.rpc("suggest_for_me", { mtype: mediaType, lim: limit });
    if (error || !data) return { items: [], reason: null };
    const rows = data as { mal_id: number; reason: SuggestionReason }[];
    const items = await readManyByMalId(rows.map((r) => r.mal_id), mediaType);
    const reason = rows.some((r) => r.reason === "fans") ? "fans" : rows.length ? "genres" : null;
    return { items, reason };
  } catch {
    return { items: [], reason: null };
  }
}
