-- ============================================================================
-- Finished Ticket Completion Timestamps, Auto-Archive & Archive Indexes
-- ============================================================================

-- 1. Track when a ticket was finished (completed_at) and archived (archived_at)
alter table public.cards
  add column if not exists completed_at timestamptz,
  add column if not exists archived_at timestamptz;

-- 2. Partial indexes for fast 7-day auto-archive sweeps and Archive page queries
create index if not exists idx_cards_auto_archive
  on public.cards(board_id, completed_at)
  where is_archived = false and completed_at is not null;

create index if not exists idx_cards_archived_list
  on public.cards(board_id, archived_at desc, updated_at desc)
  where is_archived = true;

-- 3. Auto-detect existing Published / Done / Completed columns if not already flagged
update public.columns
set is_done_column = true
where is_done_column = false
  and lower(trim(name)) in ('published', 'done', 'completed', 'finished', 'posted');

-- 4. Backfill completed_at for active cards currently sitting in Done columns
update public.cards c
set completed_at = coalesce(c.completed_at, c.updated_at, c.created_at, now())
from public.columns col
where col.id = c.column_id
  and col.is_done_column = true
  and c.is_archived = false
  and c.completed_at is null;

-- 5. Backfill archived_at for previously archived cards
update public.cards
set archived_at = coalesce(archived_at, updated_at, created_at, now())
where is_archived = true
  and archived_at is null;
