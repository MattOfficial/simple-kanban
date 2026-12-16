-- ============================================================================
-- Backfill agent_tokens.last_used_at from recorded agent actions
-- ============================================================================
-- Earlier builds discarded a lazy PostgREST update builder without awaiting it,
-- leaving agent_tokens.last_used_at NULL even for active tokens.
-- This idempotent backfill restores last_used_at from existing agent-authored
-- activity logs, cards, and comments where available.

update public.agent_tokens ag
set last_used_at = activity.latest_at
from (
  select agent_id, max(ts) as latest_at
  from (
    select actor_agent_id as agent_id, created_at as ts
    from public.activity_logs
    where actor_agent_id is not null
    union all
    select created_by_agent_id as agent_id, created_at as ts
    from public.cards
    where created_by_agent_id is not null
    union all
    select author_agent_id as agent_id, created_at as ts
    from public.card_comments
    where author_agent_id is not null
  ) events
  group by agent_id
) activity
where ag.id = activity.agent_id
  and ag.last_used_at is null;
