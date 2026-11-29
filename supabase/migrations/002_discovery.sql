-- Discovery features powered by the media catalog (001_media_catalog.sql).
-- Run in the Supabase SQL editor after 001.

-- How much an entry says about the user's taste: explicit rating when present,
-- otherwise inferred from status. Plan-to-watch is intent, not taste, so it's 0.
create or replace function public.taste_weight(status text, rating integer)
returns numeric
language sql
immutable
as $$
  select case
    when rating is not null then (rating - 5.5) / 4.5    -- 1 → -1, 10 → +1
    when status = 'completed' then 0.6
    when status = 'watching'  then 0.4
    when status = 'on_hold'   then 0.1
    when status = 'dropped'   then -0.8
    else 0
  end;
$$;

-- A random catalog title, skipping anything already on the caller's list.
create or replace function public.random_media(mtype text, genre text default null)
returns integer
language sql
volatile
security definer
set search_path = public, extensions
as $$
  select c.mal_id from media_with_mal c
  where c.media_type = mtype
    and (genre is null or c.genres @> jsonb_build_array(jsonb_build_object('name', genre)))
    and not exists (
      select 1 from list_entries l
      where l.user_id = auth.uid() and l.mal_id = c.mal_id and l.media_type = c.media_type
    )
  order by random()
  limit 1;
$$;

-- Personal suggestions for the signed-in user (always auth.uid(), never an
-- arbitrary user). Two signals, merged:
--   'fans'   — collaborative: users whose lists agree with yours, and what they liked
--   'genres' — content: catalog titles matching the genres you like
-- Other users' lists are only read in aggregate; no user ids leave the function.
create or replace function public.suggest_for_me(mtype text, lim integer default 14)
returns table (mal_id integer, reason text, fans integer, score numeric)
language sql
stable
security definer
set search_path = public, extensions
as $$
  with me as (
    select l.mal_id, taste_weight(l.status, l.rating) as w
    from list_entries l
    where l.user_id = auth.uid() and l.media_type = mtype
  ),
  others as (
    select l.user_id, l.mal_id, taste_weight(l.status, l.rating) as w
    from list_entries l
    where l.user_id <> auth.uid() and l.media_type = mtype
  ),
  neighbours as (
    select o.user_id, sum(m.w * o.w) as sim
    from me m join others o on o.mal_id = m.mal_id
    group by o.user_id
    having count(*) >= 2 and sum(m.w * o.w) > 0
  ),
  collab as (
    select o.mal_id, sum(n.sim * o.w) as score, count(distinct o.user_id)::integer as fans
    from others o join neighbours n on n.user_id = o.user_id
    where o.w > 0 and o.mal_id not in (select mal_id from me)
    group by o.mal_id
  ),
  my_genres as (
    select g->>'name' as genre, sum(m.w) as gw
    from me m
    join media_with_mal c on c.mal_id = m.mal_id and c.media_type = mtype
    cross join lateral jsonb_array_elements(c.genres) g
    where m.w > 0
    group by 1
  ),
  content as (
    select c.mal_id,
           (sum(mg.gw) / sqrt(greatest(jsonb_array_length(c.genres), 1))
             * (0.5 + coalesce(c.score, 5) / 20))::numeric as score
    from media_with_mal c
    cross join lateral jsonb_array_elements(c.genres) g
    join my_genres mg on mg.genre = g->>'name'
    where c.media_type = mtype and c.mal_id not in (select mal_id from me)
    group by c.mal_id, c.genres, c.score
  ),
  merged as (
    select mal_id, 'fans' as reason, fans, score, 0 as tier from collab
    union all
    select mal_id, 'genres', 0, score, 1 from content
    where mal_id not in (select mal_id from collab)
  )
  select m.mal_id, m.reason, m.fans, round(m.score, 3)
  from merged m
  -- only titles we can actually render (the daily sync backfills tracked titles)
  where exists (select 1 from media_with_mal c where c.mal_id = m.mal_id and c.media_type = mtype)
  order by m.tier, m.score desc
  limit lim;
$$;

revoke all on function public.random_media(text, text) from public;
-- Supabase grants anon execute on new functions by default; revoking from
-- public alone doesn't undo that.
revoke all on function public.suggest_for_me(text, integer) from public, anon;
grant execute on function public.random_media(text, text) to anon, authenticated;
grant execute on function public.suggest_for_me(text, integer) to authenticated;
