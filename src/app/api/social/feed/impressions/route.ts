import { route, readJson } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { arr, int, oneOf, uuid } from "@/lib/social/validate";

// POST /api/social/feed/impressions { surface, items: [{ postId, position, dwellMs }] }
// Batched by the client. Powers "hide seen posts" and engagement rates in ranking.
export const POST = route(async (req) => {
  const actor = await requireActor({ needsAge: false });
  const b = await readJson(req);
  const surface = oneOf(b.surface, "surface", ["for_you", "following", "media", "tag", "guild"] as const, "for_you");
  const items = arr(b.items, "items", 50, (x, i) => {
    const o = (x ?? {}) as Record<string, unknown>;
    return {
      user_id: actor.id,
      post_id: uuid(o.postId, `items[${i}].postId`),
      surface,
      position: int(o.position, "position", { min: 0, max: 1000, optional: true }) ?? null,
      dwell_ms: int(o.dwellMs, "dwellMs", { min: 0, max: 3_600_000, optional: true }) ?? null,
    };
  });
  if (items.length) {
    const { error } = await actor.admin.from("feed_impressions")
      .upsert(items, { onConflict: "user_id,post_id,surface", ignoreDuplicates: true });
    if (error) console.warn("[feed] impressions:", error.message);
  }
});
