import { ApiError, must, notFound, route, readJson } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { str, uuid } from "@/lib/social/validate";

// POST /api/social/appeals { actionId, body } — appeal a moderation action
// against me. Reviewed by a different moderator than the one who acted.
export const POST = route(async (req) => {
  // suspended users must still be able to appeal
  const actor = await requireActor({ needsAge: false, allowSuspended: true });
  const b = await readJson(req);
  const actionId = uuid(b.actionId, "actionId");
  const body = str(b.body, "body", { min: 10, max: 2000 });
  const { data: action } = await actor.admin.from("mod_actions").select("id, target_user_id, action").eq("id", actionId).maybeSingle();
  if (!action || action.target_user_id !== actor.id) throw notFound("That action");
  if (action.action === "dismiss" || action.action === "restore") throw new ApiError(400, "not_appealable", "There's nothing to appeal.");
  const { error } = await actor.admin.from("appeals").insert({ action_id: actionId, user_id: actor.id, body });
  if (error?.message.includes("duplicate")) throw new ApiError(409, "already_appealed", "You've already appealed this.");
  must({ data: null, error }, "appeal");
  return { ok: true };
});

// GET /api/social/appeals — actions taken against me, with appeal status.
export const GET = route(async () => {
  const actor = await requireActor({ needsAge: false, allowSuspended: true });
  const [{ data: actions }, { data: appeals }] = await Promise.all([
    actor.db.from("mod_actions").select("id, action, reason_code, note, duration, created_at").eq("target_user_id", actor.id).order("created_at", { ascending: false }),
    actor.db.from("appeals").select("action_id, status, created_at").eq("user_id", actor.id),
  ]);
  const map = new Map((appeals ?? []).map((a) => [a.action_id, a]));
  return { items: (actions ?? []).map((a) => ({ ...a, appeal: map.get(a.id) ?? null })) };
});
