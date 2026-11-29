-- Phase 0 infrastructure audit — READ-ONLY. Run in the Supabase SQL editor and
-- paste the results back. Nothing here changes data or schema.

-- 1. Every RLS policy in public + storage
select schemaname, tablename, policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname in ('public', 'storage')
order by schemaname, tablename, policyname;

-- 2. Tables with RLS disabled (should be none in public)
select relname as table_without_rls
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;

-- 3. Functions in public: security definer?  who can execute?
select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       p.prosecdef as security_definer,
       has_function_privilege('anon', p.oid, 'execute') as anon_exec,
       has_function_privilege('authenticated', p.oid, 'execute') as auth_exec
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
order by p.proname;

-- 4. Full column/constraint list for the tables not tracked in git
select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name in ('guilds', 'guild_members', 'guild_posts', 'anime_comments')
order by table_name, ordinal_position;

select conrelid::regclass as tbl, conname, pg_get_constraintdef(oid) as def
from pg_constraint
where connamespace = 'public'::regnamespace
  and conrelid::regclass::text in ('guilds', 'guild_members', 'guild_posts', 'anime_comments');

-- 5. Triggers
select event_object_table, trigger_name, action_timing, event_manipulation, action_statement
from information_schema.triggers
where trigger_schema = 'public'
order by event_object_table;

-- 6. Volumes (sizing for indexes / feed strategy)
select relname, n_live_tup from pg_stat_user_tables where schemaname = 'public' order by n_live_tup desc;

-- 7. Extensions available for later phases
select name, installed_version from pg_available_extensions
where name in ('pg_trgm', 'pg_cron', 'pg_net', 'vector', 'ltree') order by name;
