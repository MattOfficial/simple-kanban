-- ============================================================================
-- Simple Kanban — Initial Supabase PostgreSQL Schema, RLS, Storage & Realtime
-- ============================================================================

create extension if not exists pgcrypto;
create extension if not exists pg_trgm;

-- ----------------------------------------------------------------------------
-- 1. Profiles (1:1 with auth.users, auto-created via trigger)
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text unique not null,
  display_name text not null,
  avatar_url text,
  telegram_chat_id text,
  telegram_link_code text unique,
  notification_prefs jsonb not null default '{"in_app":true,"telegram":true,"email_on_assign":true,"email_on_mention":true,"daily_digest":false}'::jsonb,
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  fallback_name text;
begin
  fallback_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
    split_part(coalesce(new.email, 'User'), '@', 1)
  );

  insert into public.profiles (id, email, display_name)
  values (new.id, coalesce(new.email, ''), fallback_name)
  on conflict (id) do update
    set email = excluded.email;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 2. Groups & Memberships
-- ----------------------------------------------------------------------------
create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text unique not null,
  telegram_group_chat_id text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.group_members (
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

-- Helper functions for RLS (must come after group_members)
create or replace function public.is_group_member(target_group_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from public.group_members
    where group_id = target_group_id
      and user_id = auth.uid()
  );
$$;

create or replace function public.is_group_admin(target_group_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from public.group_members
    where group_id = target_group_id
      and user_id = auth.uid()
      and role in ('owner', 'admin')
  );
$$;

-- ----------------------------------------------------------------------------
-- 3. AI Agent Identities & Scoped Tokens
-- ----------------------------------------------------------------------------
create table if not exists public.agent_tokens (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  name text not null,
  token_prefix text not null,
  token_hash text not null unique,
  role text not null default 'admin' check (role in ('read', 'write', 'admin')),
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Safe view without token_hash for UI listings
create or replace view public.group_agents as
  select id, group_id, name, token_prefix, role, last_used_at, revoked_at, created_by, created_at
  from public.agent_tokens;

-- ----------------------------------------------------------------------------
-- 4. Boards, Columns, Swimlanes, Labels & Card Templates
-- ----------------------------------------------------------------------------
create table if not exists public.boards (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  name text not null,
  description text not null default '',
  calendar_ics_token text unique not null default encode(gen_random_bytes(24), 'hex'),
  is_archived boolean not null default false,
  position double precision not null default 1000,
  created_at timestamptz not null default now()
);

create table if not exists public.columns (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.boards(id) on delete cascade,
  name text not null,
  color text not null default 'slate',
  position double precision not null default 1000,
  wip_limit integer,
  is_done_column boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.swimlanes (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.boards(id) on delete cascade,
  name text not null,
  color text not null default 'indigo',
  position double precision not null default 1000,
  is_collapsed boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.labels (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  name text not null,
  color text not null default '#6366f1',
  created_at timestamptz not null default now()
);

create table if not exists public.card_templates (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.boards(id) on delete cascade,
  name text not null,
  default_label_ids uuid[] not null default '{}',
  default_copy_fields jsonb not null default '[]'::jsonb,
  default_checklists jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 5. Cards & Sub-Resources
-- ----------------------------------------------------------------------------
create table if not exists public.cards (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.boards(id) on delete cascade,
  column_id uuid not null references public.columns(id) on delete cascade,
  swimlane_id uuid references public.swimlanes(id) on delete set null,
  position double precision not null default 1000,
  title text not null,
  description text not null default '',
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  scheduled_at timestamptz,
  has_specific_time boolean not null default false,
  is_archived boolean not null default false,
  created_by_user_id uuid references public.profiles(id) on delete set null,
  created_by_agent_id uuid references public.agent_tokens(id) on delete set null,
  assigned_agent_id uuid references public.agent_tokens(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.card_assignees (
  card_id uuid not null references public.cards(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  assigned_at timestamptz not null default now(),
  primary key (card_id, user_id)
);

create table if not exists public.card_labels (
  card_id uuid not null references public.cards(id) on delete cascade,
  label_id uuid not null references public.labels(id) on delete cascade,
  primary key (card_id, label_id)
);

create table if not exists public.card_copy_fields (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null references public.cards(id) on delete cascade,
  field_key text not null,
  label text not null,
  content text not null default '',
  field_type text not null default 'multiline' check (field_type in ('short_text', 'multiline', 'hashtags', 'tags_csv')),
  char_limit integer,
  position double precision not null default 1000,
  updated_at timestamptz not null default now(),
  unique (card_id, field_key)
);

create table if not exists public.checklists (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null references public.cards(id) on delete cascade,
  title text not null,
  position double precision not null default 1000,
  created_at timestamptz not null default now()
);

create table if not exists public.checklist_items (
  id uuid primary key default gen_random_uuid(),
  checklist_id uuid not null references public.checklists(id) on delete cascade,
  text text not null,
  is_completed boolean not null default false,
  position double precision not null default 1000,
  completed_by uuid references public.profiles(id) on delete set null,
  completed_at timestamptz
);

create table if not exists public.card_links (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null references public.cards(id) on delete cascade,
  label text not null,
  url text not null,
  provider text not null default 'link',
  position double precision not null default 1000,
  created_at timestamptz not null default now()
);

create table if not exists public.card_attachments (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null references public.cards(id) on delete cascade,
  storage_path text not null,
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null,
  uploaded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.cards
  add column if not exists cover_attachment_id uuid references public.card_attachments(id) on delete set null;

create table if not exists public.card_comments (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null references public.cards(id) on delete cascade,
  author_user_id uuid references public.profiles(id) on delete set null,
  author_agent_id uuid references public.agent_tokens(id) on delete set null,
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  group_id uuid not null references public.groups(id) on delete cascade,
  card_id uuid references public.cards(id) on delete cascade,
  type text not null,
  title text not null,
  body text not null,
  is_read boolean not null default false,
  emailed_at timestamptz,
  telegram_sent_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  board_id uuid references public.boards(id) on delete cascade,
  card_id uuid references public.cards(id) on delete cascade,
  actor_user_id uuid references public.profiles(id) on delete set null,
  actor_agent_id uuid references public.agent_tokens(id) on delete set null,
  action text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- updated_at trigger
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_cards_updated_at on public.cards;
create trigger trg_cards_updated_at
  before update on public.cards
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_copy_fields_updated_at on public.card_copy_fields;
create trigger trg_copy_fields_updated_at
  before update on public.card_copy_fields
  for each row execute function public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- 6. Performance & Search Indexes
-- ----------------------------------------------------------------------------
create index if not exists idx_group_members_user on public.group_members(user_id, group_id);
create index if not exists idx_boards_group on public.boards(group_id, position);
create index if not exists idx_columns_board on public.columns(board_id, position);
create index if not exists idx_swimlanes_board on public.swimlanes(board_id, position);
create index if not exists idx_cards_board_col_pos on public.cards(board_id, column_id, position) where is_archived = false;
create index if not exists idx_cards_swimlane on public.cards(board_id, swimlane_id, position) where is_archived = false;
create index if not exists idx_cards_scheduled_at on public.cards(board_id, scheduled_at) where scheduled_at is not null and is_archived = false;
create index if not exists idx_card_assignees_user on public.card_assignees(user_id, card_id);
create index if not exists idx_copy_fields_card on public.card_copy_fields(card_id, position);
create index if not exists idx_notifications_user_unread on public.notifications(user_id, is_read, created_at desc);
create index if not exists idx_activity_logs_card on public.activity_logs(card_id, created_at desc);

create index if not exists idx_cards_title_trgm on public.cards using gin (title gin_trgm_ops);
create index if not exists idx_cards_desc_trgm on public.cards using gin (description gin_trgm_ops);
create index if not exists idx_copy_fields_content_trgm on public.card_copy_fields using gin (content gin_trgm_ops);

-- ----------------------------------------------------------------------------
-- 7. Row Level Security (RLS)
-- ----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.agent_tokens enable row level security;
alter table public.boards enable row level security;
alter table public.columns enable row level security;
alter table public.swimlanes enable row level security;
alter table public.labels enable row level security;
alter table public.card_templates enable row level security;
alter table public.cards enable row level security;
alter table public.card_assignees enable row level security;
alter table public.card_labels enable row level security;
alter table public.card_copy_fields enable row level security;
alter table public.checklists enable row level security;
alter table public.checklist_items enable row level security;
alter table public.card_links enable row level security;
alter table public.card_attachments enable row level security;
alter table public.card_comments enable row level security;
alter table public.notifications enable row level security;
alter table public.activity_logs enable row level security;

-- Helper to resolve group_id from board_id or card_id
create or replace function public.board_group_id(target_board_id uuid)
returns uuid
language sql
security definer
stable
set search_path = public
as $$
  select group_id from public.boards where id = target_board_id;
$$;

create or replace function public.card_group_id(target_card_id uuid)
returns uuid
language sql
security definer
stable
set search_path = public
as $$
  select b.group_id
  from public.cards c
  join public.boards b on b.id = c.board_id
  where c.id = target_card_id;
$$;

-- Profiles: read self or teammates sharing a group; update self only
create policy "profiles_select_shared" on public.profiles
  for select using (
    id = auth.uid()
    or exists (
      select 1 from public.group_members gm1
      join public.group_members gm2 on gm1.group_id = gm2.group_id
      where gm1.user_id = auth.uid() and gm2.user_id = profiles.id
    )
  );

create policy "profiles_update_self" on public.profiles
  for update using (id = auth.uid());

-- Groups
create policy "groups_select_member" on public.groups
  for select using (public.is_group_member(id));
create policy "groups_insert_auth" on public.groups
  for insert with check (auth.uid() is not null);
create policy "groups_update_admin" on public.groups
  for update using (public.is_group_admin(id));
create policy "groups_delete_admin" on public.groups
  for delete using (public.is_group_admin(id));

-- Group members
create policy "group_members_select" on public.group_members
  for select using (public.is_group_member(group_id));
create policy "group_members_insert_owner_or_admin" on public.group_members
  for insert with check (
    public.is_group_admin(group_id)
    or (
      user_id = auth.uid()
      and exists (select 1 from public.groups g where g.id = group_id and g.created_by = auth.uid())
    )
  );
create policy "group_members_update_admin" on public.group_members
  for update using (public.is_group_admin(group_id));
create policy "group_members_delete_admin" on public.group_members
  for delete using (public.is_group_admin(group_id) or user_id = auth.uid());

-- Agent tokens (no direct SELECT of token_hash from client; managed via server actions, admins only if needed)
create policy "agent_tokens_admin_all" on public.agent_tokens
  for all using (public.is_group_admin(group_id))
  with check (public.is_group_admin(group_id));

-- Boards & Labels
create policy "boards_member_all" on public.boards
  for all using (public.is_group_member(group_id))
  with check (public.is_group_member(group_id));

create policy "labels_member_all" on public.labels
  for all using (public.is_group_member(group_id))
  with check (public.is_group_member(group_id));

-- Columns, Swimlanes, Card Templates
create policy "columns_member_all" on public.columns
  for all using (public.is_group_member(public.board_group_id(board_id)))
  with check (public.is_group_member(public.board_group_id(board_id)));

create policy "swimlanes_member_all" on public.swimlanes
  for all using (public.is_group_member(public.board_group_id(board_id)))
  with check (public.is_group_member(public.board_group_id(board_id)));

create policy "card_templates_member_all" on public.card_templates
  for all using (public.is_group_member(public.board_group_id(board_id)))
  with check (public.is_group_member(public.board_group_id(board_id)));

-- Cards
create policy "cards_member_all" on public.cards
  for all using (public.is_group_member(public.board_group_id(board_id)))
  with check (public.is_group_member(public.board_group_id(board_id)));

-- Card child tables
create policy "card_assignees_member_all" on public.card_assignees
  for all using (public.is_group_member(public.card_group_id(card_id)))
  with check (public.is_group_member(public.card_group_id(card_id)));

create policy "card_labels_member_all" on public.card_labels
  for all using (public.is_group_member(public.card_group_id(card_id)))
  with check (public.is_group_member(public.card_group_id(card_id)));

create policy "card_copy_fields_member_all" on public.card_copy_fields
  for all using (public.is_group_member(public.card_group_id(card_id)))
  with check (public.is_group_member(public.card_group_id(card_id)));

create policy "checklists_member_all" on public.checklists
  for all using (public.is_group_member(public.card_group_id(card_id)))
  with check (public.is_group_member(public.card_group_id(card_id)));

create policy "checklist_items_member_all" on public.checklist_items
  for all using (
    exists (
      select 1 from public.checklists cl
      where cl.id = checklist_items.checklist_id
        and public.is_group_member(public.card_group_id(cl.card_id))
    )
  )
  with check (
    exists (
      select 1 from public.checklists cl
      where cl.id = checklist_items.checklist_id
        and public.is_group_member(public.card_group_id(cl.card_id))
    )
  );

create policy "card_links_member_all" on public.card_links
  for all using (public.is_group_member(public.card_group_id(card_id)))
  with check (public.is_group_member(public.card_group_id(card_id)));

create policy "card_attachments_member_all" on public.card_attachments
  for all using (public.is_group_member(public.card_group_id(card_id)))
  with check (public.is_group_member(public.card_group_id(card_id)));

create policy "card_comments_member_all" on public.card_comments
  for all using (public.is_group_member(public.card_group_id(card_id)))
  with check (public.is_group_member(public.card_group_id(card_id)));

-- Notifications & Activity logs
create policy "notifications_self_select_update" on public.notifications
  for select using (user_id = auth.uid());
create policy "notifications_self_update" on public.notifications
  for update using (user_id = auth.uid());

create policy "activity_logs_member_select" on public.activity_logs
  for select using (public.is_group_member(group_id));
create policy "activity_logs_member_insert" on public.activity_logs
  for insert with check (public.is_group_member(group_id));

-- ----------------------------------------------------------------------------
-- 8. Private Storage Bucket & Policies (card-assets)
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('card-assets', 'card-assets', false, 52428800)
on conflict (id) do nothing;

create policy "card_assets_select" on storage.objects
  for select using (
    bucket_id = 'card-assets'
    and public.is_group_member(((storage.foldername(name))[1])::uuid)
  );

create policy "card_assets_insert" on storage.objects
  for insert with check (
    bucket_id = 'card-assets'
    and public.is_group_member(((storage.foldername(name))[1])::uuid)
  );

create policy "card_assets_delete" on storage.objects
  for delete using (
    bucket_id = 'card-assets'
    and public.is_group_member(((storage.foldername(name))[1])::uuid)
  );

-- ----------------------------------------------------------------------------
-- 9. Supabase Realtime Publication
-- ----------------------------------------------------------------------------
do $$
declare
  tbl text;
  tables text[] := array[
    'boards', 'columns', 'swimlanes', 'labels', 'cards',
    'card_assignees', 'card_labels', 'card_copy_fields',
    'checklists', 'checklist_items', 'card_links',
    'card_attachments', 'card_comments', 'notifications'
  ];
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
