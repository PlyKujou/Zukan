import { must, route, readJson } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import type { NotificationView } from "@/lib/social/types";
import { arr, oneOf, uuid } from "@/lib/social/validate";

function hrefFor(type: string, subjectType: string | null, subjectId: string | null, actorUsername?: string): string {
  if (subjectType === "post" && subjectId) return `/post/${subjectId}`;
  if (subjectType === "collab_list" && subjectId) return `/lists/collab/${subjectId}`;
  if (subjectType === "conversation" && subjectId) return `/messages?c=${subjectId}`;
  if (type === "direct_rec" || type === "direct_rec_added") return "/notifications?filter=recs";
  if (type === "follow_request") return "/settings/privacy#requests";
  if (type === "mod_action" || type === "report_outcome") return "/settings/privacy#moderation";
  if (actorUsername) return `/profile/${actorUsername}`;
  return "/notifications";
}

// GET /api/social/notifications?filter=all|mentions|follows&cursor=
export const GET = route(async (req) => {
  const actor = await requireActor({ needsAge: false });
  const sp = new URL(req.url).searchParams;
  const filter = oneOf(sp.get("filter") ?? undefined, "filter", ["all", "mentions", "follows", "recs"] as const, "all");
  const cursor = sp.get("cursor");
  let q = actor.db.from("notifications").select("id, type, actor_ids, actor_count, subject_type, subject_id, preview, read_at, seen_at, updated_at")
    .eq("recipient_id", actor.id).order("updated_at", { ascending: false }).limit(30);
  if (filter === "mentions") q = q.in("type", ["mention", "reply"]);
  if (filter === "follows") q = q.in("type", ["follow", "follow_request", "follow_accepted"]);
  if (filter === "recs") q = q.in("type", ["direct_rec", "direct_rec_added"]);
  if (cursor) q = q.lt("updated_at", cursor);
  const { data } = await q;
  const rows = data ?? [];
  const actorIds = [...new Set(rows.flatMap((r) => r.actor_ids as string[]))];
  const { data: profiles } = actorIds.length
    ? await actor.db.from("profiles").select("id, username, display_name, avatar_url").in("id", actorIds)
    : { data: [] };
  const pmap = new Map((profiles ?? []).map((p) => [p.id, { id: p.id, username: p.username, displayName: p.display_name, avatarUrl: p.avatar_url }]));
  const { count: unseen } = await actor.db.from("notifications").select("id", { count: "exact", head: true })
    .eq("recipient_id", actor.id).is("seen_at", null);

  const items: NotificationView[] = rows.map((r) => {
    const actors = (r.actor_ids as string[]).map((id) => pmap.get(id)).filter((p): p is NonNullable<typeof p> => !!p);
    return {
      id: r.id, type: r.type, actors, actorCount: r.actor_count, subjectType: r.subject_type, subjectId: r.subject_id,
      preview: r.preview, read: !!r.read_at, updatedAt: r.updated_at,
      href: hrefFor(r.type, r.subject_type, r.subject_id, actors[0]?.username),
    };
  });
  return { items, unseen: unseen ?? 0, nextCursor: rows.length === 30 ? rows[rows.length - 1].updated_at : null };
});

// POST /api/social/notifications { action: "seen" } | { action: "read", ids?: [], all?: true }
export const POST = route(async (req) => {
  const actor = await requireActor({ needsAge: false });
  const b = await readJson(req);
  const action = oneOf(b.action, "action", ["seen", "read"] as const);
  const now = new Date().toISOString();
  if (action === "seen") {
    must(await actor.admin.from("notifications").update({ seen_at: now }).eq("recipient_id", actor.id).is("seen_at", null), "mark seen");
    return { unseen: 0 };
  }
  let q = actor.admin.from("notifications").update({ read_at: now, seen_at: now }).eq("recipient_id", actor.id).is("read_at", null);
  if (b.all !== true) q = q.in("id", arr(b.ids, "ids", 100, (x, i) => uuid(x, `ids[${i}]`)));
  must(await q, "mark read");
});
