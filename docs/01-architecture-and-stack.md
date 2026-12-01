# 01 — Architecture & Tech Stack

## 1. Recommended Stack

| Layer | Choice | Why It Fits This Project |
|-------|--------|--------------------------|
| **Framework** | **Next.js (App Router) + TypeScript** | Single deployable project on Vercel; hosts UI pages, Server Actions, REST API (`/api/v1/*`), and MCP endpoint (`/api/mcp`) together with zero extra servers. |
| **UI & Styling** | **Tailwind CSS + shadcn/ui + Lucide Icons** | Accessible Radix primitives, clean mobile drawers/sheets, dark & light mode support, easy customization without heavy bundle bloat. |
| **Drag & Drop** | **@dnd-kit/core + @dnd-kit/sortable** | Accessible, silky desktop column/card dragging and calendar day dropping; **explicitly disabled on mobile touch scrolling** so it never fights finger scrolling. |
| **Database & Auth** | **Supabase (PostgreSQL + Auth + RLS)** | Free tier gives 500 MB Postgres, built-in secure auth, Row Level Security (RLS), and Realtime subscriptions out of the box. |
| **File Storage** | **Supabase Storage** (Private Bucket) | 1 GB free file storage with signed URLs for thumbnails, carousel images, scripts, and small previews. |
| **Validation & Types** | **Zod + Supabase Generated Types** | Single source of truth for validation shared across UI forms, Server Actions, REST API, and MCP tool arguments. |
| **AI Agent Protocol** | **@modelcontextprotocol/sdk (Stateless Streamable HTTP)** | Runs cleanly inside Vercel Serverless Functions without long-lived SSE timeout issues; also paired with an OpenAPI REST layer. |
| **Email (Optional)** | **Resend** (Free tier: 3,000/mo, 100/day) | Reliable transactional & digest notifications without hitting Supabase's strict built-in SMTP limits. |
| **Hosting** | **Vercel (Hobby / Free Tier)** | Automatic HTTPS, CI/CD previews on git push, and optional Cron jobs. |

---

## 2. High-Level System Architecture

```
                       +-----------------------------------+
                       |         Vercel Deployment         |
                       |      (Next.js App Router + TS)    |
+----------------+     |                                   |     +----------------------+
| Desktop Web UI |---->|  App Pages / Server Actions       |     |   Supabase Project   |
| Mobile PWA UI  |---->|  (SSR + Cookie Auth Session)      |---->| - Auth (auth.users)  |
+----------------+     |                                   |     | - Postgres + RLS     |
                       |  Shared Domain Service Layer      |     | - Realtime Channels  |
+----------------+     |  (cards, boards, copyFields, cal) |     | - Storage (1 GB)     |
| GPT 6.2 / MCP  |---->|  /api/mcp  (Streamable HTTP)      |     +----------------------+
| REST / Scripts |---->|  /api/v1/* (OpenAPI REST)         |                |
+----------------+     |  (Bearer Token Auth + Scope)      |                v
                       +-----------------------------------+     +----------------------+
                                         |                       |  Resend (Optional)   |
                                         +---------------------->|  Email Notifications |
                                                                 +----------------------+
```

### Key Architectural Principle: One Shared Service Layer
All mutations—whether triggered by a human dragging a card on Desktop, the Instagram manager tapping "Move to Published" on Mobile, or GPT 6.2 calling `create_card` over MCP—flow through the **same domain service functions** (`src/lib/services/`). This guarantees:
- Identical validation rules (Zod).
- Consistent fractional card ordering (`position`).
- Automatic `activity_logs` recording (tracking both human and AI agent actors).
- Automatic notification emission (in-app + optional email).

---

## 3. Authentication & Initial User Setup

### Requirement: Simple Email + Password + Backend User Injection (No Signup Flow)
1. **Standard Supabase Auth (`email + password`):**
   - Uses Supabase Auth directly with `email + password` (skipping separate usernames to keep auth minimal and reliable).
   - Each user still has a readable `display_name` (e.g., `"Matru"`, `"Insta Manager"`) in `profiles` for card assignee badges, sorting, and `@mentions`.
   - Calls `supabase.auth.signInWithPassword({ email, password })` and manages HTTP-only session cookies via `@supabase/ssr`.
2. **Backend User Injection (No Public Signup):**
   - No `/signup` UI route is exposed so unauthorized visitors on your Vercel URL cannot register.
   - You can add users in **two ways**:
     1. **Supabase Dashboard:** Click `Authentication -> Users -> Add User` (a Postgres trigger automatically creates their `profiles` row).
     2. **CLI Seed Script (`npm run seed`):** Provisions the initial 2 users, initial group (`YouTube & Instagram Studio`), and one **empty starter board** (zero default columns or swimlanes—ready for you or your AI agent to configure).
3. **Group Management After Login:**
   - Logged-in users can form new groups at any time (`+ New Group`) and add existing users by email (`group_members`).

---

## 4. Storage Strategy (Maximizing the 1 GB Free Tier)

Creator workflows involve two very different kinds of media:
- **Lightweight Deliverables:** Thumbnails (`.png`/`.jpg`/`.webp`), Instagram carousel slides, PDF scripts, brand icons, short voice notes/clips (`< 50 MB`).
- **Heavy Footage:** Raw 4K camera files, long YouTube edits (`500 MB – 20 GB+`).

**Design:**
1. **Supabase Private Storage (`card-assets` bucket):**
   - Stores thumbnails, carousel slides, docs, and clips up to **25–50 MB per file**.
   - Files stored at `<group_id>/<card_id>/<uuid>-<filename>` and accessed only via short-lived **Signed URLs** verified by group membership.
   - Thumbnail images can be set as the **Card Cover** and downloaded with 1 tap on mobile (`Download to Device` via `Content-Disposition: attachment` or blob download).
2. **First-Class External Links (`card_links`):**
   - Dedicated link section with smart icons for **Google Drive, Frame.io, Dropbox, YouTube, Instagram, Notion, Figma** so raw 4K footage stays in Drive/cloud storage while staying linked directly on the ticket.
3. **Storage Quota Monitor:**
   - Group Settings shows live usage (e.g., `142 MB / 1,024 MB used`) and a helper filter to find large files on already-`Published` cards if cleanup is ever needed.

---

## 5. Mobile-First PWA & Realtime Sync

1. **Installable PWA (`manifest.webmanifest` + mobile icons):**
   - Your Instagram manager can open the Vercel URL in Safari (iOS) or Chrome (Android) and tap **"Add to Home Screen"**.
   - Runs full-screen without browser URL bars, with proper `env(safe-area-inset-bottom)` padding for the mobile bottom navigation bar.
2. **Supabase Realtime:**
   - Subscribes to `cards`, `card_copy_fields`, `checklist_items`, and `notifications` filtered by `board_id` / `group_id`.
   - When GPT 6.2 adds a new video idea or finishes drafting hashtags via MCP, the card **pops onto your board in real time** without refreshing!

---

## 6. Notifications Strategy (In-App + Telegram Bot + Gmail SMTP)

- **1. Always On (Free, Zero Config): In-App Notification Center**
  - Bell icon + unread dot on desktop top bar and mobile header (`Supabase Realtime` updates live):
    - Card assigned to you
    - Mentioned in a comment
    - AI agent created/updated a card you're assigned to
    - Card scheduled for today/tomorrow is not yet marked done
- **2. Telegram Bot Notifications (`$0/month` — Instant Chat Alerts):**
  - Uses a free `@BotFather` bot token (`TELEGRAM_BOT_TOKEN`).
  - Supports **both** personal Telegram DMs (per user `telegram_chat_id`, linked via 1-click `/start <code>` bot link or pasting chat ID) AND an optional **shared Telegram Group Chat** (`telegram_group_chat_id`).
  - Sends clean formatted alerts (`[IG Reel] AI Desk Tour moved to Ready to Post — assigned to Insta Manager`) with a direct link button to open the card on mobile.
- **3. Gmail SMTP Email Notifications (`$0/month` — No Custom Domain Needed):**
  - Toggleable per user (`email_on_assign`, `email_on_mention`, `daily_digest`).
  - Uses **`nodemailer` + Gmail App Password** (`SMTP_USER` / `SMTP_PASS`), sending up to 500 emails/day to *any* recipient for `$0` without needing a custom domain (with optional Resend support if ever desired later).

---

## 7. Free-Tier Operational Gotchas & Safeguards

1. **Supabase 7-Day Inactivity Pause:** Free Supabase projects pause after 7 days with zero requests. A lightweight **Vercel Cron** (`vercel.json`) hitting `/api/health` (which runs `SELECT 1`) every 3 days keeps the database warm automatically.
2. **Vercel Serverless Timeouts (10s–60s on Hobby):** Traditional long-lived SSE MCP connections break on serverless. Using **stateless Streamable HTTP (`POST /api/mcp`)** completes each MCP JSON-RPC tool call in `<300 ms`, fitting comfortably inside Vercel Hobby limits.
