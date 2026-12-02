import { ApiError, badRequest, route, readJson } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { saveBirthDate } from "@/lib/account/birthdate";
import { USERNAME_RE } from "@/lib/account/onboarding";

// POST /api/onboarding/profile { username, birthDate }
// The "account" step for sign-ins that skipped the signup form (Google).
export const POST = route(async (req) => {
  const actor = await requireActor({ needsAge: false });
  const body = await readJson(req);
  const username = typeof body.username === "string" ? body.username.trim() : "";
  if (!USERNAME_RE.test(username)) {
    throw badRequest("Usernames are 3–30 letters, numbers or underscores.", "invalid_username");
  }

  // Check the name before the birth date, so a taken name doesn't leave a
  // half-finished step. `_` is a LIKE wildcard, so escape it for ilike.
  if (username.toLowerCase() !== actor.username.toLowerCase()) {
    const { data: taken } = await actor.admin.from("profiles").select("id")
      .ilike("username", username.replace(/_/g, "\\_")).neq("id", actor.id).limit(1);
    if (taken?.length) throw new ApiError(409, "username_taken", "That username is already taken.");
  }

  if (!actor.hasBirthDate) await saveBirthDate(actor, body.birthDate);

  if (username !== actor.username) {
    const { error } = await actor.admin.from("profiles").update({ username }).eq("id", actor.id);
    if (error?.code === "23505") throw new ApiError(409, "username_taken", "That username is already taken.");
    if (error) throw new ApiError(500, "db_error", "Couldn't save your username. Please try again.");
  }
  return { ok: true };
});
