import { must, route, readJson } from "@/lib/social/http";
import { rateLimit, requireActor } from "@/lib/social/pipeline";
import { getPostRow } from "@/lib/social/posts";
import { oneOf, uuid } from "@/lib/social/validate";

// POST /api/social/feed/feedback { postId, signal } — private steering signals.
export const POST = route(async (req) => {
  const actor = await requireActor({ needsAge: false });
  const b = await readJson(req);
  const postId = uuid(b.postId, "postId");
  const signal = oneOf(b.signal, "signal", ["show_less", "show_more", "not_interested_media", "not_interested_author", "hide"] as const);
  await rateLimit(actor, "feedback");
  const post = await getPostRow(actor.db, postId);
  const { data: tags } = await actor.db.from("post_media_tags").select("media_type, mal_id").eq("post_id", postId);
  must(await actor.admin.from("feed_feedback").upsert({
    user_id: actor.id, post_id: postId, signal, author_id: post.author_id,
    media_keys: (tags ?? []).map((t) => `${t.media_type}:${t.mal_id}`),
  }, { onConflict: "user_id,post_id,signal" }), "feedback");
});
