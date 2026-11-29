import { ApiError, must, route, readJson } from "@/lib/social/http";
import { rateLimit, requireActor } from "@/lib/social/pipeline";
import { getPostRow, hydratePosts } from "@/lib/social/posts";
import { arr, uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ postId: string }> };

// POST /api/social/polls/:postId/votes { optionIds } — one vote, no changes.
export const POST = route<Ctx>(async (req, { params }) => {
  const actor = await requireActor();
  const postId = uuid((await params).postId, "postId");
  const optionIds = arr((await readJson(req)).optionIds, "optionIds", 6, (x, i) => uuid(x, `optionIds[${i}]`));
  await rateLimit(actor, "vote");
  const post = await getPostRow(actor.db, postId);
  if (post.kind !== "poll") throw new ApiError(400, "not_a_poll", "That post isn't a poll.");
  if (actor.trustLevel < 1 && Date.now() - new Date(actor.createdAt).getTime() < 24 * 3600_000) {
    throw new ApiError(403, "too_new", "New accounts can vote in polls after their first day.");
  }
  const ok = must(await actor.admin.rpc("cast_poll_vote", { p_post: postId, p_user: actor.id, p_options: optionIds }), "vote");
  if (!ok) throw new ApiError(409, "vote_rejected", "This poll is closed, you've already voted, or that choice isn't valid.");
  const [view] = await hydratePosts({ viewerId: actor.id, db: actor.db }, [post]);
  return { poll: view.poll };
});
