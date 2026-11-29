-- SECURITY: get_email_by_username was SECURITY DEFINER in the public schema and
-- (by Supabase's default grants) executable by the anon role — anyone with the
-- public anon key could turn any username into that user's email address.
-- Username login now resolves the email server-side in /api/auth/login using
-- the service role, so the function is no longer needed.
--
-- DEPLOY ORDER: deploy the app code containing /api/auth/login FIRST, then run
-- this in the Supabase SQL editor. (Running it first breaks username login on
-- the old deployment until the new one is live.)

revoke all on function public.get_email_by_username(text) from public, anon, authenticated;
drop function if exists public.get_email_by_username(text);
