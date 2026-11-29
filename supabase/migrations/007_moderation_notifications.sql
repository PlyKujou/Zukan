-- Phase 1/2: trust levels, rate limits, reports → moderation cases → actions,
-- appeals, activity log, notifications. Run after 006.

-- ─── Trust ──────────────────────────────────────────────────────────────────
create table if not exists public.user_trust (
  user_id          uuid primary key references auth.users(id) on delete cascade,
  level            smallint not null default 0 check (level between 0 and 4),
  spam_score       real not null default 0,
  strikes          smallint not null default 0,
  restricted_until timestamptz,
  restrictions     text[] not null default '{}',   -- no_links, no_media, reply_only, read_only
  last_evaluated   timestamptz
);
alter table public.user_trust enable row level security;
drop policy if exists "user_trust_select_own" on public.user_trust;
create policy "user_trust_select_own" on public.user_trust for select using (auth.uid() = user_id);

-- Level rules (see social architecture memory):
--   1 basic   : account ≥ 24h, email confirmed, ≥ 5 list entries
--   2 member  : ≥ 14d, ≥ 20 entries, engagement from ≥ 3 distinct users, 0 strikes
--   3 trusted : ≥ 90d, ≥ 50 entries, engagement from ≥ 10 distinct users, 0 strikes
-- Level 4 is manual. Strikes older than 90 days are expired by refresh.
create or replace function public.refresh_user_trust(uid uuid)
returns smallint language plpgsql security definer set search_path = public as $$
declare
  u auth.users%rowtype;
  age_h numeric; entries integer; engagers integer; cur user_trust%rowtype; lvl smallint := 0;
  active_strikes integer;
begin
  select * into u from auth.users where id = uid;
  if not found then return 0; end if;
  insert into user_trust (user_id) values (uid) on conflict do nothing;
  select * into cur from user_trust where user_id = uid;

  age_h := extract(epoch from (now() - u.created_at)) / 3600;
  select count(*) into entries from list_entries where user_id = uid;
  select count(distinct r.user_id) into engagers
    from reactions r join posts p on p.id = r.post_id
   where p.author_id = uid and r.user_id <> uid;
  select count(*) into active_strikes from mod_actions
   where target_user_id = uid and action in ('warn', 'restrict', 'suspend_temp')
     and created_at > now() - interval '90 days';

  if age_h >= 24 and u.email_confirmed_at is not null and entries >= 5 then lvl := 1; end if;
  if lvl = 1 and age_h >= 24 * 14 and entries >= 20 and engagers >= 3 and active_strikes = 0 then lvl := 2; end if;
  if lvl = 2 and age_h >= 24 * 90 and entries >= 50 and engagers >= 10 then lvl := 3; end if;
  if cur.level = 4 then lvl := 4; end if;

  update user_trust
     set level = lvl, strikes = active_strikes, last_evaluated = now(),
         restrictions = case when restricted_until is not null and restricted_until < now() then '{}' else restrictions end,
         restricted_until = case when restricted_until is not null and restricted_until < now() then null else restricted_until end
   where user_id = uid;
  return lvl;
end; $$;
revoke all on function public.refresh_user_trust(uuid) from public, anon, authenticated;

create or replace function public.refresh_all_trust()
returns integer language plpgsql security definer set search_path = public as $$
declare r record; n integer := 0;
begin
  for r in select id from auth.users loop
    perform public.refresh_user_trust(r.id); n := n + 1;
  end loop;
  return n;
end; $$;
revoke all on function public.refresh_all_trust() from public, anon, authenticated;

-- ─── Rate limits (token bucket) ─────────────────────────────────────────────
create table if not exists public.rate_limits (
  user_id    uuid not null references auth.users(id) on delete cascade,
  bucket     text not null,
  tokens     real not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, bucket)
);
alter table public.rate_limits enable row level security;   -- no client policies

-- Returns true and consumes one token if allowed. capacity = burst size,
-- per_hour = refill rate.
create or replace function public.take_token(uid uuid, p_bucket text, capacity real, per_hour real)
returns boolean language plpgsql security definer set search_path = public as $$
declare t real; ok boolean;
begin
  insert into rate_limits (user_id, bucket, tokens, updated_at) values (uid, p_bucket, capacity, now())
  on conflict (user_id, bucket) do nothing;

  select least(capacity, tokens + extract(epoch from (now() - updated_at)) / 3600 * per_hour)
    into t from rate_limits where user_id = uid and bucket = p_bucket for update;

  ok := t >= 1;
  update rate_limits set tokens = case when ok then t - 1 else t end, updated_at = now()
   where user_id = uid and bucket = p_bucket;
  return ok;
end; $$;
revoke all on function public.take_token(uuid, text, real, real) from public, anon, authenticated;

-- ─── Reports & moderation ───────────────────────────────────────────────────
create table if not exists public.mod_cases (
  id              uuid primary key default gen_random_uuid(),
  target_type     text not null check (target_type in ('post', 'profile', 'collab_list', 'guild')),
  target_id       text not null,
  target_owner_id uuid references auth.users(id) on delete set null,
  priority        smallint not null check (priority between 0 and 3),
  status          text not null default 'open'
                  check (status in ('open', 'in_review', 'actioned', 'dismissed', 'escalated')),
  report_count    integer not null default 0,
  top_reason      text not null,
  auto_signals    jsonb not null default '{}'::jsonb,
  assignee_id     uuid references auth.users(id) on delete set null,
  sla_due_at      timestamptz not null,
  created_at      timestamptz not null default now(),
  resolved_at     timestamptz
);
create unique index if not exists mod_cases_open_target_idx on public.mod_cases (target_type, target_id)
  where status in ('open', 'in_review', 'escalated');
create index if not exists mod_cases_queue_idx on public.mod_cases (status, priority, sla_due_at);

create table if not exists public.reports (
  id              uuid primary key default gen_random_uuid(),
  reporter_id     uuid not null references auth.users(id) on delete cascade,
  target_type     text not null check (target_type in ('post', 'profile', 'collab_list', 'guild')),
  target_id       text not null,
  target_owner_id uuid references auth.users(id) on delete set null,
  reason          text not null check (reason in
                  ('spam', 'harassment', 'hate', 'sexual_content', 'minor_safety', 'self_harm', 'violence',
                   'untagged_spoiler', 'impersonation', 'illegal', 'other')),
  details         text check (details is null or char_length(details) <= 2000),
  snapshot        jsonb not null,          -- frozen copy: evidence survives deletion
  case_id         uuid references public.mod_cases(id) on delete set null,
  outcome         text,                    -- shown to reporter: actioned | no_violation
  created_at      timestamptz not null default now(),
  unique (reporter_id, target_type, target_id)
);
create index if not exists reports_case_idx on public.reports (case_id);

create table if not exists public.mod_actions (
  id             uuid primary key default gen_random_uuid(),
  case_id        uuid references public.mod_cases(id) on delete set null,
  moderator_id   uuid references auth.users(id) on delete set null,   -- null = automated
  action         text not null check (action in
                 ('dismiss', 'label_spoiler', 'mark_sensitive', 'limit_reach', 'remove_content', 'warn',
                  'restrict', 'suspend_temp', 'suspend_perm', 'escalate_legal', 'restore')),
  target_user_id uuid references auth.users(id) on delete set null,
  reason_code    text not null,
  note           text,
  duration       interval,
  created_at     timestamptz not null default now()
);
create index if not exists mod_actions_target_idx on public.mod_actions (target_user_id, created_at desc);

create table if not exists public.appeals (
  id         uuid primary key default gen_random_uuid(),
  action_id  uuid not null references public.mod_actions(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  body       text not null check (char_length(body) between 10 and 2000),
  status     text not null default 'open' check (status in ('open', 'upheld', 'overturned')),
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (action_id, user_id)
);

alter table public.mod_cases   enable row level security;
alter table public.reports     enable row level security;
alter table public.mod_actions enable row level security;
alter table public.appeals     enable row level security;

drop policy if exists "mod_cases_mods" on public.mod_cases;
create policy "mod_cases_mods" on public.mod_cases for select using (private.is_moderator(auth.uid()));
drop policy if exists "reports_select" on public.reports;
create policy "reports_select" on public.reports for select
  using (auth.uid() = reporter_id or private.is_moderator(auth.uid()));
drop policy if exists "mod_actions_select" on public.mod_actions;
create policy "mod_actions_select" on public.mod_actions for select
  using (auth.uid() = target_user_id or private.is_moderator(auth.uid()));
drop policy if exists "appeals_select" on public.appeals;
create policy "appeals_select" on public.appeals for select
  using (auth.uid() = user_id or private.is_moderator(auth.uid()));

-- File a report atomically: insert report, open/merge the case, set priority &
-- SLA, and auto-hide P0 post content when the signal is credible.
create or replace function public.file_report(
  p_reporter uuid, p_target_type text, p_target_id text, p_owner uuid,
  p_reason text, p_details text, p_snapshot jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  prio smallint; cid uuid; reporter_level smallint; cnt integer;
begin
  prio := case
    when p_reason in ('minor_safety', 'self_harm', 'illegal') then 0
    when p_reason in ('harassment', 'hate', 'sexual_content') then 1
    when p_reason in ('spam', 'impersonation', 'violence') then 2
    else 3 end;

  select id into cid from mod_cases
   where target_type = p_target_type and target_id = p_target_id
     and status in ('open', 'in_review', 'escalated')
   for update;

  if cid is null then
    insert into mod_cases (target_type, target_id, target_owner_id, priority, top_reason, sla_due_at)
    values (p_target_type, p_target_id, p_owner, prio, p_reason,
            now() + case prio when 0 then interval '1 hour' when 1 then interval '24 hours'
                              when 2 then interval '72 hours' else interval '7 days' end)
    returning id into cid;
  elsif prio < (select priority from mod_cases where id = cid) then
    update mod_cases set priority = prio, top_reason = p_reason,
           sla_due_at = least(sla_due_at, now() + case prio when 0 then interval '1 hour'
                              when 1 then interval '24 hours' else interval '72 hours' end)
     where id = cid;
  end if;

  insert into reports (reporter_id, target_type, target_id, target_owner_id, reason, details, snapshot, case_id)
  values (p_reporter, p_target_type, p_target_id, p_owner, p_reason, p_details, p_snapshot, cid)
  on conflict (reporter_id, target_type, target_id) do nothing;

  update mod_cases set report_count = (select count(*) from reports where case_id = cid) where id = cid
  returning report_count into cnt;

  -- P0 auto-hide: credible reporter or ≥ 2 reports.
  if prio = 0 and p_target_type = 'post' then
    select coalesce(level, 0) into reporter_level from user_trust where user_id = p_reporter;
    if coalesce(reporter_level, 0) >= 2 or cnt >= 2 then
      update posts set state = 'pending_review' where id = p_target_id::uuid and state = 'published';
      insert into mod_actions (case_id, action, target_user_id, reason_code, note)
      values (cid, 'limit_reach', p_owner, p_reason, 'auto-hidden pending review');
    end if;
  end if;

  -- Untagged spoilers: 3 reports from member+ users → whole-work spoiler label
  -- on the post's first tagged media.
  if p_reason = 'untagged_spoiler' and p_target_type = 'post' then
    if (select count(*) from reports r left join user_trust t on t.user_id = r.reporter_id
         where r.case_id = cid and r.reason = 'untagged_spoiler' and coalesce(t.level, 0) >= 2) >= 3 then
      update posts p set spoiler_media_type = m.media_type, spoiler_mal_id = m.mal_id, spoiler_unit = null
        from (select media_type, mal_id from post_media_tags where post_id = p_target_id::uuid limit 1) m
       where p.id = p_target_id::uuid and p.spoiler_mal_id is null;
    end if;
  end if;

  return cid;
end; $$;
revoke all on function public.file_report(uuid, text, text, uuid, text, text, jsonb) from public, anon, authenticated;

-- ─── Activity log (append-only; source for feeds, notifications, stats) ────
create table if not exists public.activities (
  id          bigserial primary key,
  actor_id    uuid not null references auth.users(id) on delete cascade,
  verb        text not null,
  object_type text not null,
  object_id   text not null,
  media_type  text,
  mal_id      integer,
  meta        jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists activities_actor_idx on public.activities (actor_id, created_at desc);
alter table public.activities enable row level security;   -- server-only

-- ─── Notifications ──────────────────────────────────────────────────────────
create table if not exists public.notifications (
  id           uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references auth.users(id) on delete cascade,
  type         text not null check (type in
               ('reply', 'mention', 'reaction', 'follow', 'follow_request', 'follow_accepted', 'repost',
                'poll_closed', 'direct_rec', 'direct_rec_added', 'collab_invite', 'collab_item',
                'mod_action', 'report_outcome')),
  group_key    text not null,
  actor_ids    uuid[] not null default '{}',
  actor_count  integer not null default 1,
  subject_type text,
  subject_id   text,
  preview      text,
  read_at      timestamptz,
  seen_at      timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index if not exists notifications_group_idx on public.notifications (recipient_id, group_key) where read_at is null;
create index if not exists notifications_recipient_idx on public.notifications (recipient_id, updated_at desc);
alter table public.notifications enable row level security;
drop policy if exists "notifications_select_own" on public.notifications;
create policy "notifications_select_own" on public.notifications for select using (auth.uid() = recipient_id);

-- Upsert a (grouped) notification. Silently skips self-notifications, blocked
-- pairs, active mutes, and types the recipient switched off in-app.
create or replace function public.notify(
  p_recipient uuid, p_type text, p_group_key text, p_actor uuid,
  p_subject_type text, p_subject_id text, p_preview text
) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_recipient is null or (p_actor is not null and p_actor = p_recipient) then return; end if;
  if p_actor is not null and private.is_blocked_either(p_recipient, p_actor) then return; end if;
  if p_actor is not null and exists (
       select 1 from mutes where muter_id = p_recipient and muted_id = p_actor
          and (expires_at is null or expires_at > now())) then return; end if;
  if exists (select 1 from user_settings where user_id = p_recipient
               and (notification_prefs -> p_type ->> 'in_app') = 'false') then return; end if;

  insert into notifications (recipient_id, type, group_key, actor_ids, actor_count, subject_type, subject_id, preview)
  values (p_recipient, p_type, p_group_key,
          case when p_actor is null then '{}' else array[p_actor] end, 1,
          p_subject_type, p_subject_id, p_preview)
  on conflict (recipient_id, group_key) where read_at is null do update
    set actor_ids = case when p_actor is null then notifications.actor_ids
                         else (array[p_actor] || array_remove(notifications.actor_ids, p_actor))[1:3] end,
        actor_count = notifications.actor_count
                      + case when p_actor is null or p_actor = any(notifications.actor_ids) then 0 else 1 end,
        preview = coalesce(excluded.preview, notifications.preview),
        seen_at = null,
        updated_at = now();
end; $$;
revoke all on function public.notify(uuid, text, text, uuid, text, text, text) from public, anon, authenticated;

-- Realtime unseen-badge updates (ignored if the publication doesn't exist).
do $$ begin
  alter publication supabase_realtime add table public.notifications;
exception when others then null;
end $$;
