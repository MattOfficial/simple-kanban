# 05 — Implementation Roadmap & Project Structure

## 1. Proposed Repository Structure

```text
simple-kanban/
├── docs/                                # Architecture, schema, wireframes, MCP specs
├── scripts/
│   └── seed.ts                          # Seeds initial 2 users, initial group & starter board
├── supabase/
│   └── migrations/                      # Versioned SQL migrations + RLS + Storage bucket policies
├── src/
│   ├── app/
│   │   ├── (auth)/login/page.tsx        # Email + Password login (no public signup)
│   │   ├── (app)/
│   │   │   ├── layout.tsx               # Responsive shell (Desktop sidebar / Mobile bottom nav)
│   │   │   ├── page.tsx                 # Redirects to active group's default board
│   │   │   ├── boards/[boardId]/page.tsx# Board + Calendar + List views
│   │   │   ├── calendar/page.tsx        # Group-wide Calendar across all boards
│   │   │   └── settings/page.tsx        # Group, Members, Templates, Storage Meter, AI MCP Keys
│   │   ├── api/
│   │   │   ├── health/route.ts          # Keep-alive endpoint for Vercel Cron
│   │   │   ├── mcp/route.ts             # Stateless Streamable HTTP MCP Server (for GPT 6.2+)
│   │   │   ├── openapi.json/route.ts    # Auto-generated OpenAPI schema for REST agents
│   │   │   └── v1/...                   # REST API endpoints sharing the service layer
│   │   └── manifest.ts                  # PWA install manifest for mobile phone home screen
│   ├── components/
│   │   ├── board/                       # Desktop columns, Mobile status pills & vertical stack
│   │   ├── calendar/                    # Desktop Month/Week + Mobile 7-day strip & agenda
│   │   ├── card/                        # Card modal/sheet, Copy-Fields UI, Checklists, Links, Files
│   │   ├── navigation/                  # Group switcher, Notification bell, Sort/Filter bar
│   │   └── ui/                          # shadcn/ui primitives
│   └── lib/
│       ├── supabase/                    # SSR browser/server/admin clients
│       ├── services/                    # Shared domain logic (UI + REST + MCP all call these)
│       ├── mcp/                         # MCP server tool definitions & Zod schemas
│       └── notifications/               # In-app + optional Resend email triggers
├── vercel.json                          # Keep-alive cron schedule
└── .env.example                         # Required environment variables
```

---

## 2. Phased Implementation Plan

### Phase 0: Project Bootstrap & Tooling
- Initialize Next.js (App Router, TypeScript, Tailwind CSS) + shadcn/ui.
- Configure Supabase clients (`@supabase/supabase-js`, `@supabase/ssr`), PWA `manifest.ts`, and `.env.example`.
- **Verification:** App builds cleanly (`npm run build`), responsive shell renders on desktop & mobile viewports.

### Phase 1: Database Schema, Auth & Backend Seeding
- Create Supabase SQL migrations for all tables (`profiles`, `groups`, `group_members`, `boards`, `columns`, `swimlanes`, `labels`, `cards`, `card_assignees`, `card_labels`, `card_copy_fields`, `checklists`, `checklist_items`, `card_links`, `card_attachments`, `card_templates`, `agent_tokens`, `notifications`, `activity_logs`) + RLS + private Storage bucket policies.
- Implement pure `Email + Password` login with Supabase Auth (no public signup; users added via Supabase Dashboard or `scripts/seed.ts`, with a DB trigger auto-creating `profiles`).
- Write `scripts/seed.ts` to provision the 2 initial users, initial group, and an **empty starter board** (zero default columns/swimlanes).
- **Verification:** Both backend-created users can log in via email+password; RLS blocks cross-group access; users can create new groups once logged in.

### Phase 2: Adaptive Kanban Board (Desktop & Mobile-First)
- **Desktop:** Empty-board onboarding prompt (`+ Create Column`, `+ Create Swimlane`, or `Connect AI Agent`), flexible columns & **custom user-defined swimlanes** (`@dnd-kit`), and 2D Swimlane × Column grid or Standard Column view.
- **Mobile:** Zero horizontal board scroll — Sticky Column/Swimlane pill strip, Single-Column vertical card list, optional Grouped Vertical Stack toggle, thumb-friendly **Quick-Move Bottom Sheet**, and bottom navigation bar.
- **Sorting & Filtering:** Assignee filter chips (`All`, `Me`, team members, `AI Queue`, `Unassigned`), platform label filters, full-text search, **Sort by Assigned User** (`Assignee A–Z`, `Me First`, `Scheduled Date`, `Manual`), and **Group-by Modes** (`Custom Swimlanes`, `Status Columns`, `Assigned User`).
- **Verification:** Move/reorder cards on desktop and move via Quick-Move sheet on 375px mobile viewport with zero horizontal overflow.

### Phase 3: Rich Cards, One-Click Copy Fields, Checklists, Links & Storage
- Card Detail Drawer/Modal (Desktop 2-col) and Full-Screen Sheet (Mobile).
- **Dedicated Copy Fields (`card_copy_fields`)**: View-first copy mode with `Copy` button, `✓ Copied` feedback, character counter, quick-copy pills on board cards, and `Copy Caption + Hashtags` combo action.
- **Checklists:** Multiple checklists, progress bars, toggle/add/reorder, template auto-application.
- **Links & Attachments:** Typed external links + Supabase Storage uploads (thumbnails, carousel assets, cover picker, 1-tap mobile download, Group Storage Meter).
- **Comments & Activity Log:** `@mention` comments + audit trail.
- **Verification:** Copy buttons work on desktop & mobile without opening keyboard edit mode; files upload/download via signed URLs.

### Phase 4: Calendar Scheduling View & Notifications
- **Desktop Calendar:** Month & Week grid + drag-and-drop from **Unscheduled Backlog Sidebar** + drag-to-reschedule between days.
- **Mobile Calendar:** 7-day date strip + vertical day agenda + 1-tap Schedule/Reschedule bottom sheet.
- **Optional `.ics` feed URL** for subscribing in external calendars.
- **Notifications:** Always-on In-App Notification Center + **Telegram Bot** (`@BotFather` DM & group chat alerts) + **Gmail SMTP (`nodemailer` App Password)** (`assigned`, `mentioned`, `scheduled tomorrow`).
- **Verification:** Schedule/reschedule cards across days, view across both board-level and group-level calendars.

### Phase 5: AI Agent MCP Server, OpenAPI & Realtime Sync
- Build **Self-Documenting Stateless Streamable HTTP MCP Server** (`/api/mcp`) implementing board configuration tools (`create_column`, `create_swimlane`, `create_label`, `create_template`, etc.) + card/calendar tools (`get_workspace_context`, `search_cards`, `get_card`, `create_card`, `update_card`, `upsert_copy_fields`, `move_card`, `manage_checklist`, `add_link`, `add_comment`, `get_calendar_schedule`).
- Build OpenAPI REST routes (`/api/v1/*`, `/api/openapi.json`, `/llms.txt`) and Group Settings **AI Agents & MCP Keys** UI (including optional ticket assignment to AI agent identities).
- Wire **Supabase Realtime** subscriptions so AI agent edits appear live on open Desktop & Mobile boards.
- **Verification:** Automated test suite exercising MCP JSON-RPC calls (configuring columns/swimlanes on an empty board, creating a card with copy fields, moving it, searching by status/assignee, querying calendar schedule) + live UI sync check.

---

## 3. Environment Variables Needed Later (When Ready to Deploy)

```env
NEXT_PUBLIC_SUPABASE_URL=...
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
SUPABASE_SERVICE_ROLE_KEY=...        # Used only server-side for seed script and MCP token auth
NEXT_PUBLIC_APP_URL=https://your-app.vercel.app
TELEGRAM_BOT_TOKEN=...               # Optional ($0): From @BotFather for Telegram DM/Group alerts
SMTP_USER=...                        # Optional ($0): Gmail address for email alerts
SMTP_PASS=...                        # Optional ($0): Google App Password
```
