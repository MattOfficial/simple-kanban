-- ============================================================================
-- Card Categories & Enhanced Card Templates
-- ============================================================================

-- 1. Group-scoped Categories (multiple categories can be attached per card)
create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  name text not null,
  color text not null default '#6366f1',
  created_at timestamptz not null default now()
);

create unique index if not exists idx_categories_group_unique_name
  on public.categories (group_id, lower(trim(name)));

create table if not exists public.card_categories (
  card_id uuid not null references public.cards(id) on delete cascade,
  category_id uuid not null references public.categories(id) on delete cascade,
  primary key (card_id, category_id)
);

alter table public.categories enable row level security;
alter table public.card_categories enable row level security;

create policy "categories_member_all" on public.categories
  for all using (public.is_group_member(group_id))
  with check (public.is_group_member(group_id));

create policy "card_categories_member_all" on public.card_categories
  for all using (public.is_group_member(public.card_group_id(card_id)))
  with check (public.is_group_member(public.card_group_id(card_id)));

-- 2. Enhance Card Templates with default description, default categories, and unique name
alter table public.card_templates
  add column if not exists default_description text not null default '',
  add column if not exists default_category_ids uuid[] not null default '{}';

do $$
declare
  rec record;
begin
  for rec in
    select id, board_id, name,
           row_number() over (
             partition by board_id, lower(trim(name))
             order by created_at asc, id asc
           ) as rn
    from public.card_templates
  loop
    if rec.rn > 1 then
      update public.card_templates
      set name = trim(rec.name) || ' (' || rec.rn || ')'
      where id = rec.id;
    end if;
  end loop;
end $$;

create unique index if not exists idx_card_templates_board_unique_name
  on public.card_templates (board_id, lower(trim(name)));

-- 3. Add to Supabase Realtime publication
do $$
declare
  tbl text;
  tables text[] := array['categories', 'card_categories', 'card_templates'];
begin
  foreach tbl in array tables loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end $$;
