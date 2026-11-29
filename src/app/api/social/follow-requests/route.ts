import { route } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";

// GET /api/social/follow-requests — pending requests to follow me.
export const GET = route(async () => {
  const actor = await requireActor({ needsAge: false });
  const { data } = await actor.db.from("follows")
    .select("follower_id, created_at, profiles:follower_id(id, username, display_name, avatar_url)")
    .eq("following_id", actor.id).eq("status", "pending").order("created_at", { ascending: false }).limit(200);
  return {
    items: (data ?? []).map((r) => {
      const p = r.profiles as unknown as { id: string; username: string; display_name: string | null; avatar_url: string | null } | null;
      return { requestedAt: r.created_at, user: p && { id: p.id, username: p.username, displayName: p.display_name, avatarUrl: p.avatar_url } };
    }).filter((r) => r.user),
  };
});
