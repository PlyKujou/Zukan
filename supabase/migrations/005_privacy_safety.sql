-- Phase 1 foundation: privacy, age, blocking, visibility-aware RLS.
-- Replaces the `using (true)` read policies on profiles / list_entries / follows /
-- reviews / recommendations with checks that respect visibility and blocks.
-- Idempotent; run after 004.

-- Helper functions live in a schema PostgREST doesn't expose, so RLS policies
-- can call them but API clients can't probe relationships between other users.
create schema if not exists private;
grant usage on schema private to anon, authenticated, service_role;

-- ─── Profile privacy columns ────────────────────────────────────────────────
alter table public.profiles
  add column if not exists profile_visibility text not null default 'public'
    check (profile_visibility in ('public', 'followers', 'private')),
  add column if not exists list_visibility text not null default 'public'
    check (list_visibility in ('public', 'followers', 'only_me')),
  add column if not exists manual_follow_approval boolean not null default false,
  add column if not exists discoverable boolean not null default true,
  add column if not exists show_compat boolean not null default true,
  add column if not exists is_teen boolean not null default false,
  add column if not exists account_state text not null default 'active'
    check (account_state in ('active', 'limited', 'suspended', 'deleted'));

-- Users may update their own profile row, but never the server-managed columns.
create or replace function public.protect_profile_columns()
returns trigger language plpgsql as $$
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      new.is_teen := false;
      new.account_state := 'active';
    else
      new.is_teen := old.is_teen;
      new.account_state := old.account_state;
    end if;
  end if;
  return new;
end; $$;

drop trigger if exists profiles_protect_columns on public.profiles;
create trigger profiles_protect_columns before insert or update on public.profiles
  for each row execute procedure public.protect_profile_columns();

-- ─── Moderators (needed by the visibility helpers) ──────────────────────────
create table if not exists public.moderators (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  scope      text not null default 'global' check (scope in ('global')),
  granted_by uuid references auth.users(id) on delete set null,
  granted_at timestamptz not null default now()
);
alter table public.moderators enable row level security;
drop policy if exists "moderators_select_self" on public.moderators;
create policy "moderators_select_self" on public.moderators for select using (auth.uid() = user_id);
-- Grant moderator: insert a row with the service role / SQL editor.

-- ─── Age (kept out of profiles so others can never select it) ───────────────
create table if not exists public.user_private (
  user_id       uuid primary key references auth.users(id) on delete cascade,
  birth_date    date not null,
  age_assurance text not null default 'self_declared' check (age_assurance in ('self_declared', 'verified')),
  created_at    timestamptz not null default now()
);
alter table public.user_private enable row level security;
drop policy if exists "user_private_select_own" on public.user_private;
create policy "user_private_select_own" on public.user_private for select using (auth.uid() = user_id);
-- No client insert/update: written by the signup trigger or /api/social/me/birthdate (service role).

create or replace function private.age_years(d date)
returns integer language sql immutable as $$
  select extract(year from age(current_date, d))::integer
$$;

create or replace function public.apply_age()
returns trigger language plpgsql security definer set search_path = public as $$
declare years integer := private.age_years(new.birth_date);
begin
  if years < 13 then
    raise exception 'zukan_under_13' using errcode = 'P0001';
  end if;
  if years > 120 then
    raise exception 'zukan_invalid_birth_date' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' and old.birth_date is distinct from new.birth_date
     and old.age_assurance = 'verified' then
    raise exception 'zukan_birth_date_locked' using errcode = 'P0001';
  end if;

  update profiles set is_teen = (years < 18) where id = new.user_id;

  -- Teen safe defaults, applied once when the age is first recorded.
  if tg_op = 'INSERT' and years < 18 then
    update profiles
       set profile_visibility = case when profile_visibility = 'public' then 'followers' else profile_visibility end,
           list_visibility    = case when list_visibility = 'public' then 'followers' else list_visibility end,
           manual_follow_approval = true
     where id = new.user_id;
  end if;
  return new;
end; $$;

drop trigger if exists user_private_apply_age on public.user_private;
create trigger user_private_apply_age after insert or update of birth_date on public.user_private
  for each row execute procedure public.apply_age();

-- Daily: flip is_teen off on 18th birthdays (schedule via pg_cron or the sync cron).
create or replace function public.refresh_teen_flags()
returns integer language sql security definer set search_path = public as $$
  with changed as (
    update profiles p set is_teen = (private.age_years(u.birth_date) < 18)
      from user_private u
     where u.user_id = p.id and p.is_teen is distinct from (private.age_years(u.birth_date) < 18)
    returning 1
  ) select count(*)::integer from changed
$$;
revoke all on function public.refresh_teen_flags() from public, anon, authenticated;

-- ─── Per-user settings ──────────────────────────────────────────────────────
create table if not exists public.user_settings (
  user_id                  uuid primary key references auth.users(id) on delete cascade,
  dm_policy                text not null default 'mutuals' check (dm_policy in ('everyone', 'following', 'mutuals', 'none')),
  reply_policy             text not null default 'everyone' check (reply_policy in ('everyone', 'following', 'mutuals')),
  mention_policy           text not null default 'everyone' check (mention_policy in ('everyone', 'following', 'mutuals')),
  auto_share_list_activity boolean not null default true,
  spoiler_mode             text not null default 'progress' check (spoiler_mode in ('progress', 'hide_all', 'show_all')),
  show_adult_media         boolean not null default false,
  sensitive_media_blur     boolean not null default true,
  feed_default             text not null default 'for_you' check (feed_default in ('for_you', 'following')),
  feed_prefs               jsonb not null default '{}'::jsonb,
  notification_prefs       jsonb not null default '{}'::jsonb,
  updated_at               timestamptz not null default now()
);
alter table public.user_settings enable row level security;
drop policy if exists "user_settings_select_own" on public.user_settings;
drop policy if exists "user_settings_update_own" on public.user_settings;
drop policy if exists "user_settings_insert_own" on public.user_settings;
create policy "user_settings_select_own" on public.user_settings for select using (auth.uid() = user_id);
create policy "user_settings_update_own" on public.user_settings for update using (auth.uid() = user_id);
create policy "user_settings_insert_own" on public.user_settings for insert with check (auth.uid() = user_id);

-- Teen floors: whatever the client sends, a teen can't open DMs to non-mutuals
-- or turn on adult media.
create or replace function public.enforce_settings_floors()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from profiles where id = new.user_id and is_teen) then
    new.show_adult_media := false;
    if new.dm_policy in ('everyone', 'following') then new.dm_policy := 'mutuals'; end if;
  end if;
  new.updated_at := now();
  return new;
end; $$;
drop trigger if exists user_settings_floors on public.user_settings;
create trigger user_settings_floors before insert or update on public.user_settings
  for each row execute procedure public.enforce_settings_floors();

insert into public.user_settings (user_id) select id from public.profiles on conflict do nothing;

-- Signup: create profile + settings, and record the birth date when provided.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare bd date;
begin
  insert into public.profiles (id, username)
  values (new.id, coalesce(new.raw_user_meta_data->>'username', split_part(new.email, '@', 1)))
  on conflict do nothing;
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

-- ─── Follow requests ────────────────────────────────────────────────────────
alter table public.follows add column if not exists status text not null default 'accepted'
  check (status in ('pending', 'accepted'));
create index if not exists follows_following_idx on public.follows (following_id, status);

-- ─── Blocks & mutes ─────────────────────────────────────────────────────────
create table if not exists public.blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index if not exists blocks_blocked_idx on public.blocks (blocked_id, blocker_id);
alter table public.blocks enable row level security;
drop policy if exists "blocks_select_own" on public.blocks;
create policy "blocks_select_own" on public.blocks for select using (auth.uid() = blocker_id);
-- Writes go through /api/social/blocks (service role) so follow cleanup always happens.

create or replace function public.after_block()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from follows
   where (follower_id = new.blocker_id and following_id = new.blocked_id)
      or (follower_id = new.blocked_id and following_id = new.blocker_id);
  return new;
end; $$;
drop trigger if exists blocks_after_insert on public.blocks;
create trigger blocks_after_insert after insert on public.blocks
  for each row execute procedure public.after_block();

create table if not exists public.mutes (
  muter_id   uuid not null references auth.users(id) on delete cascade,
  muted_id   uuid not null references auth.users(id) on delete cascade,
  scope      text not null default 'all' check (scope in ('all', 'reposts', 'list_activity')),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (muter_id, muted_id),
  check (muter_id <> muted_id)
);
alter table public.mutes enable row level security;
drop policy if exists "mutes_own" on public.mutes;
create policy "mutes_own" on public.mutes for all using (auth.uid() = muter_id) with check (auth.uid() = muter_id);

create table if not exists public.muted_terms (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  term       text check (term is null or char_length(term) between 1 and 100),
  media_type text check (media_type in ('anime', 'manga')),
  mal_id     integer,
  applies_to text[] not null default '{feed,notifications}',
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  check ((term is not null) <> (mal_id is not null))
);
create index if not exists muted_terms_user_idx on public.muted_terms (user_id);
alter table public.muted_terms enable row level security;
drop policy if exists "muted_terms_own" on public.muted_terms;
create policy "muted_terms_own" on public.muted_terms for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ─── Visibility helpers (used by every read policy) ─────────────────────────
create or replace function private.is_blocked_either(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select a is not null and b is not null and exists (
    select 1 from blocks
     where (blocker_id = a and blocked_id = b) or (blocker_id = b and blocked_id = a)
  )
$$;

create or replace function private.is_following(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select a is not null and exists (
    select 1 from follows where follower_id = a and following_id = b and status = 'accepted'
  )
$$;

create or replace function private.is_moderator(uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select uid is not null and exists (select 1 from moderators where user_id = uid)
$$;

create or replace function private.can_view_profile(viewer uuid, owner uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when viewer is not null and viewer = owner then true
    when private.is_moderator(viewer) then true
    when private.is_blocked_either(viewer, owner) then false
    else coalesce((
      select case p.profile_visibility
               when 'public' then p.account_state <> 'suspended'
               else p.account_state <> 'suspended' and private.is_following(viewer, owner)
             end
        from profiles p where p.id = owner), false)
  end
$$;

create or replace function private.can_view_list(viewer uuid, owner uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when viewer is not null and viewer = owner then true
    when private.is_moderator(viewer) then true
    else coalesce((
      select case p.list_visibility
               when 'public'    then private.can_view_profile(viewer, owner)
               when 'followers' then private.can_view_profile(viewer, owner) and private.is_following(viewer, owner)
               else false
             end
        from profiles p where p.id = owner), false)
  end
$$;

-- ─── RLS rewrite: replace `using (true)` ────────────────────────────────────
-- Profiles: the row itself (username/avatar) stays visible so private profiles
-- can render a "this account is private" stub; blocked pairs can't see each other.
-- Bio/lists/stats are hidden in the app via can_view_profile().
drop policy if exists "profiles_select" on public.profiles;
create policy "profiles_select" on public.profiles for select
  using (not private.is_blocked_either(auth.uid(), id));

drop policy if exists "entries_select" on public.list_entries;
create policy "entries_select" on public.list_entries for select
  using (private.can_view_list(auth.uid(), user_id));

drop policy if exists "follows_select" on public.follows;
create policy "follows_select" on public.follows for select using (
  auth.uid() in (follower_id, following_id)
  or (status = 'accepted'
      and private.can_view_profile(auth.uid(), following_id)
      and private.can_view_profile(auth.uid(), follower_id))
);

drop policy if exists "follows_insert" on public.follows;
create policy "follows_insert" on public.follows for insert with check (
  auth.uid() = follower_id and follower_id <> following_id
  and not private.is_blocked_either(follower_id, following_id)
);
drop policy if exists "follows_update" on public.follows;
create policy "follows_update" on public.follows for update
  using (auth.uid() = following_id) with check (auth.uid() = following_id and status = 'accepted');
drop policy if exists "follows_delete" on public.follows;
create policy "follows_delete" on public.follows for delete
  using (auth.uid() in (follower_id, following_id));

-- New follows to private / approval-required accounts start as requests.
create or replace function public.set_follow_status()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    select case when p.profile_visibility <> 'public' or p.manual_follow_approval
                then 'pending' else 'accepted' end
      into new.status
      from profiles p where p.id = new.following_id;
    new.status := coalesce(new.status, 'accepted');
  elsif current_user in ('anon', 'authenticated') then
    -- only the status may change on update, and only pending → accepted
    new.follower_id := old.follower_id;
    new.following_id := old.following_id;
    new.created_at := old.created_at;
  end if;
  return new;
end; $$;
drop trigger if exists follows_set_status on public.follows;
create trigger follows_set_status before insert or update on public.follows
  for each row execute procedure public.set_follow_status();

drop policy if exists "reviews_select" on public.reviews;
create policy "reviews_select" on public.reviews for select
  using (private.can_view_profile(auth.uid(), user_id));

drop policy if exists "recs_select" on public.recommendations;
create policy "recs_select" on public.recommendations for select
  using (private.can_view_profile(auth.uid(), user_id));

-- ─── Catalog: age rating so adult titles can be filtered (audit A6) ─────────
alter table public.media add column if not exists is_adult boolean not null default false;
alter table public.media add column if not exists age_rating text;
