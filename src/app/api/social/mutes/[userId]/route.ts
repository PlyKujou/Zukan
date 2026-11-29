import { badRequest, must, route, readJson } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { int, oneOf, uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ userId: string }> };

// PUT /api/social/mutes/:userId { scope?, days? } — one-way, silent.
export const PUT = route<Ctx>(async (req, { params }) => {
  const actor = await requireActor({ needsAge: false });
  const target = uuid((await params).userId, "userId");
  if (target === actor.id) throw badRequest("You can't mute yourself.");
  const b = await readJson(req).catch(() => ({} as Record<string, unknown>));
  const scope = oneOf(b.scope, "scope", ["all", "reposts", "list_activity"] as const, "all");
  const days = int(b.days, "days", { min: 1, max: 365, optional: true });
  must(await actor.admin.from("mutes").upsert({
    muter_id: actor.id, muted_id: target, scope,
    expires_at: days ? new Date(Date.now() + days * 86400_000).toISOString() : null,
  }, { onConflict: "muter_id,muted_id" }), "mute");
  return { muted: true };
});

// DELETE /api/social/mutes/:userId
export const DELETE = route<Ctx>(async (_req, { params }) => {
  const actor = await requireActor({ needsAge: false });
  const target = uuid((await params).userId, "userId");
  must(await actor.admin.from("mutes").delete().eq("muter_id", actor.id).eq("muted_id", target), "unmute");
  return { muted: false };
});
