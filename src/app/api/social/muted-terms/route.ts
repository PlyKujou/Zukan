import { badRequest, mustRow, route, readJson } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { arr, int, mediaRef, oneOf, str } from "@/lib/social/validate";

// GET /api/social/muted-terms
export const GET = route(async () => {
  const actor = await requireActor({ needsAge: false });
  const { data } = await actor.db.from("muted_terms").select("id, term, media_type, mal_id, applies_to, expires_at, created_at")
    .eq("user_id", actor.id).order("created_at", { ascending: false });
  return { items: data ?? [] };
});

// POST /api/social/muted-terms { term } | { media: { mediaType, malId } }, appliesTo?, days?
export const POST = route(async (req) => {
  const actor = await requireActor({ needsAge: false });
  const b = await readJson(req);
  const term = str(b.term, "term", { min: 1, max: 100, optional: true });
  const media = b.media ? mediaRef(b.media, "media") : undefined;
  if (!term === !media) throw badRequest("Mute either a word or a title.");
  const appliesTo = arr(b.appliesTo ?? ["feed", "notifications"], "appliesTo", 2, (x) => oneOf(x, "appliesTo", ["feed", "notifications"] as const));
  const days = int(b.days, "days", { min: 1, max: 365, optional: true });
  const { count } = await actor.db.from("muted_terms").select("id", { count: "exact", head: true }).eq("user_id", actor.id);
  if ((count ?? 0) >= 200) throw badRequest("You can mute up to 200 words and titles.");
  const row = mustRow(await actor.admin.from("muted_terms").insert({
    user_id: actor.id, term: term?.toLowerCase() ?? null, media_type: media?.mediaType ?? null, mal_id: media?.malId ?? null,
    applies_to: appliesTo, expires_at: days ? new Date(Date.now() + days * 86400_000).toISOString() : null,
  }).select("id").single(), "mute term");
  return { id: row.id };
});
