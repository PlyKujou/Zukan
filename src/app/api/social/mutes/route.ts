import { route } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";

// GET /api/social/mutes — accounts I've muted.
export const GET = route(async () => {
  const actor = await requireActor({ needsAge: false });
  const { data } = await actor.db.from("mutes")
    .select("muted_id, scope, expires_at, created_at, profiles:muted_id(id, username, display_name, avatar_url)")
    .eq("muter_id", actor.id).order("created_at", { ascending: false });
  return {
    items: (data ?? []).map((m) => {
      const p = m.profiles as unknown as { id: string; username: string; display_name: string | null; avatar_url: string | null } | null;
      return {
        scope: m.scope, expiresAt: m.expires_at,
        user: { id: m.muted_id, username: p?.username ?? "", displayName: p?.display_name ?? null, avatarUrl: p?.avatar_url ?? null },
      };
    }),
  };
});
