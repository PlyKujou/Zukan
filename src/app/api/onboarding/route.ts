import { route } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { needsOnboarding } from "@/lib/account/onboarding";

// GET /api/onboarding — what the onboarding flow still needs from this account.
// Reads the user fresh from Auth (not the possibly stale session JWT).
export const GET = route(async () => {
  const actor = await requireActor({ needsAge: false });
  const { data: { user } } = await actor.db.auth.getUser();
  return {
    pending: needsOnboarding(user),
    // Email signups give username + DOB on the signup form; Google ones don't.
    needsProfile: !actor.hasBirthDate,
    userId: actor.id,
    username: actor.username,
  };
});
