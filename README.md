# Simple Kanban — YouTube & Instagram Studio Board

A Next.js + TypeScript + Supabase Kanban & Calendar application built for creator teams and AI agents.

## Key Features
- **Email + Password Auth (No Public Signup):** Users are provisioned in Supabase Auth or via `npm run seed` (Postgres trigger automatically creates `profiles`).
- **Groups & Multi-Board Support:** Create groups and collaborate across team members.
- **Zero-Default Flexible Columns & Custom Swimlanes:** Boards start clean so you—or your AI agent—can define custom columns and swimlanes (`YouTube Long`, `YT Shorts`, `Insta Reels`, etc.).
- **Desktop & Mobile-First UX:**
  - Desktop: Horizontal drag-and-drop columns, 2D Swimlane × Column grid, and Assignee swimlanes.
  - Mobile Phone: Zero horizontal board scrolling—uses a sticky Column Pill bar (plus Vertical Stack mode) and a thumb-friendly Quick-Move bottom sheet, installable as a PWA.
- **1-Click Copy Fields:** Dedicated read-only copy blocks (`Hook`, `Caption`, `Hashtags`, `YouTube Title`, etc.) with character counters, quick-copy chips on cards, and a `Copy Caption + Hashtags` shortcut.
- **Full Trello Feature Set:** Checklists with progress bars, typed external links (Drive/Frame.io/YouTube/IG), private Supabase Storage file uploads (`<50 MB`) with cover images & 1-tap downloads, multi-assignees, labels, reusable templates, comments, and archive.
- **Release Calendar & Assignee Sorting:** Desktop Month grid with drag-to-schedule backlog, Mobile 7-day strip + agenda, `.ics` calendar feed, and sorting/filtering by assigned user.
- **Notifications:** Always-on In-App notification bell + free Telegram Bot alerts + free Gmail SMTP alerts.
- **Self-Documenting AI Agent Access:** Stateless Remote MCP (`/api/mcp`), OpenAPI REST (`/api/v1/*` + `/api/openapi.json`), and `/llms.txt` with group-scoped Bearer tokens (`sk_kb_...`).

---

## Quick Setup Guide

### 1. Create a Free Supabase Project
1. Create a project at [supabase.com](https://supabase.com).
2. In **SQL Editor**, run the migration file:
   [`supabase/migrations/0001_initial_schema.sql`](./supabase/migrations/0001_initial_schema.sql)
3. Copy your project URL, Anon Key, and Service Role Key from **Project Settings → API**.

### 2. Configure Environment Variables
Copy `.env.example` to `.env.local` and fill in your Supabase keys:
```bash
cp .env.example .env.local
```

### 3. Install & Seed Initial 2 Users + Group + Empty Board
```bash
npm install
npm run seed
npm run dev
```

### 4. Optional Free Notifications
- **Telegram Bot ($0):** Message `@BotFather` on Telegram -> `/newbot` -> put `TELEGRAM_BOT_TOKEN` and `TELEGRAM_BOT_USERNAME` in `.env.local` / Vercel. For instant `/start` linking on a hosted URL, register webhook:
  `https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<your-app>.vercel.app/api/telegram/webhook`
  *(Or simply send `/chatid` to your bot or paste your numeric Chat ID in Settings!)*
- **Gmail Alerts ($0):** Enable 2FA on your Gmail account, create a **Google App Password**, and set `SMTP_USER` and `SMTP_PASS`.

### 5. Deploy to Vercel & Connect GPT 6.2
1. Push this repo to GitHub and import it in [vercel.com](https://vercel.com), adding the same environment variables from `.env.local`.
2. Log in to your deployed app, open **AI / MCP & Settings**, click **Generate Agent Token** (role: `Admin`), and copy the Bearer token + Remote MCP URL (`https://<your-app>.vercel.app/api/mcp`) or OpenAPI URL (`https://<your-app>.vercel.app/api/openapi.json`) into your AI client once.

---

## Scripts
- `npm run dev` — Local development server
- `npm run build` — Production build check
- `npm run typecheck` — TypeScript check
- `npm run lint` — ESLint check
- `npm test` — Run unit & MCP integration tests
- `npm run seed` — Seed initial 2 users, initial group, and empty board
