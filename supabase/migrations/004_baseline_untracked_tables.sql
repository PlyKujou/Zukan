-- Phase 0 baseline: tables that exist in production but were created ad hoc and
-- never checked in (guilds, guild_members, guild_posts, anime_comments).
-- Columns below match the live PostgREST schema as of 2026-11-29.
--
-- Every statement is idempotent: on production (where the tables exist) this is
-- a no-op apart from making sure RLS is enabled. Their existing POLICIES are not
-- touched here because their definitions aren't known yet — run
-- supabase/audit/inspect.sql and paste the output so they can be reconciled.

create table if not exists public.guilds (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  slug        text not null unique,
  description text default '',
  icon        text,
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz default now()
);

create table if not exists public.guild_members (
  guild_id  uuid not null references public.guilds(id) on delete cascade,
  user_id   uuid not null references auth.users(id) on delete cascade,
  role      text not null default 'member',
  joined_at timestamptz default now(),
  primary key (guild_id, user_id)
);

create table if not exists public.guild_posts (
  id         uuid primary key default gen_random_uuid(),
  guild_id   uuid not null references public.guilds(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  title      text,
  body       text not null,
  created_at timestamptz default now()
);

create table if not exists public.anime_comments (
  id         uuid primary key default gen_random_uuid(),
  mal_id     integer not null,
  user_id    uuid not null references auth.users(id) on delete cascade,
  body       text not null,
  created_at timestamptz default now(),
  media_type text not null default 'anime' check (media_type in ('anime','manga'))
);

alter table public.guilds         enable row level security;
alter table public.guild_members  enable row level security;
alter table public.guild_posts    enable row level security;
alter table public.anime_comments enable row level security;

create index if not exists guild_members_user_idx on public.guild_members (user_id);
create index if not exists guild_posts_guild_created_idx on public.guild_posts (guild_id, created_at desc);
create index if not exists anime_comments_media_idx on public.anime_comments (media_type, mal_id, created_at desc);
