-- ============================================================================
-- Autonomous Reel Publishing Workflow, Artifacts, Claim Locks & Idempotency
-- ============================================================================

-- 1. Structured Artifact, State Machine, Approval, Claim Lock & Publish Fields
alter table public.cards
  add column if not exists video_url text,
  add column if not exists video_metadata jsonb,
  add column if not exists cover_url text,
  add column if not exists cover_metadata jsonb,
  add column if not exists transcript_url text,
  add column if not exists transcript_text text,
  add column if not exists transcript_metadata jsonb,
  add column if not exists source_youtube_url text,
  add column if not exists source_youtube_metadata jsonb,
  add column if not exists status text not null default 'draft',
  add column if not exists publish_at timestamptz,
  add column if not exists publish_at_is_hard_deadline boolean not null default false,
  add column if not exists approval_requested_at timestamptz,
  add column if not exists approved_at timestamptz,
  add column if not exists approved_by text,
  add column if not exists approval_note text,
  add column if not exists claimed_by_agent_id uuid references public.agent_tokens(id) on delete set null,
  add column if not exists claimed_at timestamptz,
  add column if not exists claim_expires_at timestamptz,
  add column if not exists published_url text,
  add column if not exists published_at timestamptz,
  add column if not exists platform text,
  add column if not exists platform_account text,
  add column if not exists excerpt_slug text,
  add column if not exists music_title text,
  add column if not exists music_artist text,
  add column if not exists music_source_url text,
  add column if not exists music_licence text,
  add column if not exists music_checked_at timestamptz,
  add column if not exists music_mood text,
  add column if not exists music_avoid text,
  add column if not exists final_caption text,
  add column if not exists hashtags text[] not null default '{}',
  add column if not exists mentions text[] not null default '{}';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'cards_workflow_status_check'
      and conrelid = 'public.cards'::regclass
  ) then
    alter table public.cards
      add constraint cards_workflow_status_check
      check (status in (
        'draft',
        'waiting_on_assets',
        'ready_for_music',
        'awaiting_approval',
        'approved',
        'scheduled',
        'published',
        'failed'
      ));
  end if;
end $$;

-- Backfill cover_url from existing hosted cover_image_url where present
update public.cards
set cover_url = cover_image_url
where cover_url is null
  and cover_image_url is not null;

-- 2. Duplicate Protection & Query Indexes
create unique index if not exists idx_cards_unique_published_url
  on public.cards (published_url)
  where published_url is not null;

create unique index if not exists idx_cards_unique_published_excerpt
  on public.cards (lower(trim(platform)), trim(source_youtube_url), lower(trim(excerpt_slug)))
  where status = 'published'
    and platform is not null
    and source_youtube_url is not null
    and excerpt_slug is not null;

create index if not exists idx_cards_excerpt_slug
  on public.cards (excerpt_slug)
  where excerpt_slug is not null;

create index if not exists idx_cards_status_updated
  on public.cards (board_id, status, updated_at desc)
  where is_archived = false;

create index if not exists idx_cards_overdue_publish
  on public.cards (board_id, publish_at)
  where is_archived = false
    and status <> 'published'
    and publish_at is not null;

create index if not exists idx_activity_logs_group_created
  on public.activity_logs (group_id, created_at desc);

-- 3. Publish Write-Back Idempotency Keys
create table if not exists public.publish_idempotency_keys (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  card_id uuid not null references public.cards(id) on delete cascade,
  idempotency_key text not null,
  request_hash text not null,
  response_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (group_id, card_id, idempotency_key)
);

alter table public.publish_idempotency_keys enable row level security;

drop policy if exists "publish_idempotency_keys_member_all" on public.publish_idempotency_keys;
create policy "publish_idempotency_keys_member_all" on public.publish_idempotency_keys
  for all using (public.is_group_member(group_id))
  with check (public.is_group_member(group_id));

-- 4. Public Cover Bucket (for always-fetchable cover_url when a cover is uploaded)
insert into storage.buckets (id, name, public, file_size_limit)
values ('card-covers', 'card-covers', true, 15728640)
on conflict (id) do update set public = true;

drop policy if exists "card_covers_public_select" on storage.objects;
create policy "card_covers_public_select" on storage.objects
  for select using (bucket_id = 'card-covers');

drop policy if exists "card_covers_member_insert" on storage.objects;
create policy "card_covers_member_insert" on storage.objects
  for insert with check (
    bucket_id = 'card-covers'
    and public.is_group_member(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "card_covers_member_delete" on storage.objects;
create policy "card_covers_member_delete" on storage.objects
  for delete using (
    bucket_id = 'card-covers'
    and public.is_group_member(((storage.foldername(name))[1])::uuid)
  );

-- 5. Template Default Workflow Fields + Built-in Instagram Reel Template
alter table public.card_templates
  add column if not exists default_fields jsonb not null default '{}'::jsonb;

insert into public.card_templates (
  board_id,
  name,
  default_description,
  default_label_ids,
  default_category_ids,
  default_copy_fields,
  default_checklists,
  default_fields
)
select
  b.id,
  'Instagram Reel',
  'Autonomous Instagram Reel publishing brief for @mattonfiction. Attach video_url, cover_url, source_youtube_url, transcript, and ig_caption before moving to ready_for_music.',
  '{}',
  '{}',
  '[
    {"field_key":"ig_caption","label":"Instagram Caption","field_type":"multiline","char_limit":2200,"default_value":""},
    {"field_key":"hashtags","label":"Hashtags","field_type":"hashtags","char_limit":null,"default_value":""},
    {"field_key":"transcript","label":"Transcript","field_type":"multiline","char_limit":null,"default_value":""},
    {"field_key":"music_mood","label":"Music Mood","field_type":"short_text","char_limit":300,"default_value":""}
  ]'::jsonb,
  '[
    {
      "title":"Instagram Reel Checklist",
      "items":[
        "video uploaded",
        "cover uploaded",
        "caption written",
        "transcript added",
        "music added",
        "approved",
        "published"
      ]
    }
  ]'::jsonb,
  '{"status":"draft","platform":"instagram_reels","platform_account":"@mattonfiction","publish_at_is_hard_deadline":false}'::jsonb
from public.boards b
where not exists (
  select 1
  from public.card_templates t
  where t.board_id = b.id
    and lower(trim(t.name)) = 'instagram reel'
);
