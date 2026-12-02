-- Fix: PostgREST can only embed `profiles(...)` when there is a foreign key
-- from the table to public.profiles. These columns only referenced auth.users,
-- so queries like reviews?select=*,profiles(username) failed with PGRST200 —
-- breaking reviews on media pages, Recent reviews on home, DM inbox/threads,
-- the who-reacted list, collab list members, the muted list, and two
-- under-18 safety checks that read members' is_teen.
--
-- Adds a second FK to profiles(id) (same values as auth.users ids — every user
-- has a profile via the signup trigger). NOT VALID skips checking old rows so
-- this can't fail on stray data; new rows are checked. Idempotent.

do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('reviews',             'user_id',  'reviews_user_id_profiles_fkey'),
      ('conversation_members','user_id',  'conversation_members_user_id_profiles_fkey'),
      ('reactions',           'user_id',  'reactions_user_id_profiles_fkey'),
      ('collab_list_members', 'user_id',  'collab_list_members_user_id_profiles_fkey'),
      ('mutes',               'muted_id', 'mutes_muted_id_profiles_fkey')
    ) as v(tbl, col, con)
  loop
    if not exists (select 1 from pg_constraint where conname = t.con) then
      execute format(
        'alter table public.%I add constraint %I foreign key (%I) references public.profiles(id) on delete cascade not valid',
        t.tbl, t.con, t.col);
    end if;
  end loop;
end $$;

-- Make PostgREST pick up the new relationships immediately.
notify pgrst, 'reload schema';
