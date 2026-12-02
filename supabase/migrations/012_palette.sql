-- Color scheme (accent palette) per account, so it follows the user across
-- devices. The values must match src/lib/palette.ts and the [data-palette]
-- blocks in src/app/globals.css. Users update their own row via the existing
-- user_settings_update_own policy. Idempotent.

alter table public.user_settings
  add column if not exists palette text not null default 'vermilion';

alter table public.user_settings drop constraint if exists user_settings_palette_check;
alter table public.user_settings add constraint user_settings_palette_check
  check (palette in ('vermilion', 'sakura', 'matcha', 'indigo', 'tsuki', 'ocean'));

notify pgrst, 'reload schema';
