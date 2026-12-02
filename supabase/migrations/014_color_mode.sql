-- Light / dark / system preference per account, so it follows the user across
-- devices (like palette in 012). Values must match MODES in src/lib/palette.ts.
-- Idempotent.

alter table public.user_settings
  add column if not exists color_mode text not null default 'dark';

alter table public.user_settings drop constraint if exists user_settings_color_mode_check;
alter table public.user_settings add constraint user_settings_color_mode_check
  check (color_mode in ('dark', 'light', 'system'));

notify pgrst, 'reload schema';
