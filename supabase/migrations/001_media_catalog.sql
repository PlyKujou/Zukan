-- Media catalog: our own copy of anime/manga metadata, filled lazily from the
-- providers in src/lib/media (AniList, Kitsu, ...) and refreshed by a cron job.
-- Purely additive — list_entries/reviews/recommendations keep their mal_id columns.
-- Run in the Supabase SQL editor.

create extension if not exists pg_trgm;

create table if not exists public.media (
  id uuid primary key default gen_random_uuid(),
  media_type text not null check (media_type in ('anime', 'manga')),
  title text not null,
  title_english text,
  synopsis text,
  episodes integer,
  chapters integer,
  volumes integer,
  score numeric,
  status text not null default '',
  year integer,
  aired_from text,
  aired_string text not null default '',
  broadcast jsonb,
  image_url text not null default '',
  image_large_url text not null default '',
  genres jsonb not null default '[]',
  source text not null,                       -- provider that last supplied this row
  fetched_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- External ids per provider. Everything in the app is keyed on MAL id today;
-- other providers' ids can be added here without touching the media table.
create table if not exists public.media_external_ids (
  media_id uuid not null references public.media(id) on delete cascade,
  provider text not null,
  external_id text not null,
  media_type text not null check (media_type in ('anime', 'manga')),
  primary key (provider, external_id, media_type)
);

create index if not exists media_external_ids_media_id_idx on public.media_external_ids (media_id);
create index if not exists media_fetched_at_idx on public.media (fetched_at);
create index if not exists media_status_idx on public.media (status);
create index if not exists media_title_trgm_idx on public.media using gin (title gin_trgm_ops);
create index if not exists media_title_english_trgm_idx on public.media using gin (title_english gin_trgm_ops);

-- Convenience view: a media row plus its MAL id, i.e. what the app's Anime type needs.
create or replace view public.media_with_mal with (security_invoker = true) as
  select m.*, e.external_id::integer as mal_id
  from public.media m
  join public.media_external_ids e
    on e.media_id = m.id and e.provider = 'mal';

-- Public read, no client writes (writes go through the service role).
alter table public.media enable row level security;
alter table public.media_external_ids enable row level security;

drop policy if exists "media is public" on public.media;
create policy "media is public" on public.media for select using (true);
drop policy if exists "media ids are public" on public.media_external_ids;
create policy "media ids are public" on public.media_external_ids for select using (true);

-- Upsert a batch of Anime-shaped items (see src/lib/media/types.ts), matched by MAL id.
create or replace function public.upsert_media(items jsonb, src text)
returns void
language plpgsql
set search_path = public, extensions
as $$
declare
  it jsonb;
  mid uuid;
begin
  for it in select * from jsonb_array_elements(items) loop
    select media_id into mid from media_external_ids
      where provider = 'mal'
        and external_id = it->>'mal_id'
        and media_type = it->>'mediaType';

    if mid is null then
      insert into media (media_type, title, source)
        values (it->>'mediaType', it->>'title', src)
        returning id into mid;
      insert into media_external_ids (media_id, provider, external_id, media_type)
        values (mid, 'mal', it->>'mal_id', it->>'mediaType')
        on conflict do nothing;
    end if;

    update media set
      title = it->>'title',
      title_english = it->>'title_english',
      synopsis = it->>'synopsis',
      episodes = (it->>'episodes')::integer,
      chapters = (it->>'chapters')::integer,
      volumes = (it->>'volumes')::integer,
      score = (it->>'score')::numeric,
      status = coalesce(it->>'status', ''),
      year = (it->>'year')::integer,
      aired_from = it->'aired'->>'from',
      aired_string = coalesce(it->'aired'->>'string', ''),
      broadcast = nullif(it->'broadcast', 'null'::jsonb),
      image_url = coalesce(it->'images'->'jpg'->>'image_url', ''),
      image_large_url = coalesce(it->'images'->'jpg'->>'large_image_url', ''),
      genres = coalesce(it->'genres', '[]'::jsonb),
      source = src,
      fetched_at = now()
    where id = mid;
  end loop;
end;
$$;

revoke all on function public.upsert_media(jsonb, text) from public, anon, authenticated;

-- Fuzzy title search for when every provider is down.
create or replace function public.search_media(q text, mtype text, lim integer, off integer)
returns setof public.media_with_mal
language sql
stable
set search_path = public, extensions
as $$
  select * from media_with_mal
  where media_type = mtype
    and (title ilike '%' || q || '%' or title_english ilike '%' || q || '%'
         or title % q or title_english % q)
  order by greatest(similarity(title, q), similarity(coalesce(title_english, ''), q)) desc,
           score desc nulls last
  limit lim offset off;
$$;

-- Titles users already track (lists, reviews, recommendations) that aren't in
-- the catalog yet. Drives the backfill half of /api/cron/sync-media.
create or replace function public.untracked_media(lim integer)
returns table (mal_id integer, media_type text)
language sql
stable
set search_path = public, extensions
as $$
  with tracked as (
    select l.mal_id, l.media_type from list_entries l
    union select r.mal_id, r.media_type from reviews r
    union select rc.source_mal_id, 'anime' from recommendations rc
    union select rc.target_mal_id, 'anime' from recommendations rc
  )
  select t.mal_id, t.media_type from tracked t
  where not exists (
    select 1 from media_external_ids e
    where e.provider = 'mal' and e.external_id = t.mal_id::text and e.media_type = t.media_type
  )
  limit lim;
$$;

revoke all on function public.untracked_media(integer) from public, anon, authenticated;
