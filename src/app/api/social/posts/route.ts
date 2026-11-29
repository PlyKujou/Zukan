import { route, readJson } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { createPost, parseCreatePost } from "@/lib/social/posts";

// POST /api/social/posts — create a post, reply, poll, or repost.
export const POST = route(async (req) => {
  const actor = await requireActor();
  const input = parseCreatePost(await readJson(req));
  return createPost(actor, input);
});
