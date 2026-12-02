import { ApiError, route } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";

// POST /api/onboarding/complete — finish onboarding. Refuses until a birth date
// is on file, so the age step can't be skipped by calling this directly.
// The client must refresh its session afterwards to pick up the new claim.
export const POST = route(async () => {
  const actor = await requireActor({ needsAge: false });
  if (!actor.hasBirthDate) {
    throw new ApiError(428, "profile_required", "Finish setting up your profile first.");
  }
  const { error } = await actor.admin.auth.admin.updateUserById(actor.id, { app_metadata: { onboarding: "done" } });
  if (error) throw new ApiError(500, "auth_error", "Couldn't finish setup. Please try again.");
  return { ok: true };
});
