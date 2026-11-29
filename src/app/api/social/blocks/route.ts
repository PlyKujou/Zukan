import { route } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";

// GET /api/social/blocks — accounts I've blocked.
export const GET = route(async () => {
  const actor = await requireActor({ needsAge: false });
  const { data: rows } = await actor.db.from("blocks").select("blocked_id, created_at").eq("blocker_id", actor.id).order("created_at", { ascending: false });
  const ids = (rows ?? []).map((r) => r.blocked_id);
  // profiles of blocked users are hidden from me by RLS, so read them with the service role
  const { data: profiles } = ids.length
    ? await actor.admin.from("profiles").select("id, username, display_name, avatar_url").in("id", ids)
    : { data: [] };
  const map = new Map((profiles ?? []).map((p) => [p.id, p]));
  return {
    items: (rows ?? []).map((r) => {
      const p = map.get(r.blocked_id);
      return { blockedAt: r.created_at, user: { id: r.blocked_id, username: p?.username ?? "", displayName: p?.display_name ?? null, avatarUrl: p?.avatar_url ?? null } };
    }),
  };
});
