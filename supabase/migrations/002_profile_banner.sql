-- Profile banners. Images live in the existing `avatars` storage bucket at
-- <user_id>/banner.<ext>, so the existing per-user-folder storage policies cover them.
-- Run in the Supabase SQL editor.

alter table public.profiles add column if not exists banner_url text;
