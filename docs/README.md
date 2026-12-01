# Simple Kanban — Creator Workflow & AI-Native Board

> **Status:** Planning & Wireframe Review (No application code written yet)  
> **Target Stack:** Next.js (App Router, TypeScript) · Tailwind CSS · shadcn/ui · Supabase (Auth, Postgres, Storage, Realtime) · Vercel Hosting · Remote MCP + OpenAPI

---

## 1. Vision

Replace Trello with a fast, customizable, creator-focused Kanban + Calendar platform tailored for **YouTube & Instagram content production**, built from day one for:
1. **Desktop power workflows** (classic Kanban columns + drag-and-drop calendar scheduling).
2. **Thumb-friendly mobile execution** (zero horizontal board scrolling for the Instagram manager on a phone).
3. **Structured copy-paste blocks** (1-tap copy for titles, descriptions, hooks, captions, and hashtags).
4. **Native AI Agent collaboration** (GPT 6.2 and future agents connect directly via MCP or REST API to create, move, update, and search tickets).

---

## 2. Requirements Traceability Matrix

| # | User Requirement | Planned Implementation | Where Covered |
|---|------------------|------------------------|---------------|
| 1 | Simple auth & notifications (Gmail + Telegram + In-App) | Standard **Email + Password** via Supabase Auth (no public signup; users injected via Supabase Dashboard or backend seed script with auto-profile trigger). Always-on **In-App Notification Bell** + **Telegram Bot Alerts** (`@BotFather`) + **Gmail SMTP** (`nodemailer` App Password). | [01-architecture-and-stack.md](./01-architecture-and-stack.md) |
| 2 | Free storage option (Supabase) for files | **Supabase Free Tier** (500 MB DB + 1 GB Storage). Private bucket for thumbnails, carousel images, scripts, & small clips (<50 MB); smart **External Media Links** (Drive, Frame.io, Dropbox) for raw 4K video so the 1 GB quota isn't exhausted. | [01-architecture-and-stack.md](./01-architecture-and-stack.md), [02-database-schema.md](./02-database-schema.md) |
| 3 | Groups after login (2 initial users seeded in backend; signup flow later) | Multi-group workspace model (`groups`, `group_members`). Public signup disabled initially; CLI seed script creates the initial 2 users (Owner + Content/Insta Manager), initial group, and starter board. | [01-architecture-and-stack.md](./01-architecture-and-stack.md), [02-database-schema.md](./02-database-schema.md) |
| 4 | Optimized for Desktop (classic Kanban) & Mobile Phone (no horizontal scroll pain) | **Adaptive layout**: Classic horizontal drag-and-drop columns on Desktop; **Single-Column Status Pill Focus** + **Grouped Vertical Stack** + **Quick-Move Bottom Sheet** + **Mobile Bottom Nav** on phones, plus PWA "Add to Home Screen". | [03-ui-ux-and-wireframes.md](./03-ui-ux-and-wireframes.md) |
| 5 | Easy AI agent access (GPT 6.2 & future agents via MCP) | Hosted **Remote MCP Server** (`/api/mcp`, stateless Streamable HTTP compatible with Vercel) + **OpenAPI REST endpoints** (`/api/v1/*`) secured by group-scoped Bearer tokens (`sk_kb_...`) with AI attribution in logs. | [04-ai-agent-and-mcp.md](./04-ai-agent-and-mcp.md) |
| 6 | Easy-to-copy fields on cards (titles, descriptions, hashtags, etc.) | Dedicated **Copy Snippets (`card_copy_fields`)** rendered in read-only copy mode with character counters, 1-click **`Copy`** buttons, quick-copy chips on cards, and a combined **`Copy Caption + Hashtags`** shortcut. | [03-ui-ux-and-wireframes.md](./03-ui-ux-and-wireframes.md) |
| 7 | Trello features & full user/AI configurability (swimlanes, columns, checklists, links, assignees) | **Single flexible board starting with zero default columns**—users OR AI agents configure custom **columns**, custom **swimlanes** (e.g., YT Long, YT Shorts, IG Reels), labels, checklists, typed links, file attachments, multi-user (and AI!) assignees, and card templates. | [02-database-schema.md](./02-database-schema.md), [03-ui-ux-and-wireframes.md](./03-ui-ux-and-wireframes.md) |
| 8 | Easy-to-schedule Calendar view | Dedicated **Calendar View** (Desktop Month/Week grid with drag-to-schedule from an Unscheduled Backlog drawer; Mobile 7-day strip + vertical day agenda) + optional secret `.ics` calendar feed URL. | [03-ui-ux-and-wireframes.md](./03-ui-ux-and-wireframes.md) |
| 9 | Sort tickets by user assigned | Sort selector (`Manual`, `Assignee A–Z`, `Me First`, `Scheduled Date`, `Updated`) + **Group-by-Assignee Swimlanes/Sections** + instant avatar filter pills. | [03-ui-ux-and-wireframes.md](./03-ui-ux-and-wireframes.md) |

---

## 3. Document Index

1. [01-architecture-and-stack.md](./01-architecture-and-stack.md) — Tech stack, Vercel + Supabase free-tier architecture, Auth, PWA, Storage & Notification strategy.
2. [02-database-schema.md](./02-database-schema.md) — Entity-relationship diagram, Postgres tables, indexes, RLS policies, and storage layout.
3. [03-ui-ux-and-wireframes.md](./03-ui-ux-and-wireframes.md) — Detailed UX workflows and ASCII wireframes for Desktop, Mobile Phone, Card Copy-Fields, Calendar, and Settings.
4. [04-ai-agent-and-mcp.md](./04-ai-agent-and-mcp.md) — Remote MCP server design, REST API endpoints, tool specifications, and GPT 6.2 setup guide.
5. [05-implementation-roadmap.md](./05-implementation-roadmap.md) — Phased implementation plan, file structure preview, and confirmation checklist.

---

## 4. Confirmed Decisions & Remaining Detail

Confirmed with you so far:
1. **Board Structure:** Single flexible board with **user-defined columns & custom swimlanes** (e.g., YT Long, YT Shorts, Insta Reels).
2. **Initial Columns:** **Zero columns created by default** — you configure them in the UI or ask your AI agent to set them up via MCP.
3. **Auth:** Email + Password via Supabase Auth (no signup UI; users injected via Supabase Dashboard or seed script).
4. **Notifications:** Always-on **In-App** + **Telegram Bot** (`@BotFather`) + **Gmail SMTP** (App Password).

Optional detail to share whenever ready:
- **App Name:** Any preferred title (e.g., `StudioBoard`, `CreatorKanban`)?
- **GPT 6.2 Client Type:** Are you connecting via **ChatGPT Remote MCP Connector**, **Custom GPT Actions (OpenAPI)**, **OpenAI API/Agents SDK**, or another client? (Helps us tailor the quick-connect setup button!)
