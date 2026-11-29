import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let admin: SupabaseClient | null | undefined;

/**
 * Service-role Supabase client — bypasses RLS. Server-only: never import this
 * from a "use client" file. Returns null when SUPABASE_SERVICE_ROLE_KEY isn't
 * set, so callers can degrade gracefully (e.g. skip catalog writes).
 */
export function getAdminClient(): SupabaseClient | null {
  if (admin !== undefined) return admin;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  admin = key
    ? createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
    : null;
  return admin;
}
