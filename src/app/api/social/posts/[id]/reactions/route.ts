import { route } from "@/lib/social/http";
import { getViewer } from "@/lib/social/pipeline";
import { getPostRow } from "@/lib/social/posts";
import { REACTIONS } from "@/lib/social/types";
import { oneOf, uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ id: string }> };

// GET /api/social/posts/:id/reactions?kind= — who reacted (blocked users excluded by RLS).
export const GET = route<Ctx>(async (req, { params }) => {
  const id = uuid((await params).id, "id");
  const kindParam = new URL(req.url).searchParams.get("kind");
  const { db } = await getViewer();
  await getPostRow(db, id);
  let q = db.from("reactions").select("kind, created_at, profiles:user_id(id, username, display_name, avatar_url)")
    .eq("post_id", id).order("created_at", { ascending: false }).limit(100);
  if (kindParam) q = q.eq("kind", oneOf(kindParam, "kind", REACTIONS));
  const { data } = await q;
  return {
    items: (data ?? []).map((r) => {
      const p = r.profiles as unknown as { id: string; username: string; display_name: string | null; avatar_url: string | null } | null;
      return { kind: r.kind, user: p ? { id: p.id, username: p.username, displayName: p.display_name, avatarUrl: p.avatar_url } : null };
    }).filter((r) => r.user),
  };
});
