import { ApiError, badRequest } from "@/lib/social/http";
import type { Actor } from "@/lib/social/pipeline";

/**
 * Record a self-declared date of birth (once). Under-13s can't use Zukan
 * (COPPA): the account is suspended pending deletion, flagged for staff, and
 * signed out. Used by onboarding and by the AgeGate prompt.
 */
export async function saveBirthDate(actor: Actor, raw: unknown): Promise<{ isTeen: boolean }> {
  if (actor.hasBirthDate) throw new ApiError(409, "already_set", "Your date of birth is already on file. Contact support to correct it.");
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(raw))) {
    throw badRequest("Enter a valid date of birth.");
  }
  const { error } = await actor.admin.from("user_private").insert({ user_id: actor.id, birth_date: raw });
  if (error) {
    if (error.message.includes("zukan_under_13")) {
      await actor.admin.from("profiles").update({ account_state: "suspended" }).eq("id", actor.id);
      await actor.admin.from("mod_actions").insert({
        action: "suspend_perm", target_user_id: actor.id, reason_code: "under_13",
        note: "Self-declared under 13 at age gate — delete account and data.",
      });
      await actor.db.auth.signOut();
      throw new ApiError(403, "under_13", "Sorry — you need to be at least 13 to use Zukan.");
    }
    if (error.message.includes("zukan_invalid_birth_date")) throw badRequest("Enter a valid date of birth.");
    throw new ApiError(500, "db_error", "Couldn't save that. Please try again.");
  }
  const { data: p } = await actor.admin.from("profiles").select("is_teen").eq("id", actor.id).single();
  return { isTeen: p?.is_teen ?? false };
}
