import type { User } from "@supabase/supabase-js";

/**
 * New accounts carry app_metadata.onboarding = "pending" (set by a DB trigger,
 * migration 013) until /api/onboarding/complete marks them "done". Accounts
 * from before that migration have no key and count as onboarded.
 */
export function needsOnboarding(user: Pick<User, "app_metadata"> | null | undefined): boolean {
  return user?.app_metadata?.onboarding === "pending";
}

export const USERNAME_RE = /^[a-zA-Z0-9_]{3,30}$/;

/** Paths a mid-onboarding user may still reach. */
export function allowedDuringOnboarding(pathname: string): boolean {
  return pathname === "/onboarding" || pathname.startsWith("/api/") || pathname.startsWith("/auth/");
}
