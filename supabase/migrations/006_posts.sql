-- Phase 1/2: unified posts (text, replies, polls, review/rec shares, reposts),
-- media tags, mentions, reactions, bookmarks, polls.
--
-- WRITE MODEL: there are deliberately no insert/update/delete policies for
-- clients on these tables. All writes go through /api/social/* route handlers,
-- which run the write pipeline (validation, rate limits, blocks, moderation)
-- and then write with the service role. Reads use RLS via can_view_post().
--
-- Media is referenced as (media_type, mal_id), matching list_entries, so spoiler
-- and interest checks can compare directly against a viewer's progress.
-- Run after 005.

create table if not exists public.posts (
  id            uuid primary key default gen_random_uuid(),
  author_id     uuid not null references auth.users(id) on delete cascade,
  kind          text not null default 'text'
                check (kind in ('text', 'review', 'recommendation', 'poll', 'list_update', 'collab_list_share', 'repost')),
  body          text not null default '' check (char_length(body) <= 5000),
  -- threading: parent = direct parent, root = top of thread
  parent_id     uuid references public.posts(id) on delete set null,
  root_id       uuid references public.posts(id) on delete set null,
  depth         smallint not null default 0,
  -- context
  guild_id      uuid references public.guilds(id) on delete cascade,
  audience      text not null default 'public' check (audience in ('public', 'followers', 'guild', 'mentioned')),
  ref_review_id uuid references public.reviews(id) on delete cascade,
  ref_rec_id    uuid references public.recommendations(id) on delete cascade,
  ref_collab_list_id uuid,           -- FK added in 009
  repost_of_id  uuid references public.posts(id) on delete cascade,
  -- spoilers: "this post spoils <media> up to <unit>" (unit null = whole work)
  spoiler_media_type text check (spoiler_media_type in ('anime', 'manga')),
  spoiler_mal_id     integer,
  spoiler_unit       integer check (spoiler_unit is null or spoiler_unit > 0),
  has_inline_spoilers boolean not null default false,
  content_warning text check (content_warning is null or char_length(content_warning) <= 100),
  -- author controls
  reply_policy  text not null default 'everyone' check (reply_policy in ('everyone', 'following', 'mutuals', 'nobody')),
  -- moderation / lifecycle
  state         text not null default 'published'
                check (state in ('pending_review', 'published', 'limited', 'removed', 'deleted')),
  is_sensitive  boolean not null default false,
  -- denormalized counters (maintained by triggers below)
  reply_count     integer not null default 0,
  thread_count    integer not null default 0,
  reaction_count  integer not null default 0,
  reaction_counts jsonb not null default '{}'::jsonb,
  bookmark_count  integer not null default 0,
  repost_count    integer not null default 0,
  created_at    timestamptz not null default now(),
  edited_at     timestamptz,
  deleted_at    timestamptz,
  check ((spoiler_mal_id is null) = (spoiler_media_type is null)),
  check (audience <> 'guild' or guild_id is not null)
);

create index if not exists posts_author_created_idx on public.posts (author_id, created_at desc);
create index if not exists posts_root_idx          on public.posts (root_id, created_at) where root_id is not null;
create index if not exists posts_parent_idx        on public.posts (parent_id) where parent_id is not null;
create index if not exists posts_guild_created_idx on public.posts (guild_id, created_at desc) where guild_id is not null;
create index if not exists posts_top_created_idx   on public.posts (created_at desc) where parent_id is null and state = 'published';

create table if not exists public.post_media_tags (
  post_id    uuid not null references public.posts(id) on delete cascade,
  media_type text not null check (media_type in ('anime', 'manga')),
  mal_id     integer not null,
  title      text not null default '',
  image_url  text not null default '',
  genres     text[] not null default '{}',
  is_adult   boolean not null default false,
  primary key (post_id, media_type, mal_id)
);
create index if not exists post_media_tags_media_idx on public.post_media_tags (media_type, mal_id, post_id);

create table if not exists public.post_mentions (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (post_id, user_id)
);
create index if not exists post_mentions_user_idx on public.post_mentions (user_id);

create table if not exists public.post_hashtags (
  post_id uuid not null references public.posts(id) on delete cascade,
  tag     text not null check (char_length(tag) between 1 and 50),
  primary key (post_id, tag)
);
create index if not exists post_hashtags_tag_idx on public.post_hashtags (tag, post_id);

create table if not exists public.post_edits (
  id        bigserial primary key,
  post_id   uuid not null references public.posts(id) on delete cascade,
  body      text not null,
  edited_at timestamptz not null default now()
);

-- ─── Visibility ─────────────────────────────────────────────────────────────
create or replace function private.is_guild_member(uid uuid, gid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select uid is not null and gid is not null and exists (
    select 1 from guild_members where guild_id = gid and user_id = uid
  )
$$;

create or replace function private.can_view_post(
  viewer uuid, p_author uuid, p_audience text, p_guild uuid, p_state text, p_id uuid
) returns boolean language sql stable security definer set search_path = public as $$
  select case
    when viewer is not null and viewer = p_author then p_state <> 'deleted'
    when private.is_moderator(viewer) then true
    when p_state not in ('published', 'limited') then false
    when not private.can_view_profile(viewer, p_author) then false
    when p_audience = 'public'    then true
    when p_audience = 'followers' then private.is_following(viewer, p_author)
    when p_audience = 'guild'     then private.is_guild_member(viewer, p_guild)
    when p_audience = 'mentioned' then exists (select 1 from post_mentions where post_id = p_id and user_id = viewer)
    else false
  end
$$;

alter table public.posts           enable row level security;
alter table public.post_media_tags enable row level security;
alter table public.post_mentions   enable row level security;
alter table public.post_hashtags   enable row level security;
alter table public.post_edits      enable row level security;

drop policy if exists "posts_select" on public.posts;
create policy "posts_select" on public.posts for select
  using (private.can_view_post(auth.uid(), author_id, audience, guild_id, state, id));

drop policy if exists "post_media_tags_select" on public.post_media_tags;
create policy "post_media_tags_select" on public.post_media_tags for select
  using (exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "post_mentions_select" on public.post_mentions;
create policy "post_mentions_select" on public.post_mentions for select
  using (exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "post_hashtags_select" on public.post_hashtags;
create policy "post_hashtags_select" on public.post_hashtags for select
  using (exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "post_edits_select" on public.post_edits;
create policy "post_edits_select" on public.post_edits for select
  using (exists (select 1 from public.posts p where p.id = post_id));

-- ─── Reactions ──────────────────────────────────────────────────────────────
create table if not exists public.reactions (
  post_id    uuid not null references public.posts(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  kind       text not null check (kind in ('like', 'love', 'laugh', 'wow', 'sad', 'fire', 'peak')),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index if not exists reactions_user_idx on public.reactions (user_id, created_at desc);
alter table public.reactions enable row level security;
drop policy if exists "reactions_select" on public.reactions;
create policy "reactions_select" on public.reactions for select using (
  exists (select 1 from public.posts p where p.id = post_id)
  and not private.is_blocked_either(auth.uid(), user_id)
);

-- ─── Bookmarks (private) ────────────────────────────────────────────────────
create table if not exists public.bookmark_folders (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 60),
  created_at timestamptz not null default now()
);
create table if not exists public.bookmarks (
  user_id    uuid not null references auth.users(id) on delete cascade,
  post_id    uuid not null references public.posts(id) on delete cascade,
  folder_id  uuid references public.bookmark_folders(id) on delete set null,
  note       text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);
create index if not exists bookmarks_user_created_idx on public.bookmarks (user_id, created_at desc);
alter table public.bookmark_folders enable row level security;
alter table public.bookmarks enable row level security;
drop policy if exists "bookmark_folders_own" on public.bookmark_folders;
create policy "bookmark_folders_own" on public.bookmark_folders for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "bookmarks_select_own" on public.bookmarks;
create policy "bookmarks_select_own" on public.bookmarks for select using (auth.uid() = user_id);

-- ─── Polls ──────────────────────────────────────────────────────────────────
create table if not exists public.polls (
  post_id     uuid primary key references public.posts(id) on delete cascade,
  question    text not null check (char_length(question) between 1 and 300),
  multi       boolean not null default false,
  max_choices smallint not null default 1 check (max_choices between 1 and 6),
  closes_at   timestamptz not null,
  results_visibility text not null default 'after_vote' check (results_visibility in ('after_vote', 'after_close', 'always')),
  voter_count integer not null default 0,
  closed_notified boolean not null default false
);
create table if not exists public.poll_options (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid not null references public.polls(post_id) on delete cascade,
  position   smallint not null,
  label      text not null default '' check (char_length(label) <= 100),
  media_type text check (media_type in ('anime', 'manga')),
  mal_id     integer,
  image_url  text,
  vote_count integer not null default 0,
  unique (post_id, position)
);
create table if not exists public.poll_votes (
  post_id    uuid not null references public.polls(post_id) on delete cascade,
  option_id  uuid not null references public.poll_options(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, option_id, user_id)
);
create index if not exists poll_votes_user_idx on public.poll_votes (user_id, post_id);
alter table public.polls enable row level security;
alter table public.poll_options enable row level security;
alter table public.poll_votes enable row level security;
drop policy if exists "polls_select" on public.polls;
create policy "polls_select" on public.polls for select using (exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "poll_options_select" on public.poll_options;
create policy "poll_options_select" on public.poll_options for select using (exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "poll_votes_select_own" on public.poll_votes;
create policy "poll_votes_select_own" on public.poll_votes for select using (auth.uid() = user_id);

-- ─── Counter triggers ───────────────────────────────────────────────────────
create or replace function public.posts_counters()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.parent_id is not null then
      update posts set reply_count = reply_count + 1 where id = new.parent_id;
    end if;
    if new.root_id is not null then
      update posts set thread_count = thread_count + 1 where id = new.root_id;
    end if;
    if new.repost_of_id is not null then
      update posts set repost_count = repost_count + 1 where id = new.repost_of_id;
    end if;
  elsif tg_op = 'UPDATE' and old.state in ('published', 'limited') and new.state in ('removed', 'deleted') then
    if new.parent_id is not null then
      update posts set reply_count = greatest(reply_count - 1, 0) where id = new.parent_id;
    end if;
    if new.root_id is not null then
      update posts set thread_count = greatest(thread_count - 1, 0) where id = new.root_id;
    end if;
    if new.repost_of_id is not null then
      update posts set repost_count = greatest(repost_count - 1, 0) where id = new.repost_of_id;
    end if;
  end if;
  return null;
end; $$;
drop trigger if exists posts_counters_trg on public.posts;
create trigger posts_counters_trg after insert or update of state on public.posts
  for each row execute procedure public.posts_counters();

create or replace function public.reactions_counters()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('DELETE', 'UPDATE') then
    update posts
       set reaction_count = greatest(reaction_count - 1, 0),
           reaction_counts = jsonb_set(reaction_counts, array[old.kind],
             to_jsonb(greatest(coalesce((reaction_counts->>old.kind)::int, 0) - 1, 0)))
     where id = old.post_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    update posts
       set reaction_count = reaction_count + 1,
           reaction_counts = jsonb_set(reaction_counts, array[new.kind],
             to_jsonb(coalesce((reaction_counts->>new.kind)::int, 0) + 1))
     where id = new.post_id;
  end if;
  return null;
end; $$;
drop trigger if exists reactions_counters_trg on public.reactions;
create trigger reactions_counters_trg after insert or update or delete on public.reactions
  for each row execute procedure public.reactions_counters();

create or replace function public.bookmarks_counters()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update posts set bookmark_count = bookmark_count + 1 where id = new.post_id;
  else
    update posts set bookmark_count = greatest(bookmark_count - 1, 0) where id = old.post_id;
  end if;
  return null;
end; $$;
drop trigger if exists bookmarks_counters_trg on public.bookmarks;
create trigger bookmarks_counters_trg after insert or delete on public.bookmarks
  for each row execute procedure public.bookmarks_counters();

-- Cast a poll vote atomically (service role). Returns false if closed / already voted / invalid.
create or replace function public.cast_poll_vote(p_post uuid, p_user uuid, p_options uuid[])
returns boolean language plpgsql security definer set search_path = public as $$
declare pl polls%rowtype; n integer;
begin
  select * into pl from polls where post_id = p_post for update;
  if not found or pl.closes_at <= now() then return false; end if;
  if exists (select 1 from poll_votes where post_id = p_post and user_id = p_user) then return false; end if;
  n := coalesce(array_length(p_options, 1), 0);
  if n = 0 or n > (case when pl.multi then pl.max_choices else 1 end) then return false; end if;
  if (select count(*) from poll_options where post_id = p_post and id = any(p_options)) <> n then return false; end if;

  insert into poll_votes (post_id, option_id, user_id) select p_post, unnest(p_options), p_user;
  update poll_options set vote_count = vote_count + 1 where post_id = p_post and id = any(p_options);
  update polls set voter_count = voter_count + 1 where post_id = p_post;
  return true;
end; $$;
revoke all on function public.cast_poll_vote(uuid, uuid, uuid[]) from public, anon, authenticated;
