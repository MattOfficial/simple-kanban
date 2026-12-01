-- ============================================================================
-- Enforce unique board names (case-insensitive) per group for active boards
-- ============================================================================

-- 1. Safely deduplicate any existing duplicate board names before adding index
do $$
declare
  rec record;
  counter int;
begin
  for rec in
    select id, group_id, name,
           row_number() over (
             partition by group_id, lower(trim(name))
             order by created_at asc, id asc
           ) as rn
    from public.boards
    where is_archived = false
  loop
    if rec.rn > 1 then
      counter := rec.rn;
      update public.boards
      set name = trim(rec.name) || ' (' || counter || ')'
      where id = rec.id;
    end if;
  end loop;
end $$;

-- 2. Unique index preventing duplicate active board names within the same group
create unique index if not exists idx_boards_group_unique_name
  on public.boards (group_id, lower(trim(name)))
  where is_archived = false;
