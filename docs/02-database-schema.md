# 02 — Database Schema & Security Model (Supabase Postgres)

## 1. Entity-Relationship Overview

```mermaid
erDiagram
    profiles ||--o{ group_members : belongs_to
    groups ||--o{ group_members : has
    groups ||--o{ boards : owns
    groups ||--o{ labels : defines
    groups ||--o{ agent_tokens : issues
    boards ||--o{ columns : contains
    boards ||--o{ swimlanes : defines
    boards ||--o{ cards : contains
    boards ||--o{ card_templates : defines
    columns ||--o{ cards : holds
    swimlanes ||--o{ cards : groups
    cards ||--o{ card_assignees : assigned_to
    profiles ||--o{ card_assignees : receives
    cards ||--o{ card_labels : tagged_with
    labels ||--o{ card_labels : applied_to
    cards ||--o{ card_copy_fields : has_snippets
    cards ||--o{ checklists : has
    checklists ||--o{ checklist_items : contains
    cards ||--o{ card_links : links
    cards ||--o{ card_attachments : stores
    cards ||--o{ card_comments : discusses
    cards ||--o{ activity_logs : tracks
```

---

## 2. Core Tables & Columns

### 2.1 Users & Groups

#### `profiles` (1:1 with `auth.users` — auto-created via Postgres trigger on user insert)
| Column | Type | Notes |
|--------|------|-------|
| `id` | `uuid` PK FK -> `auth.users(id)` | Cascade delete |
| `display_name` | `text` NOT NULL | Shown on cards & assignee dropdowns (e.g., `"Matru"`, `"Insta Manager"`) |
| `email` | `text` UNIQUE NOT NULL | Mirrored from `auth.users` for member lookup, assignee resolution & notifications |
| `avatar_url` | `text` | Optional profile image |
| `telegram_chat_id` | `text` | Optional linked Telegram DM/user chat ID for bot alerts |
| `notification_prefs` | `jsonb` NOT NULL DEFAULT `'{"in_app":true,"telegram":true,"email_on_assign":true,"email_on_mention":true,"daily_digest":false}'` | Per-user notification channel & trigger toggles |
| `created_at` | `timestamptz` DEFAULT `now()` | |

#### `groups`
| Column | Type | Notes |
|--------|------|-------|
| `id` | `uuid` PK DEFAULT `gen_random_uuid()` | |
| `name` | `text` NOT NULL | e.g., `"YouTube & Instagram Studio"` |
| `slug` | `text` UNIQUE NOT NULL | URL-friendly slug |
| `telegram_group_chat_id` | `text` | Optional shared Telegram group chat ID for studio-wide alerts |
| `created_by` | `uuid` FK -> `profiles(id)` | |
| `created_at` | `timestamptz` DEFAULT `now()` | |

#### `group_members`
| Column | Type | Notes |
|--------|------|-------|
| `group_id` | `uuid` FK -> `groups(id)` | Composite PK `(group_id, user_id)` |
| `user_id` | `uuid` FK -> `profiles(id)` | |
| `role` | `text` CHECK (`owner`, `admin`, `member`) | |
| `joined_at` | `timestamptz` DEFAULT `now()` | |

*(Optional future table: `group_invites` with `invite_code`, `role`, `expires_at` when self-signup is enabled.)*

---

### 2.2 Boards, Columns & Labels

#### `boards`
| Column | Type | Notes |
|--------|------|-------|
| `id` | `uuid` PK | |
| `group_id` | `uuid` FK -> `groups(id)` | |
| `name` | `text` NOT NULL | e.g., `"Content Pipeline"` |
| `description` | `text` | |
| `calendar_ics_token` | `text` UNIQUE | Secret token for optional read-only `.ics` calendar feed |
| `is_archived` | `boolean` DEFAULT `false` | |
| `position` | `double precision` NOT NULL | |
| `created_at` | `timestamptz` DEFAULT `now()` | |

#### `columns` *(Zero created by default — fully user or AI configured)*
| Column | Type | Notes |
|--------|------|-------|
| `id` | `uuid` PK | |
| `board_id` | `uuid` FK -> `boards(id)` | |
| `name` | `text` NOT NULL | User-defined, e.g., `"Ideas"`, `"YouTube Shorts"`, `"Insta Reels"`, `"Published"` |
| `color` | `text` DEFAULT `'slate'` | Accent pill color in desktop & mobile UI |
| `position` | `double precision` NOT NULL | Fractional ordering |
| `wip_limit` | `integer` | Optional soft warning limit |
| `is_done_column` | `boolean` DEFAULT `false` | Used for calendar "ready vs published" indicators |
| `created_at` | `timestamptz` DEFAULT `now()` | |

#### `swimlanes` *(Optional horizontal rows, e.g., `"YouTube Long"`, `"YT Shorts"`, `"Insta Reels"`)*
| Column | Type | Notes |
|--------|------|-------|
| `id` | `uuid` PK | |
| `board_id` | `uuid` FK -> `boards(id)` | |
| `name` | `text` NOT NULL | Fully customizable per board |
| `color` | `text` DEFAULT `'indigo'` | Lane header accent color |
| `position` | `double precision` NOT NULL | Fractional ordering |
| `is_collapsed` | `boolean` DEFAULT `false` | Default collapse state |
| `created_at` | `timestamptz` DEFAULT `now()` | |

#### `labels`
| Column | Type | Notes |
|--------|------|-------|
| `id` | `uuid` PK | |
| `group_id` | `uuid` FK -> `groups(id)` | Shared across boards in the group |
| `name` | `text` NOT NULL | e.g., `"YT Long"`, `"YT Short"`, `"IG Reel"`, `"IG Carousel"`, `"Sponsored"` |
| `color` | `text` NOT NULL | Hex or semantic token |

---

### 2.3 Cards & Creator Workflow Features

#### `cards`
| Column | Type | Notes |
|--------|------|-------|
| `id` | `uuid` PK | |
| `board_id` | `uuid` FK -> `boards(id)` | Denormalized for fast board/realtime queries |
| `column_id` | `uuid` FK -> `columns(id)` | Current Kanban column |
| `swimlane_id` | `uuid` FK -> `swimlanes(id)` ON DELETE SET NULL | Optional custom swimlane (e.g., `IG Reels`, `YT Shorts`) |
| `position` | `double precision` NOT NULL | Fractional index for drag-and-drop without renumbering all cards |
| `title` | `text` NOT NULL | Short working ticket title on board/calendar |
| `description` | `text` DEFAULT `''` | General production notes / brief (Markdown supported) |
| `priority` | `text` CHECK (`low`, `medium`, `high`, `urgent`) DEFAULT `'medium'` | |
| `scheduled_at` | `timestamptz` | Target publish/schedule date & time (powers Calendar View) |
| `has_specific_time` | `boolean` DEFAULT `false` | `false` = All-day slot, `true` = show exact time e.g. `18:00` |
| `cover_attachment_id` | `uuid` FK -> `card_attachments(id)` ON DELETE SET NULL | Displays thumbnail preview on board card |
| `is_archived` | `boolean` DEFAULT `false` | Soft archive like Trello |
| `created_by_user_id` | `uuid` FK -> `profiles(id)` | Nullable if created by AI agent |
| `created_by_agent_id` | `uuid` FK -> `agent_tokens(id)` | Tracks which AI agent created the ticket |
| `assigned_agent_id` | `uuid` FK -> `agent_tokens(id)` ON DELETE SET NULL | Optional: assign a ticket directly to an AI agent queue (e.g. `GPT 6.2`) |
| `created_at` | `timestamptz` DEFAULT `now()` | |
| `updated_at` | `timestamptz` DEFAULT `now()` | Auto-updated via trigger |

#### `card_assignees`
| Column | Type | Notes |
|--------|------|-------|
| `card_id` | `uuid` FK -> `cards(id)` | Composite PK `(card_id, user_id)` |
| `user_id` | `uuid` FK -> `profiles(id)` | Allows sorting/filtering by primary or any assignee |
| `assigned_at` | `timestamptz` DEFAULT `now()` | |

#### `card_labels`
| Column | Type | Notes |
|--------|------|-------|
| `card_id` | `uuid` FK -> `cards(id)` | Composite PK `(card_id, label_id)` |
| `label_id` | `uuid` FK -> `labels(id)` | |

#### `card_copy_fields` *(Dedicated 1-Click Copy Blocks — Requirement #6)*
| Column | Type | Notes |
|--------|------|-------|
| `id` | `uuid` PK | |
| `card_id` | `uuid` FK -> `cards(id)` | Cascade delete |
| `field_key` | `text` NOT NULL | Machine-friendly key for AI agents, e.g., `yt_title`, `caption`, `hashtags`, `hook` |
| `label` | `text` NOT NULL | Human label shown in UI, e.g., `"Video Title"`, `"Caption"`, `"Hashtags"` |
| `content` | `text` NOT NULL DEFAULT `''` | Exact clean text copied on click (no markdown wrapping) |
| `field_type` | `text` CHECK (`short_text`, `multiline`, `hashtags`, `tags_csv`) DEFAULT `'multiline'` | Controls UI formatting & char/tag counter |
| `char_limit` | `integer` | Optional visual counter warning (e.g. `100` for YT title, `2200` for IG caption) |
| `position` | `double precision` NOT NULL | Display order inside the card |
| `updated_at` | `timestamptz` DEFAULT `now()` | |

#### `checklists` & `checklist_items`
- `checklists`: `id`, `card_id`, `title` (`"Production QA"`), `position`
- `checklist_items`: `id`, `checklist_id`, `text`, `is_completed`, `position`, `completed_by`, `completed_at`

#### `card_links`
| Column | Type | Notes |
|--------|------|-------|
| `id` | `uuid` PK | |
| `card_id` | `uuid` FK -> `cards(id)` | |
| `label` | `text` NOT NULL | e.g., `"Raw Footage (Drive)"`, `"Reference Reel"` |
| `url` | `text` NOT NULL | Validated `http://` or `https://` URL |
| `provider` | `text` | Auto-detected: `gdrive`, `youtube`, `instagram`, `frameio`, `figma`, `notion`, `link` |
| `position` | `double precision` NOT NULL | |
| `created_at` | `timestamptz` DEFAULT `now()` | |

#### `card_attachments`
| Column | Type | Notes |
|--------|------|-------|
| `id` | `uuid` PK | |
| `card_id` | `uuid` FK -> `cards(id)` | |
| `storage_path` | `text` NOT NULL | `<group_id>/<card_id>/<uuid>-<safe_name>` in Supabase Storage |
| `file_name` | `text` NOT NULL | Original filename |
| `mime_type` | `text` NOT NULL | e.g., `image/png`, `video/mp4`, `application/pdf` |
| `size_bytes` | `bigint` NOT NULL | Summed per group for Storage Meter |
| `uploaded_by` | `uuid` FK -> `profiles(id)` | |
| `created_at` | `timestamptz` DEFAULT `now()` | |

#### `card_templates` *(Customizable Board Presets)*
| Column | Type | Notes |
|--------|------|-------|
| `id` | `uuid` PK | |
| `board_id` | `uuid` FK -> `boards(id)` | |
| `name` | `text` NOT NULL | e.g., `"Instagram Reel"`, `"YouTube Long-Form"` |
| `default_label_ids` | `uuid[]` | Auto-attached labels |
| `default_copy_fields` | `jsonb` NOT NULL | Array of `{ field_key, label, field_type, char_limit }` |
| `default_checklists` | `jsonb` NOT NULL | Array of `{ title, items: string[] }` |

#### `card_comments`, `agent_tokens`, `notifications`, `activity_logs`
- `card_comments`: `id`, `card_id`, `author_user_id`, `author_agent_id`, `body`, `created_at`
- `agent_tokens`: `id`, `group_id`, `name` (`"GPT 6.2"`), `token_prefix` (`"sk_kb_a1b2"`), `token_hash` (SHA-256), `role` (`read` | `write`), `last_used_at`, `revoked_at`, `created_by`, `created_at`
- `notifications`: `id`, `user_id`, `group_id`, `card_id`, `type`, `title`, `body`, `is_read`, `emailed_at`, `created_at`
- `activity_logs`: `id`, `group_id`, `board_id`, `card_id`, `actor_user_id`, `actor_agent_id`, `action`, `metadata`, `created_at`

---

## 3. Indexing & Search Strategy

- **Board Loading:** `CREATE INDEX idx_cards_board_col_pos ON cards(board_id, column_id, position) WHERE is_archived = false;`
- **Calendar Range Queries:** `CREATE INDEX idx_cards_scheduled_at ON cards(board_id, scheduled_at) WHERE scheduled_at IS NOT NULL AND is_archived = false;`
- **Assignee Sorting / Filtering:** `CREATE INDEX idx_card_assignees_user ON card_assignees(user_id, card_id);`
- **Fast Search across Titles, Descriptions & Copy Fields:** Enable `pg_trgm` extension + GIN trigram indexes on `cards.title`, `cards.description`, and `card_copy_fields.content` so searching a phrase or hashtag from either the UI or GPT 6.2 returns instant results.

---

## 4. Row Level Security (RLS) & Storage Security

1. **Helper SQL Function:**
   ```sql
   create or replace function public.is_group_member(target_group_id uuid)
   returns boolean language sql security definer stable as $$
     select exists (
       select 1 from public.group_members
       where group_id = target_group_id and user_id = auth.uid()
     );
   $$;
   ```
2. **RLS Enforcement on Every Table:**
   - Users can ONLY `SELECT`, `INSERT`, `UPDATE`, `DELETE` boards, columns, cards, copy fields, checklists, links, comments, and notifications belonging to a `group_id` where `public.is_group_member(group_id)` is `true`.
   - `agent_tokens` management is restricted to `owner` / `admin` group members, and `token_hash` is never returned to client browsers.
3. **Private Storage Bucket (`card-assets`):**
   - Bucket is **Private** (not public URLs).
   - Storage object RLS checks `(storage.foldername(name))[1]::uuid` (the `group_id` folder prefix) against `is_group_member(...)`.
   - File previews & mobile downloads use short-lived Signed URLs (`createSignedUrl(..., 3600)`).
4. **AI Agent Path (`/api/mcp` & `/api/v1/*`):**
   - Verifies the Bearer token against `agent_tokens.token_hash`, resolves the allowed `group_id` and `role`, and executes queries scoped strictly to that `group_id`.
