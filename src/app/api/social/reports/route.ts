import { badRequest, must, notFound, route, readJson } from "@/lib/social/http";
import { assertCapability, rateLimit, requireActor } from "@/lib/social/pipeline";
import { getPostRow } from "@/lib/social/posts";
import { messageReportSnapshot } from "@/lib/social/messages";
import { REPORT_REASONS } from "@/lib/social/types";
import { bool, oneOf, str, uuid } from "@/lib/social/validate";

// POST /api/social/reports { targetType, targetId, reason, details?, alsoBlock? }
// A frozen snapshot of the content is stored so evidence survives deletion.
export const POST = route(async (req) => {
  const actor = await requireActor({ needsAge: false });
  assertCapability(actor, "report");
  const b = await readJson(req);
  const targetType = oneOf(b.targetType, "targetType", ["post", "profile", "collab_list", "guild", "message"] as const);
  const targetId = uuid(b.targetId, "targetId");
  const reason = oneOf(b.reason, "reason", REPORT_REASONS);
  const details = str(b.details, "details", { max: 2000, optional: true });
  const alsoBlock = bool(b.alsoBlock, "alsoBlock", false);
  await rateLimit(actor, "report");

  let owner: string | null = null;
  let snapshot: Record<string, unknown> = {};
  if (targetType === "post") {
    const post = await getPostRow(actor.db, targetId);
    const { data: tags } = await actor.admin.from("post_media_tags").select("media_type, mal_id, title").eq("post_id", targetId);
    owner = post.author_id;
    snapshot = { body: post.body, kind: post.kind, author_id: post.author_id, media: tags ?? [], created_at: post.created_at, edited_at: post.edited_at, content_warning: post.content_warning };
  } else if (targetType === "profile") {
    const { data: p } = await actor.admin.from("profiles").select("id, username, display_name, bio, avatar_url").eq("id", targetId).maybeSingle();
    if (!p) throw notFound("That profile");
    owner = p.id;
    snapshot = p;
  } else if (targetType === "message") {
    // Includes the last 20 messages of context — only messages the reporter could already see.
    const r = await messageReportSnapshot(actor, targetId);
    owner = r.owner;
    snapshot = r.snapshot;
  } else if (targetType === "collab_list") {
    const { data: l } = await actor.db.from("collab_lists").select("id, owner_id, title, description").eq("id", targetId).maybeSingle();
    if (!l) throw notFound("That list");
    owner = l.owner_id;
    snapshot = l;
  } else {
    const { data: g } = await actor.admin.from("guilds").select("id, created_by, name, description").eq("id", targetId).maybeSingle();
    if (!g) throw notFound("That guild");
    owner = g.created_by;
    snapshot = g;
  }
  if (owner === actor.id) throw badRequest("You can't report your own content.");

  const caseId = must(await actor.admin.rpc("file_report", {
    p_reporter: actor.id, p_target_type: targetType, p_target_id: targetId, p_owner: owner,
    p_reason: reason, p_details: details ?? null, p_snapshot: snapshot,
  }), "file report");

  if (alsoBlock && owner) {
    await actor.admin.from("blocks").upsert({ blocker_id: actor.id, blocked_id: owner }, { onConflict: "blocker_id,blocked_id", ignoreDuplicates: true });
  }
  return {
    caseId,
    message: reason === "self_harm"
      ? "Thanks for reporting. If someone is in immediate danger, contact local emergency services."
      : "Thanks — our moderators will review this. You'll get a notification with the outcome.",
  };
});

// GET /api/social/reports — my reports and their outcomes.
export const GET = route(async () => {
  const actor = await requireActor({ needsAge: false });
  const { data } = await actor.db.from("reports").select("id, target_type, target_id, reason, outcome, created_at")
    .eq("reporter_id", actor.id).order("created_at", { ascending: false }).limit(100);
  return { items: data ?? [] };
});
