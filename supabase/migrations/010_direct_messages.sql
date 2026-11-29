-- Phase 5: direct messages with under-18 safeguards. Run after 009.
--
-- Rules (enforced in /api/social/conversations/* — clients have no write
-- policies on these tables):
--   * recipient's dm_policy decides who can message them:
--       none      → nobody
--       mutuals   → only mutual follows
--       following → people the recipient follows
--       everyone  → anyone; strangers land in "Requests" and get ONE message
--                   until the recipient accepts
--   * under-18 floor: an adult and a teen can only message each other if they
--     mutually follow — checked on every send, not just the first
--   * links are blocked in any conversation involving a teen
--   * adult↔teen messages that try to move off-platform or ask for personal
--     info are held for review (P0 case) instead of delivered
--   * blocks hide messages both ways and stop sending

create table if not exists public.conversations (
  id              uuid primary key default gen_random_uuid(),
  kind            text not null default 'direct' check (kind in ('direct')),
  direct_key      text unique,            -- "<smaller uuid>:<larger uuid>" for 1:1 dedupe
  created_by      uuid references auth.users(id) on delete set null,
  created_at      timestamptz not null default now(),
  last_message_at timestamptz not null default now()
);

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  state           text not null default 'active' check (state in ('active', 'request', 'declined', 'left')),
  last_read_at    timestamptz,
  muted           boolean not null default false,
  joined_at       timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
create index if not exists conversation_members_user_idx on public.conversation_members (user_id, state);

create table if not exists public.messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id       uuid not null references auth.users(id) on delete cascade,
  body            text not null check (char_length(body) <= 2000),
  state           text not null default 'sent' check (state in ('sent', 'pending_review', 'removed', 'deleted')),
  flags           jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now()
);
create index if not exists messages_conversation_idx on public.messages (conversation_id, created_at desc);
create index if not exists messages_sender_idx on public.messages (sender_id, created_at desc);

create or replace function private.conversation_role(viewer uuid, cid uuid)
returns text language sql stable security definer set search_path = public as $$
  select state from conversation_members where conversation_id = cid and user_id = viewer
$$;

alter table public.conversations        enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages             enable row level security;

drop policy if exists "conversations_select" on public.conversations;
create policy "conversations_select" on public.conversations for select
  using (private.conversation_role(auth.uid(), id) in ('active', 'request'));

drop policy if exists "conversation_members_select" on public.conversation_members;
create policy "conversation_members_select" on public.conversation_members for select
  using (private.conversation_role(auth.uid(), conversation_id) in ('active', 'request'));

-- Members see delivered messages (and their own held/sent ones), never from
-- someone they've blocked or who blocked them.
drop policy if exists "messages_select" on public.messages;
create policy "messages_select" on public.messages for select using (
  private.conversation_role(auth.uid(), conversation_id) in ('active', 'request')
  and (state = 'sent' or (sender_id = auth.uid() and state in ('sent', 'pending_review')))
  and not private.is_blocked_either(auth.uid(), sender_id)
);

-- Unread conversation count for the signed-in user (sidebar badge).
create or replace function public.my_unread_conversations()
returns integer language sql stable security definer set search_path = public as $$
  select count(*)::integer
    from conversation_members cm
    join conversations c on c.id = cm.conversation_id
   where cm.user_id = auth.uid()
     and cm.state in ('active', 'request')
     and not cm.muted
     and exists (
       select 1 from messages m
        where m.conversation_id = c.id and m.state = 'sent' and m.sender_id <> auth.uid()
          and m.created_at > coalesce(cm.last_read_at, 'epoch'::timestamptz)
          and not private.is_blocked_either(auth.uid(), m.sender_id)
     )
$$;
revoke all on function public.my_unread_conversations() from public, anon;
grant execute on function public.my_unread_conversations() to authenticated;

-- Allow message targets in reports / moderation cases, and message notifications.
alter table public.reports drop constraint if exists reports_target_type_check;
alter table public.reports add constraint reports_target_type_check
  check (target_type in ('post', 'profile', 'collab_list', 'guild', 'message'));
alter table public.mod_cases drop constraint if exists mod_cases_target_type_check;
alter table public.mod_cases add constraint mod_cases_target_type_check
  check (target_type in ('post', 'profile', 'collab_list', 'guild', 'message'));
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in
  ('reply', 'mention', 'reaction', 'follow', 'follow_request', 'follow_accepted', 'repost',
   'poll_closed', 'direct_rec', 'direct_rec_added', 'collab_invite', 'collab_item',
   'mod_action', 'report_outcome', 'message', 'message_request'));

-- Live delivery (ignored if the publication doesn't exist).
do $$ begin
  alter publication supabase_realtime add table public.messages;
exception when others then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.conversation_members;
exception when others then null;
end $$;
