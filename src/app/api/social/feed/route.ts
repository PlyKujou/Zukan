import type { SupabaseClient } from "@supabase/supabase-js";
import { badRequest, notFound, route } from "@/lib/social/http";
import { getViewer } from "@/lib/social/pipeline";
import { filterAdult, followingFeed, forYouFeed, scopedFeed, type FeedPage } from "@/lib/social/feed";
import { POST_COLS, hydratePosts, type PostRow } from "@/lib/social/posts";
import { int, oneOf, uuid } from "@/lib/social/validate";

// GET /api/social/feed?tab=for_you|following|media|tag|guild|author|bookmarks&cursor=
//   media:   &mediaType=anime&malId=5114&sort=new|top
//   tag:     &tag=frieren
//   guild:   &guildId=<uuid>
//   author:  &username=kai&replies=1
export const GET = route(async (req) => {
  const sp = new URL(req.url).searchParams;
  const tab = oneOf(sp.get("tab") ?? undefined, "tab",
    ["for_you", "following", "media", "tag", "guild", "author", "bookmarks"] as const, "for_you");
  const cursor = sp.get("cursor");
  const viewer = await getViewer();

  switch (tab) {
    case "for_you":
      if (!viewer.id) return publicLatest(viewer.db, cursor);
      return forYouFeed({ id: viewer.id, db: viewer.db }, cursor);
    case "following":
      if (!viewer.id) return { items: [], nextCursor: null };
      return followingFeed({ id: viewer.id, db: viewer.db }, cursor);
    case "media":
      return scopedFeed(viewer.id, viewer.db, {
        kind: "media",
        mediaType: oneOf(sp.get("mediaType") ?? undefined, "mediaType", ["anime", "manga"] as const),
        malId: int(sp.get("malId"), "malId", { min: 1 })!,
        sort: oneOf(sp.get("sort") ?? undefined, "sort", ["new", "top"] as const, "new"),
      }, cursor);
    case "tag": {
      const tag = (sp.get("tag") ?? "").replace(/^#/, "").toLowerCase();
      if (!tag || tag.length > 50) throw badRequest("tag is required.");
      return scopedFeed(viewer.id, viewer.db, { kind: "tag", tag }, cursor);
    }
    case "guild":
      return scopedFeed(viewer.id, viewer.db, { kind: "guild", guildId: uuid(sp.get("guildId"), "guildId") }, cursor);
    case "author": {
      const { data: p } = await viewer.db.from("profiles").select("id").eq("username", sp.get("username") ?? "").maybeSingle();
      if (!p) throw notFound("That profile");
      return scopedFeed(viewer.id, viewer.db, { kind: "author", authorId: p.id, replies: sp.get("replies") === "1" }, cursor);
    }
    case "bookmarks":
      return scopedFeed(viewer.id, viewer.db, { kind: "bookmarks" }, cursor);
  }
});

/** Logged-out visitors get the latest public posts. */
async function publicLatest(db: SupabaseClient, cursor: string | null): Promise<FeedPage> {
  let q = db.from("posts").select(POST_COLS).is("parent_id", null).eq("audience", "public").eq("state", "published")
    .order("created_at", { ascending: false }).limit(20);
  if (cursor) q = q.lt("created_at", cursor);
  const { data } = await q;
  const raw = (data ?? []) as unknown as PostRow[];
  const rows = await filterAdult(db, null, raw);
  const posts = await hydratePosts({ viewerId: null, db }, rows);
  return {
    items: posts.map((post) => ({ type: "post", post })),
    nextCursor: raw.length === 20 ? raw[raw.length - 1].created_at : null,
  };
}
