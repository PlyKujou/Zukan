import { route } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";

// GET /api/social/suggestions/people — people with similar taste you don't follow.
// Teens are never suggested to adults; non-discoverable accounts are excluded.
export const GET = route(async () => {
  const actor = await requireActor({ needsAge: false });
  const { data, error } = await actor.admin.rpc("suggest_people", { viewer: actor.id, max_rows: 50 });
  if (error) {
    console.error("[social] suggest_people:", error.message);
    return { items: [] };
  }
  const ranked = ((data ?? []) as { user_id: string; score: number; confidence: number; shared_count: number }[])
    .sort((a, b) => b.score * (0.5 + b.confidence / 2) - a.score * (0.5 + a.confidence / 2))
    .slice(0, 20);
  if (!ranked.length) return { items: [] };
  const { data: profiles } = await actor.db.from("profiles").select("id, username, display_name, avatar_url, bio").in("id", ranked.map((r) => r.user_id));
  const pmap = new Map((profiles ?? []).map((p) => [p.id, p]));
  return {
    items: ranked.map((r) => {
      const p = pmap.get(r.user_id);
      if (!p) return null;
      return {
        user: { id: p.id, username: p.username, displayName: p.display_name, avatarUrl: p.avatar_url },
        bio: p.bio,
        compat: r.confidence >= 0.3 ? r.score : null,
        reason: `${r.shared_count} titles in common`,
      };
    }).filter(Boolean),
  };
});
