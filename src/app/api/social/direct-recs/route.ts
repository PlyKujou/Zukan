import { ApiError, badRequest, forbidden, route, readJson } from "@/lib/social/http";
import { assertCapability, canReach, notify, rateLimit, requireActor } from "@/lib/social/pipeline";
import { resolveMedia } from "@/lib/social/media";
import { checkContent } from "@/lib/social/pipeline";
import { mediaRef, str, uuid } from "@/lib/social/validate";

// GET /api/social/direct-recs?box=inbox|sent
export const GET = route(async (req) => {
  const actor = await requireActor({ needsAge: false });
  const box = new URL(req.url).searchParams.get("box") === "sent" ? "sent" : "inbox";
  const col = box === "sent" ? "from_id" : "to_id";
  const other = box === "sent" ? "to_id" : "from_id";
  const { data } = await actor.db.from("direct_recs").select("id, from_id, to_id, media_type, mal_id, title, image_url, note, state, created_at")
    .eq(col, actor.id).order("created_at", { ascending: false }).limit(100);
  const ids = [...new Set((data ?? []).map((r) => r[other] as string))];
  const { data: profiles } = ids.length ? await actor.db.from("profiles").select("id, username, display_name, avatar_url").in("id", ids) : { data: [] };
  const pmap = new Map((profiles ?? []).map((p) => [p.id, { id: p.id, username: p.username, displayName: p.display_name, avatarUrl: p.avatar_url }]));
  return {
    items: (data ?? []).filter((r) => pmap.has(r[other])).map((r) => ({
      id: r.id, state: r.state, note: r.note, createdAt: r.created_at,
      person: pmap.get(r[other]),
      media: { mediaType: r.media_type, malId: r.mal_id, title: r.title, imageUrl: r.image_url },
    })),
  };
});

// POST /api/social/direct-recs { toUserId, media: { mediaType, malId }, note? }
// Obeys the recipient's DM policy and teen floors.
export const POST = route(async (req) => {
  const actor = await requireActor();
  assertCapability(actor, "direct_rec");
  const b = await readJson(req);
  const to = uuid(b.toUserId, "toUserId");
  if (to === actor.id) throw badRequest("You can't recommend something to yourself.");
  const ref = mediaRef(b.media, "media");
  const note = str(b.note, "note", { max: 500, optional: true });
  await rateLimit(actor, "direct_rec");

  const { data: settings } = await actor.admin.from("user_settings").select("dm_policy").eq("user_id", to).maybeSingle();
  if (!(await canReach(actor, to, (settings?.dm_policy ?? "mutuals") as "mutuals"))) {
    throw forbidden("This person isn't accepting recommendations from you.");
  }
  const [m] = await resolveMedia([ref]);
  const { data: target } = await actor.admin.from("profiles").select("is_teen").eq("id", to).maybeSingle();
  if (m.isAdult && (target?.is_teen || actor.isTeen)) throw forbidden("That title can't be recommended to this account.");
  if (note) {
    const verdict = await checkContent(actor, note);
    if (verdict.state !== "published") throw forbidden("That note looks like spam. Try rewording it.");
  }

  const { data, error } = await actor.admin.from("direct_recs").insert({
    from_id: actor.id, to_id: to, media_type: m.mediaType, mal_id: m.malId, title: m.title, image_url: m.imageUrl, note: note ?? null,
  }).select("id").single();
  if (error?.message.includes("duplicate")) throw new ApiError(409, "already_sent", "You've already recommended this to them.");
  if (error || !data) throw new ApiError(500, "db_error", "Couldn't send that. Please try again.");
  await notify(actor.admin, { recipient: to, type: "direct_rec", groupKey: `direct_rec:${data.id}`, actor: actor.id, subjectType: "direct_rec", subjectId: data.id, preview: m.title });
  return { id: data.id };
});
