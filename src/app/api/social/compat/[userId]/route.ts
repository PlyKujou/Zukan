import { notFound, route } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ userId: string }> };

function label(score: number, confidence: number) {
  if (confidence < 0.3) return null;
  if (score >= 90) return "Soulmates";
  if (score >= 75) return "Kindred";
  if (score >= 55) return "Compatible";
  if (score >= 35) return "Different tastes";
  return "Opposites";
}

// GET /api/social/compat/:userId — taste compatibility with the signed-in user.
// The DB function enforces list visibility both ways, the other user's opt-out,
// and teen rules; when any of those fail this returns 404.
export const GET = route<Ctx>(async (_req, { params }) => {
  const actor = await requireActor({ needsAge: false });
  const other = uuid((await params).userId, "userId");
  const { data, error } = await actor.db.rpc("taste_compat_with", { other });
  const row = (data as { score: number; confidence: number; shared_count: number; top_shared: string[]; biggest_disagreement: string | null }[] | null)?.[0];
  if (error || !row) throw notFound("Compatibility");

  const keys = [...row.top_shared, ...(row.biggest_disagreement ? [row.biggest_disagreement] : [])];
  const malIds = [...new Set(keys.map((k) => Number(k.split(":")[1])))];
  const { data: entries } = malIds.length
    ? await actor.db.from("list_entries").select("user_id, media_type, mal_id, title, image_url, rating").in("user_id", [actor.id, other]).in("mal_id", malIds)
    : { data: [] };
  const find = (k: string, uid: string) => (entries ?? []).find((e) => `${e.media_type}:${e.mal_id}` === k && e.user_id === uid);
  const media = (k: string) => {
    const e = find(k, actor.id) ?? find(k, other);
    return e ? { mediaType: e.media_type, malId: e.mal_id, title: e.title, imageUrl: e.image_url } : null;
  };

  return {
    score: row.score,
    confidence: row.confidence,
    sharedCount: row.shared_count,
    label: label(row.score, row.confidence),
    topShared: row.top_shared.map(media).filter(Boolean),
    disagreement: row.biggest_disagreement ? {
      media: media(row.biggest_disagreement),
      you: find(row.biggest_disagreement, actor.id)?.rating ?? null,
      them: find(row.biggest_disagreement, other)?.rating ?? null,
    } : null,
  };
});
