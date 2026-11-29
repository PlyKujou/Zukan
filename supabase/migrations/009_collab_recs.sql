-- Phase 4: collaborative lists, direct (person-to-person) recommendations,
-- helpfulness votes on recommendations. Run after 008.

create table if not exists public.collab_lists (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references auth.users(id) on delete cascade,
  guild_id     uuid references public.guilds(id) on delete cascade,
  title        text not null check (char_length(title) between 1 and 120),
  description  text not null default '' check (char_length(description) <= 2000),
  kind         text not null default 'curated' check (kind in ('curated', 'ranked', 'watch_party', 'backlog')),
  visibility   text not null default 'members' check (visibility in ('public', 'followers', 'members')),
  join_policy  text not null default 'invite' check (join_policy in ('invite', 'link', 'open')),
  invite_token text unique,
  media_filter text not null default 'any' check (media_filter in ('anime', 'manga', 'any')),
  is_adult_ok  boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists collab_lists_owner_idx on public.collab_lists (owner_id);

create table if not exists public.collab_list_members (
  list_id   uuid not null references public.collab_lists(id) on delete cascade,
  user_id   uuid not null references auth.users(id) on delete cascade,
  role      text not null check (role in ('owner', 'editor', 'contributor', 'viewer')),
  state     text not null default 'active' check (state in ('invited', 'active')),
  joined_at timestamptz not null default now(),
  primary key (list_id, user_id)
);
create index if not exists collab_list_members_user_idx on public.collab_list_members (user_id);

create table if not exists public.collab_list_items (
  id          uuid primary key default gen_random_uuid(),
  list_id     uuid not null references public.collab_lists(id) on delete cascade,
  media_type  text not null check (media_type in ('anime', 'manga')),
  mal_id      integer not null,
  title       text not null default '',
  image_url   text not null default '',
  episodes    integer,
  added_by    uuid references auth.users(id) on delete set null,
  position    text not null,                -- fractional index; sort by position collate "C"
  note        text check (note is null or char_length(note) <= 500),
  state       text not null default 'accepted' check (state in ('suggested', 'accepted')),
  target_unit integer check (target_unit is null or target_unit > 0),
  target_date date,
  score       integer not null default 0,    -- sum of votes (ranked lists)
  created_at  timestamptz not null default now(),
  unique (list_id, media_type, mal_id)
);
create index if not exists collab_list_items_order_idx on public.collab_list_items (list_id, position collate "C");

create table if not exists public.collab_list_votes (
  item_id uuid not null references public.collab_list_items(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  value   smallint not null check (value in (-1, 1)),
  primary key (item_id, user_id)
);

create table if not exists public.collab_list_events (
  id         bigserial primary key,
  list_id    uuid not null references public.collab_lists(id) on delete cascade,
  actor_id   uuid references auth.users(id) on delete set null,
  type       text not null,
  payload    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists collab_list_events_list_idx on public.collab_list_events (list_id, id desc);

do $$ begin
  alter table public.posts add constraint posts_ref_collab_list_fk
    foreign key (ref_collab_list_id) references public.collab_lists(id) on delete cascade;
exception when duplicate_object then null;
end $$;

create or replace function private.collab_role(viewer uuid, lid uuid)
returns text language sql stable security definer set search_path = public as $$
  select role from collab_list_members where list_id = lid and user_id = viewer and state = 'active'
$$;

create or replace function private.can_view_collab_list(viewer uuid, lid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when private.collab_role(viewer, l.id) is not null then true
      when exists (select 1 from collab_list_members where list_id = l.id and user_id = viewer) then true  -- invited
      when private.is_moderator(viewer) then true
      when private.is_blocked_either(viewer, l.owner_id) then false
      when l.visibility = 'public' then private.can_view_profile(viewer, l.owner_id)
      when l.visibility = 'followers' then private.is_following(viewer, l.owner_id)
      else false
    end
    from collab_lists l where l.id = lid), false)
$$;

alter table public.collab_lists        enable row level security;
alter table public.collab_list_members enable row level security;
alter table public.collab_list_items   enable row level security;
alter table public.collab_list_votes   enable row level security;
alter table public.collab_list_events  enable row level security;

drop policy if exists "collab_lists_select" on public.collab_lists;
create policy "collab_lists_select" on public.collab_lists for select using (private.can_view_collab_list(auth.uid(), id));
drop policy if exists "collab_members_select" on public.collab_list_members;
create policy "collab_members_select" on public.collab_list_members for select using (private.can_view_collab_list(auth.uid(), list_id));
drop policy if exists "collab_items_select" on public.collab_list_items;
create policy "collab_items_select" on public.collab_list_items for select using (private.can_view_collab_list(auth.uid(), list_id));
drop policy if exists "collab_votes_select" on public.collab_list_votes;
create policy "collab_votes_select" on public.collab_list_votes for select using (auth.uid() = user_id);
drop policy if exists "collab_events_select" on public.collab_list_events;
create policy "collab_events_select" on public.collab_list_events for select using (private.can_view_collab_list(auth.uid(), list_id));
-- Writes: /api/social/collab-lists/* (service role) after role checks.

create or replace function public.collab_votes_score()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update collab_list_items
     set score = (select coalesce(sum(value), 0) from collab_list_votes where item_id = coalesce(new.item_id, old.item_id))
   where id = coalesce(new.item_id, old.item_id);
  return null;
end; $$;
drop trigger if exists collab_votes_score_trg on public.collab_list_votes;
create trigger collab_votes_score_trg after insert or update or delete on public.collab_list_votes
  for each row execute procedure public.collab_votes_score();

-- ─── Direct recommendations ─────────────────────────────────────────────────
create table if not exists public.direct_recs (
  id         uuid primary key default gen_random_uuid(),
  from_id    uuid not null references auth.users(id) on delete cascade,
  to_id      uuid not null references auth.users(id) on delete cascade,
  media_type text not null check (media_type in ('anime', 'manga')),
  mal_id     integer not null,
  title      text not null default '',
  image_url  text not null default '',
  note       text check (note is null or char_length(note) <= 500),
  state      text not null default 'sent' check (state in ('sent', 'added', 'dismissed')),
  created_at timestamptz not null default now(),
  unique (from_id, to_id, media_type, mal_id),
  check (from_id <> to_id)
);
create index if not exists direct_recs_to_idx on public.direct_recs (to_id, state, created_at desc);
alter table public.direct_recs enable row level security;
drop policy if exists "direct_recs_select" on public.direct_recs;
create policy "direct_recs_select" on public.direct_recs for select using (auth.uid() in (from_id, to_id));

-- ─── Recommendation helpfulness ─────────────────────────────────────────────
alter table public.recommendations add column if not exists helpful_count integer not null default 0;

create table if not exists public.rec_votes (
  rec_id  uuid not null references public.recommendations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  value   smallint not null check (value in (-1, 1)),
  primary key (rec_id, user_id)
);
alter table public.rec_votes enable row level security;
drop policy if exists "rec_votes_select_own" on public.rec_votes;
create policy "rec_votes_select_own" on public.rec_votes for select using (auth.uid() = user_id);

create or replace function public.rec_votes_count()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update recommendations
     set helpful_count = (select coalesce(sum(value), 0) from rec_votes where rec_id = coalesce(new.rec_id, old.rec_id))
   where id = coalesce(new.rec_id, old.rec_id);
  return null;
end; $$;
drop trigger if exists rec_votes_count_trg on public.rec_votes;
create trigger rec_votes_count_trg after insert or update or delete on public.rec_votes
  for each row execute procedure public.rec_votes_count();

-- Live updates on the collaborative list page (ignored if the publication doesn't exist).
do $$ begin
  alter publication supabase_realtime add table public.collab_list_events;
exception when others then null;
end $$;
