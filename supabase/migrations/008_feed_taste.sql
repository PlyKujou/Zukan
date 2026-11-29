-- Phase 3: interest profiles, taste compatibility, feed candidates, feedback,
-- impressions, snapshots. Run after 007.

create table if not exists public.user_interest_profiles (
  user_id        uuid primary key references auth.users(id) on delete cascade,
  genre_vec      jsonb not null default '{}'::jsonb,   -- {"Action": 0.42, ...} L2-normalized
  media_affinity jsonb not null default '{}'::jsonb,   -- {"anime:5114": 1.3, ...} top 200
  format_pref    jsonb not null default '{}'::jsonb,   -- {"anime": 0.7, "manga": 0.3}
  computed_at    timestamptz not null default now()
);
alter table public.user_interest_profiles enable row level security;
drop policy if exists "interest_select_own" on public.user_interest_profiles;
create policy "interest_select_own" on public.user_interest_profiles for select using (auth.uid() = user_id);

-- Interest weights per list entry:
--   status:  completed 1.0, watching 1.0, on_hold 0.5, plan_to_watch 0.3, dropped −0.5
--   rating:  unrated 0.6, else clamp((rating − user_mean)/2 + 0.6, −1, 1.5)
--   recency: half-life 1 year on updated_at
-- genre_vec = 0.8·normalize(Σ w·genre) + 0.2·normalize(favorite_genres)
create or replace function public.refresh_interest_profile(uid uuid)
returns void language plpgsql security definer set search_path = public as $$
declare mean_rating numeric; gv jsonb; ma jsonb; fp jsonb; fav text[];
begin
  select avg(rating) into mean_rating from list_entries where user_id = uid and rating is not null;
  select coalesce(favorite_genres, '{}') into fav from profiles where id = uid;

  with e as (
    select le.media_type, le.mal_id,
           (case le.status when 'completed' then 1.0 when 'watching' then 1.0 when 'on_hold' then 0.5
                           when 'plan_to_watch' then 0.3 else -0.5 end)
         * (case when le.rating is null then 0.6
                 else greatest(-1.0, least(1.5, (le.rating - coalesce(mean_rating, 7)) / 2.0 + 0.6)) end)
         * power(0.5, extract(epoch from (now() - le.updated_at)) / (365.0 * 86400)) as w
      from list_entries le where le.user_id = uid
  ),
  g as (
    select coalesce(gj->>'name', gj #>> '{}') as genre, sum(e.w) as w
      from e
      join media_external_ids x on x.provider = 'mal' and x.external_id = e.mal_id::text and x.media_type = e.media_type
      join media m on m.id = x.media_id
      cross join lateral jsonb_array_elements(m.genres) gj
     group by 1
  ),
  gn as (select genre, w / nullif(sqrt(sum(w * w) over ()), 0) as w from g),
  fv as (select unnest(fav) as genre, 1.0 / nullif(sqrt(cardinality(fav)), 0) as w),
  merged as (
    select genre, sum(w) as w from (
      select genre, 0.8 * w as w from gn
      union all select genre, 0.2 * w from fv
    ) s where genre is not null group by genre
  )
  select coalesce(jsonb_object_agg(genre, round(w::numeric, 4)), '{}'::jsonb) into gv from merged;

  select coalesce(jsonb_object_agg(k, round(w::numeric, 4)), '{}'::jsonb) into ma from (
    select media_type || ':' || mal_id as k, w from (
      select le.media_type, le.mal_id,
             (case le.status when 'completed' then 1.0 when 'watching' then 1.0 when 'on_hold' then 0.5
                             when 'plan_to_watch' then 0.3 else -0.5 end)
           * (case when le.rating is null then 0.6
                   else greatest(-1.0, least(1.5, (le.rating - coalesce(mean_rating, 7)) / 2.0 + 0.6)) end) as w
        from list_entries le where le.user_id = uid
    ) s order by abs(w) desc limit 200
  ) t;

  select coalesce(jsonb_object_agg(media_type, share), '{}'::jsonb) into fp from (
    select media_type, round(c::numeric / nullif(sum(c) over (), 0), 3) as share
      from (select media_type, count(*) c from list_entries where user_id = uid group by media_type) s
  ) t;

  insert into user_interest_profiles (user_id, genre_vec, media_affinity, format_pref, computed_at)
  values (uid, gv, ma, fp, now())
  on conflict (user_id) do update
    set genre_vec = excluded.genre_vec, media_affinity = excluded.media_affinity,
        format_pref = excluded.format_pref, computed_at = now();
end; $$;
revoke all on function public.refresh_interest_profile(uuid) from public, anon, authenticated;

create or replace function public.refresh_stale_interest_profiles(max_rows integer default 500)
returns integer language plpgsql security definer set search_path = public as $$
declare r record; n integer := 0;
begin
  for r in
    select p.id from profiles p
      left join user_interest_profiles ip on ip.user_id = p.id
     where ip.user_id is null
        or exists (select 1 from list_entries le where le.user_id = p.id and le.updated_at > ip.computed_at)
     limit max_rows
  loop
    perform public.refresh_interest_profile(r.id); n := n + 1;
  end loop;
  return n;
end; $$;
revoke all on function public.refresh_stale_interest_profiles(integer) from public, anon, authenticated;

-- ─── Taste compatibility ────────────────────────────────────────────────────
create table if not exists public.taste_compat (
  user_a       uuid not null references auth.users(id) on delete cascade,
  user_b       uuid not null references auth.users(id) on delete cascade,
  score        smallint not null,
  confidence   real not null,
  shared_count integer not null,
  top_shared   text[] not null default '{}',     -- "anime:5114"
  biggest_disagreement text,
  computed_at  timestamptz not null default now(),
  primary key (user_a, user_b),
  check (user_a < user_b)
);
create index if not exists taste_compat_b_idx on public.taste_compat (user_b, score desc);
create index if not exists taste_compat_a_idx on public.taste_compat (user_a, score desc);
alter table public.taste_compat enable row level security;
drop policy if exists "taste_compat_own" on public.taste_compat;
create policy "taste_compat_own" on public.taste_compat for select using (auth.uid() in (user_a, user_b));

-- Pure computation (no visibility checks) — internal only.
--   r  = Pearson correlation over shared ratings (n = shared rated count)
--   r' = r · n/(n+10)                      (shrink small overlaps)
--   J  = Jaccard over completed/watching sets
--   c  = share of shared titles where one rated ≥ 8 and the other dropped
--   score = 100 · clamp(0.5 + 0.4r' + 0.25√J − 0.05c, 0, 1);  confidence = min(1, n/30)
create or replace function private.compute_compat(a uuid, b uuid)
returns public.taste_compat language plpgsql stable security definer set search_path = public as $$
declare
  res public.taste_compat; n integer; r double precision; jac double precision; conflict double precision;
  shared_any integer;
begin
  select count(*), corr(x.rating, y.rating) into n, r
    from list_entries x join list_entries y
      on y.user_id = b and y.media_type = x.media_type and y.mal_id = x.mal_id
   where x.user_id = a and x.rating is not null and y.rating is not null;

  select coalesce(
           count(*) filter (where x.mal_id is not null and y.mal_id is not null)::double precision
           / nullif(count(*), 0), 0)
    into jac
    from (select media_type, mal_id from list_entries where user_id = a and status in ('completed', 'watching')) x
    full join (select media_type, mal_id from list_entries where user_id = b and status in ('completed', 'watching')) y
      on x.media_type = y.media_type and x.mal_id = y.mal_id;

  select count(*),
         count(*) filter (where (x.rating >= 8 and y.status = 'dropped') or (y.rating >= 8 and x.status = 'dropped'))
    into shared_any, conflict
    from list_entries x join list_entries y
      on y.user_id = b and y.media_type = x.media_type and y.mal_id = x.mal_id
   where x.user_id = a;
  conflict := conflict / greatest(shared_any, 1);

  r := coalesce(r, 0) * n / (n + 10.0);
  res.user_a := least(a, b);
  res.user_b := greatest(a, b);
  res.shared_count := n;
  res.confidence := least(1.0, n / 30.0);
  res.score := round(100 * greatest(0, least(1, 0.5 + 0.4 * r + 0.25 * sqrt(jac) - 0.05 * conflict)));

  select coalesce(array_agg(k order by s desc), '{}') into res.top_shared from (
    select x.media_type || ':' || x.mal_id as k, x.rating + y.rating as s
      from list_entries x join list_entries y
        on y.user_id = b and y.media_type = x.media_type and y.mal_id = x.mal_id
     where x.user_id = a and x.rating >= 8 and y.rating >= 8
     order by s desc limit 5) t;

  select x.media_type || ':' || x.mal_id into res.biggest_disagreement
    from list_entries x join list_entries y
      on y.user_id = b and y.media_type = x.media_type and y.mal_id = x.mal_id
   where x.user_id = a and x.rating is not null and y.rating is not null and abs(x.rating - y.rating) >= 4
   order by abs(x.rating - y.rating) desc limit 1;

  res.computed_at := now();
  return res;
end; $$;

-- Public entry point: compatibility between the signed-in user and `other`.
-- Returns no row unless both lists are visible to each other, the other user
-- shows compatibility, and (for teens) the pair mutually follows.
create or replace function public.taste_compat_with(other uuid)
returns setof public.taste_compat language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); res public.taste_compat; cached public.taste_compat;
begin
  if me is null or other is null or me = other then return; end if;
  if not (private.can_view_list(me, other) and private.can_view_list(other, me)) then return; end if;
  if not coalesce((select show_compat from profiles where id = other), false) then return; end if;
  if exists (select 1 from profiles where id in (me, other) and is_teen)
     and not (private.is_following(me, other) and private.is_following(other, me)) then return; end if;

  select * into cached from taste_compat where user_a = least(me, other) and user_b = greatest(me, other);
  if found and cached.computed_at > now() - interval '7 days' then
    return next cached; return;
  end if;

  res := private.compute_compat(me, other);
  insert into taste_compat values (res.*)
  on conflict (user_a, user_b) do update
    set score = excluded.score, confidence = excluded.confidence, shared_count = excluded.shared_count,
        top_shared = excluded.top_shared, biggest_disagreement = excluded.biggest_disagreement,
        computed_at = excluded.computed_at;
  return next res;
end; $$;
revoke all on function public.taste_compat_with(uuid) from public, anon;
grant execute on function public.taste_compat_with(uuid) to authenticated;

-- People suggestions: candidates who share titles with the viewer, scored by
-- compatibility. Excludes already-followed, blocked, non-discoverable, and
-- (for adult viewers) teens.
create or replace function public.suggest_people(viewer uuid, max_rows integer default 20)
returns table (user_id uuid, score smallint, confidence real, shared_count integer)
language plpgsql security definer set search_path = public as $$
declare viewer_teen boolean; c record; res public.taste_compat;
begin
  select is_teen into viewer_teen from profiles where id = viewer;
  for c in
    select y.user_id as uid, count(*) as overlap
      from list_entries x join list_entries y
        on y.media_type = x.media_type and y.mal_id = x.mal_id and y.user_id <> x.user_id
      join profiles p on p.id = y.user_id
     where x.user_id = viewer and x.status in ('completed', 'watching') and x.rating is not null
       and y.rating is not null
       and p.discoverable and p.account_state = 'active' and p.show_compat
       and (coalesce(viewer_teen, false) or not p.is_teen)
       and not exists (select 1 from follows f where f.follower_id = viewer and f.following_id = y.user_id)
       and not private.is_blocked_either(viewer, y.user_id)
       and private.can_view_list(viewer, y.user_id)
     group by y.user_id
    having count(*) >= 3
     order by count(*) desc
     limit 100
  loop
    res := private.compute_compat(viewer, c.uid);
    insert into taste_compat values (res.*)
    on conflict (user_a, user_b) do update
      set score = excluded.score, confidence = excluded.confidence, shared_count = excluded.shared_count,
          top_shared = excluded.top_shared, biggest_disagreement = excluded.biggest_disagreement,
          computed_at = excluded.computed_at;
    user_id := c.uid; score := res.score; confidence := res.confidence; shared_count := res.shared_count;
    return next;
  end loop;
end; $$;
revoke all on function public.suggest_people(uuid, integer) from public, anon, authenticated;

-- ─── Feed signals ───────────────────────────────────────────────────────────
create table if not exists public.feed_impressions (
  user_id    uuid not null references auth.users(id) on delete cascade,
  post_id    uuid not null references public.posts(id) on delete cascade,
  surface    text not null default 'for_you',
  position   smallint,
  dwell_ms   integer,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id, surface)
);
create index if not exists feed_impressions_post_idx on public.feed_impressions (post_id);
alter table public.feed_impressions enable row level security;   -- server-only

create table if not exists public.feed_feedback (
  user_id    uuid not null references auth.users(id) on delete cascade,
  post_id    uuid not null references public.posts(id) on delete cascade,
  signal     text not null check (signal in ('show_less', 'show_more', 'not_interested_media', 'not_interested_author', 'hide')),
  author_id  uuid,
  media_keys text[] not null default '{}',
  created_at timestamptz not null default now(),
  primary key (user_id, post_id, signal)
);
create index if not exists feed_feedback_user_idx on public.feed_feedback (user_id, created_at desc);
alter table public.feed_feedback enable row level security;
drop policy if exists "feed_feedback_own" on public.feed_feedback;
create policy "feed_feedback_own" on public.feed_feedback for select using (auth.uid() = user_id);

create table if not exists public.feed_snapshots (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  post_ids   uuid[] not null,
  reasons    jsonb not null default '{}'::jsonb,   -- post_id → [reason codes]
  created_at timestamptz not null default now()
);
create index if not exists feed_snapshots_user_idx on public.feed_snapshots (user_id, created_at desc);
alter table public.feed_snapshots enable row level security;   -- server-only

-- Candidate generation for For You. Service-role only; visibility, blocks,
-- mutes and adult-content rules are enforced here so ranking code can't leak.
create or replace function public.feed_candidates(viewer uuid, mix jsonb default '{}'::jsonb)
returns table (post_id uuid, source text)
language sql stable security definer set search_path = public as $$
  with
  prefs as (
    select coalesce(s.show_adult_media and not p.is_teen, false) as adult_ok
      from profiles p left join user_settings s on s.user_id = p.id where p.id = viewer
  ),
  q as (  -- quotas scaled by the user's mix sliders (0–100, default 50 → ×1)
    select greatest(0, round(300 * coalesce((mix->>'following')::numeric, 50) / 50))::int as f,
           greatest(0, round(100 * coalesce((mix->>'guilds')::numeric, 50) / 50))::int as g,
           greatest(0, round(120 * coalesce((mix->>'interests')::numeric, 50) / 50))::int as i,
           greatest(0, round(60  * coalesce((mix->>'trending')::numeric, 50) / 50))::int as t
  ),
  followed as (select following_id as uid from follows where follower_id = viewer and status = 'accepted'),
  interest_media as (
    select split_part(k, ':', 1) as media_type, split_part(k, ':', 2)::int as mal_id
      from user_interest_profiles ip, jsonb_each_text(ip.media_affinity) kv(k, v)
     where ip.user_id = viewer and v::numeric > 0
    union
    select media_type, mal_id from list_entries where user_id = viewer and status = 'watching'
  ),
  cand as (
    (select p.id, 'following' as source, 1 as prio from posts p
      where p.author_id in (select uid from followed) and p.parent_id is null
        and p.created_at > now() - interval '72 hours'
      order by p.created_at desc limit (select f from q))
    union all
    (select p.id, 'guild', 2 from posts p
      where p.guild_id in (select guild_id from guild_members where user_id = viewer)
        and p.parent_id is null and p.created_at > now() - interval '72 hours'
      order by p.created_at desc limit (select g from q))
    union all
    (select distinct on (p.created_at, p.id) p.id, 'interest', 3 from posts p
       join post_media_tags t on t.post_id = p.id
       join interest_media im on im.media_type = t.media_type and im.mal_id = t.mal_id
      where p.parent_id is null and p.created_at > now() - interval '48 hours' and p.author_id <> viewer
      order by p.created_at desc, p.id limit (select i from q))
    union all
    (select p.id, 'compat', 4 from posts p
       join taste_compat tc on (tc.user_a = viewer and tc.user_b = p.author_id) or (tc.user_b = viewer and tc.user_a = p.author_id)
      where tc.score >= 75 and tc.confidence >= 0.5 and p.parent_id is null
        and p.created_at > now() - interval '72 hours'
        and p.author_id not in (select uid from followed)
      order by p.created_at desc limit 40)
    union all
    (select p.id, 'trending', 5 from posts p
       join user_trust ut on ut.user_id = p.author_id and ut.level >= 1
      where p.parent_id is null and p.audience = 'public' and p.created_at > now() - interval '24 hours'
      order by (p.reaction_count + 2 * p.reply_count + 3 * p.bookmark_count) desc limit (select t from q))
    union all
    (select p.id, 'follow_reply', 6 from posts p
      where p.author_id in (select uid from followed) and p.parent_id is not null
        and p.created_at > now() - interval '24 hours'
      order by p.created_at desc limit 30)
  ),
  dedup as (select distinct on (id) id, source from cand order by id, prio)
  select d.id, d.source
    from dedup d join posts p on p.id = d.id
   where p.state in ('published', 'limited')
     and (p.state = 'published' or p.author_id in (select uid from followed))
     and private.can_view_post(viewer, p.author_id, p.audience, p.guild_id, p.state, p.id)
     and not exists (select 1 from mutes m where m.muter_id = viewer and m.muted_id = p.author_id
                       and m.scope = 'all' and (m.expires_at is null or m.expires_at > now()))
     and not exists (select 1 from muted_terms mt join post_media_tags t
                       on t.media_type = mt.media_type and t.mal_id = mt.mal_id
                      where mt.user_id = viewer and t.post_id = p.id
                        and (mt.expires_at is null or mt.expires_at > now()))
     and ((select adult_ok from prefs) or not exists (
            select 1 from post_media_tags t where t.post_id = p.id and t.is_adult))
$$;
revoke all on function public.feed_candidates(uuid, jsonb) from public, anon, authenticated;
