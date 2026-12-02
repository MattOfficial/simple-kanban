-- ============================================================================
-- Add Telegram Username (@handle) to Profiles & Update Auth Signup Trigger
-- ============================================================================

alter table public.profiles
  add column if not exists telegram_username text;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  fallback_name text;
  tg_handle text;
begin
  fallback_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
    split_part(coalesce(new.email, 'User'), '@', 1)
  );
  tg_handle := nullif(
    regexp_replace(coalesce(trim(new.raw_user_meta_data ->> 'telegram_username'), ''), '^@+', ''),
    ''
  );

  insert into public.profiles (id, email, display_name, telegram_username)
  values (new.id, coalesce(new.email, ''), fallback_name, tg_handle)
  on conflict (id) do update
    set email = excluded.email,
        telegram_username = coalesce(excluded.telegram_username, public.profiles.telegram_username);

  return new;
end;
$$;
