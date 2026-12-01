-- ============================================================================
-- Enforce unique column, swimlane (per board) and label (per group) names
-- ============================================================================

-- 1. Safely deduplicate any existing duplicate columns on the same board
do $$
declare
  rec record;
begin
  for rec in
    select id, board_id, name,
           row_number() over (
             partition by board_id, lower(trim(name))
             order by position asc, created_at asc, id asc
           ) as rn
    from public.columns
  loop
    if rec.rn > 1 then
      update public.columns
      set name = trim(rec.name) || ' (' || rec.rn || ')'
      where id = rec.id;
    end if;
  end loop;
end $$;

create unique index if not exists idx_columns_board_unique_name
  on public.columns (board_id, lower(trim(name)));

-- 2. Safely deduplicate any existing duplicate swimlanes on the same board
do $$
declare
  rec record;
begin
  for rec in
    select id, board_id, name,
           row_number() over (
             partition by board_id, lower(trim(name))
             order by position asc, created_at asc, id asc
           ) as rn
    from public.swimlanes
  loop
    if rec.rn > 1 then
      update public.swimlanes
      set name = trim(rec.name) || ' (' || rec.rn || ')'
      where id = rec.id;
    end if;
  end loop;
end $$;

create unique index if not exists idx_swimlanes_board_unique_name
  on public.swimlanes (board_id, lower(trim(name)));

-- 3. Safely deduplicate any existing duplicate labels in the same group
do $$
declare
  rec record;
begin
  for rec in
    select id, group_id, name,
           row_number() over (
             partition by group_id, lower(trim(name))
             order by created_at asc, id asc
           ) as rn
    from public.labels
  loop
    if rec.rn > 1 then
      update public.labels
      set name = trim(rec.name) || ' (' || rec.rn || ')'
      where id = rec.id;
    end if;
  end loop;
end $$;

create unique index if not exists idx_labels_group_unique_name
  on public.labels (group_id, lower(trim(name)));
