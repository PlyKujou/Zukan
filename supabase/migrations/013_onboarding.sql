-- Onboarding for every new account, including Google sign-ins.
--
-- 1. New auth users get app_metadata.onboarding = 'pending'. app_metadata is
--    only writable by the service role and rides along in the session JWT, so
--    middleware can send unfinished accounts to /onboarding without a DB query.
--    /api/onboarding/complete flips it to 'done' (only once a birth date is on
--    file). Accounts that existed before this migration have no key and are
--    treated as onboarded.
--
-- 2. Usernames: Google sign-ins got their email prefix as username, and if that
--    was taken (or invalid, e.g. "first.last") the profile insert silently did
--    nothing, leaving an account with no profile. Now the name is sanitised and
--    made unique with a numeric suffix. Users pick their real one in onboarding.
--
-- Idempotent.

create or replace function private.mark_onboarding_pending()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.raw_app_meta_data := coalesce(new.raw_app_meta_data, '{}'::jsonb) || '{"onboarding": "pending"}'::jsonb;
  return new;
end; $$;

drop trigger if exists on_auth_user_onboarding on auth.users;
create trigger on_auth_user_onboarding before insert on auth.users
  for each row execute function private.mark_onboarding_pending();

-- A free username derived from `wanted`: only [a-zA-Z0-9_], 3–30 chars, and a
-- numeric suffix if it's taken (case-insensitively).
create or replace function private.unique_username(wanted text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  base text := left(regexp_replace(coalesce(wanted, ''), '[^a-zA-Z0-9_]', '', 'g'), 24);
  candidate text;
begin
  if length(base) < 3 then base := 'user' || base; end if;
  candidate := base;
  for i in 1..50 loop
    exit when not exists (select 1 from public.profiles where lower(username) = lower(candidate));
    candidate := base || (1000 + floor(random() * 9000))::int;
  end loop;
  return candidate;
end; $$;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare bd date;
begin
  insert into public.profiles (id, username)
  values (new.id, private.unique_username(coalesce(new.raw_user_meta_data->>'username', split_part(new.email, '@', 1))))
  on conflict (id) do nothing;
  insert into public.user_settings (user_id) values (new.id) on conflict do nothing;

  if new.raw_user_meta_data ? 'birth_date' then
    begin
      bd := (new.raw_user_meta_data->>'birth_date')::date;
    exception when others then
      raise exception 'zukan_invalid_birth_date' using errcode = 'P0001';
    end;
    -- apply_age() raises for under-13s, which aborts the whole signup.
    insert into public.user_private (user_id, birth_date) values (new.id, bd);
  end if;
  return new;
end; $$;
