# 04 — AI Agent Integration, MCP Server & REST API

## 1. Design Goal

Your current AI agent (**GPT 6.2**) and any future agents (Claude, Gemini, Cursor, custom automation scripts) should be able to read and manage the board **without fragile browser scraping or messy text blobs**:
- Create fully structured tickets (with separate `Video Title`, `Caption`, `Hashtags`, `Hook`, checklist items, assignee, and scheduled date).
- Move tickets between statuses (`Scripting` -> `Ready to Post`).
- Search ticket statuses, inspect copy fields, or query what is scheduled this week.
- Leave comments and tag human teammates cleanly.

---

## 2. Dual-Protocol Access (Works With Any Agent)

Because different AI platforms connect differently, our Next.js backend exposes **two thin protocol adapters** over the exact same domain service layer:

1. **Remote MCP Server (`POST /api/mcp`) — Primary Standard**
   - Implements **Model Context Protocol (Streamable HTTP, stateless JSON-RPC)** using `@modelcontextprotocol/sdk`.
   - Works directly with ChatGPT / OpenAI MCP Connectors, OpenAI Responses API `mcp` tool, Claude Remote MCP, Cursor, Windsurf, and Antigravity.
   - Stateless per-request handling ensures **zero timeout issues on Vercel Hobby serverless functions**.
2. **OpenAPI REST Endpoints (`/api/v1/*` + `/api/openapi.json`) — Universal Fallback**
   - Clean JSON REST endpoints if you ever connect a Custom GPT Action, Zapier/Make/n8n webhook, or Python script.

---

## 3. Authentication, Self-Documentation & Agent Identities

### How Does the AI Agent Know What to Do? (Zero Manual Prompting!)
- **MCP Is Self-Documenting:** When GPT 6.2 (or any MCP client) connects to `POST /api/mcp`, the protocol automatically runs `initialize` + `tools/list`. Our server sends:
  1. **Server `instructions`** baked into the MCP handshake explaining the creator workflow (*"Always call `get_workspace_context` first; if the board has no columns or swimlanes yet, ask or configure them with `create_column` / `create_swimlane`."*).
  2. **Strict JSON/Zod schemas & rich tool descriptions** for every action.
  3. **Public Agent Reference (`/llms.txt` & `/api/openapi.json`):** Plain-text & OpenAPI specs if you connect via Custom GPT Actions or HTTP scripts.

### Do You Have to Paste a Bearer Token Every Time?
- **No!** You paste the MCP URL + Bearer token **once** inside your AI client's connector settings (or Custom GPT Action auth settings). Your AI client stores it and injects `Authorization: Bearer sk_kb_...` automatically behind the scenes in every future chat.
- *(Note on Web AI OAuth Clients: If your specific ChatGPT Connector UI only accepts OAuth login instead of a Bearer header, we can add a lightweight OAuth 2.1 consent route so you click "Connect" and log in once with your email + password instead of copying a token.)*

### Dedicated AI Agent Identity (e.g., `🤖 GPT 6.2`)
- Instead of giving an AI your personal password, **Group Settings -> AI Agents** lets you create a named bot identity (e.g., `GPT 6.2`, `Thumbnail Bot`):
  - `name`: `"GPT 6.2"`
  - `role`: `admin` (can also create/edit columns & swimlanes), `write` (cards/copy fields/comments), or `read` (status checks only)
  - `group_id`: Strictly locked to one Group
- **Bonus Workflow Power:** Because the agent has its own identity (`agent_tokens`), you can **assign tickets directly to `🤖 GPT 6.2`** (an "AI Task Queue"!), and every card/comment edited by the agent is clearly labeled `🤖 GPT 6.2` in `activity_logs`.
- Raw token (`sk_kb_<random_32_bytes>`) is shown **once** on creation and stored as a SHA-256 hash (`agent_tokens.token_hash`).

---

## 4. MCP Tool Catalog (Board Configuration + Card Operations)

### A. Discovery & Documentation Tools

### Tool 1: `get_workspace_context` *(Call first to orient the agent)*
- **Inputs:** `{ board_id?: string }`
- **Returns:** Group name, boards list, **columns**, **swimlanes** (with IDs & names), group members (`id`, `display_name`, `email`), active AI agents (`id`, `name`), labels, and Card Templates.
- **Why:** Allows GPT 6.2 to discover how the user configured the board (or see that the board is currently empty and needs columns/swimlanes set up!) in **one tool call**.

### B. Board & Swimlane Configuration Tools *(Let AI Configure Empty Boards!)*

- `create_column` / `update_column` / `reorder_columns` / `delete_column`: Create columns (e.g. `"YouTube Shorts"`, `"Insta Reels"`, `"Ready to Post"`), set color, WIP limit, or mark `is_done_column`.
- `create_swimlane` / `update_swimlane` / `reorder_swimlanes` / `delete_swimlane`: Create/manage custom swimlanes (e.g. `"YouTube Long"`, `"Insta Reels"`, `"Sponsorships"`).
- `create_label` / `create_template`: Define group labels and default card copy-field/checklist templates.

### C. Card, Copy-Field, Checklist & Calendar Tools

### Tool 2: `search_cards`
- **Inputs:**
  - `query?: string` (searches title, description, AND copy fields!)
  - `board_id?: string`
  - `column?: string` (accepts column ID or exact/case-insensitive name like `"Ready to Post"`)
  - `assignee?: string` (email, display name like `"Insta Manager"`, `"unassigned"`, or user ID)
  - `label?: string` (e.g. `"IG Reel"`)
  - `scheduled_from?: string` / `scheduled_to?: string` (ISO dates)
  - `include_archived?: boolean` (default `false`)
  - `limit?: number` (default `25`, max `100`)
- **Returns:** Matching cards with status column, assignees, labels, `scheduled_at`, checklist progress (`3/5`), and copy-field keys present.

### Tool 3: `get_card`
- **Inputs:** `{ card_id: string }`
- **Returns:** Full card payload — title, description, column, assignees, labels, `scheduled_at`, all `copy_fields` (with `field_key`, `label`, `content`), `checklists` + items, `links`, attachment metadata (filenames + sizes), and recent `comments`.

### Tool 4: `create_card`
- **Inputs:**
  - `title: string` (required)
  - `board_id?: string` (defaults to group's primary board if only one exists)
  - `column?: string` (name or ID; defaults to first column e.g. `"Ideas"`)
  - `template?: string` (e.g. `"Instagram Reel"` or `"YouTube Long-Form"` — auto-scaffolds copy fields & checklists!)
  - `description?: string`
  - `assignees?: string[]` (emails, display names, or user IDs)
  - `labels?: string[]` (label names like `["IG Reel"]`)
  - `priority?: "low" | "medium" | "high" | "urgent"`
  - `scheduled_at?: string` (ISO datetime or `YYYY-MM-DD`)
  - `has_specific_time?: boolean`
  - `copy_fields?: Array<{ field_key: string, label: string, content: string, field_type?: string }>`
  - `checklists?: Array<{ title: string, items: string[] }>`
  - `links?: Array<{ label: string, url: string }>`
- **Returns:** Created card with full ID and direct UI URL (`/boards/<id>?card=<card_id>`).

### Tool 5: `update_card`
- **Inputs:** `{ card_id: string, title?: string, description?: string, priority?: string, assignees?: string[], labels?: string[], scheduled_at?: string | null, has_specific_time?: boolean, is_archived?: boolean }`
- **Returns:** Updated card summary.

### Tool 6: `upsert_copy_fields` *(Optimized for GPT drafting & iterating)*
- **Inputs:** `{ card_id: string, fields: Array<{ field_key: string, label?: string, content: string, field_type?: "short_text" | "multiline" | "hashtags" | "tags_csv" }> }`
- **Behavior:** Updates existing copy block matching `field_key` or inserts a new one — so GPT 6.2 can regenerate *only* `hashtags` or `yt_title` without overwriting `caption` or `description`!

### Tool 7: `move_card`
- **Inputs:** `{ card_id: string, column: string, position?: "top" | "bottom" }`
- **Behavior:** Resolves `column` by ID or case-insensitive name (e.g. `"Ready to Post"`), moves the card, logs the transition, and triggers assignee notifications if configured.

### Tool 8: `manage_checklist`
- **Inputs:** `{ card_id: string, action: "add_checklist" | "add_item" | "toggle_item", checklist_title?: string, item_text?: string, item_id?: string, is_completed?: boolean }`

### Tool 9: `add_link` & `add_comment`
- `add_link`: `{ card_id: string, label: string, url: string }`
- `add_comment`: `{ card_id: string, body: string }`

### Tool 10: `get_calendar_schedule`
- **Inputs:** `{ from_date: string, to_date: string, assignee?: string, include_unscheduled_ready?: boolean }`
- **Returns:** Day-by-day scheduled cards plus optional list of cards in `"Ready to Post"` that still need a date!

---

## 5. Example End-to-End Prompt With GPT 6.2

> **User to GPT 6.2:** *"Draft an Instagram Reel ticket for our new AI desk setup video, assign it to @insta_mgr for Friday at 6 PM, put it in 'Ready to Post', and fill in the hook, caption, and 15 hashtags."*

**What GPT 6.2 does automatically via MCP:**
1. Calls `get_workspace_context()` -> discovers board `Content Pipeline`, column `Ready to Post`, user `insta_mgr`, label `IG Reel`.
2. Calls `create_card({ ... })` with:
   - `title`: `"AI Desk Setup Tour (Reel)"`
   - `column`: `"Ready to Post"`
   - `assignees`: `["insta_mgr"]`
   - `labels`: `["IG Reel"]`
   - `scheduled_at`: `"2026-12-04T18:00:00+05:30"`, `has_specific_time`: `true`
   - `copy_fields`:
     - `hook`: `"Wait until you see the 1-cable trick under this desk..."`
     - `caption`: `"Clean desk, faster edits. Here is the exact gear list I use for filming 4K YouTube videos every week..."`
     - `hashtags`: `"#desksetup #techcreator #minimalsetup #filmmaking #workspacegoals ..."`
3. Your Instagram manager opens the app on their phone -> taps **My Queue / Ready to Post** -> sees the new ticket immediately via Realtime -> taps **Copy Caption**, taps **Copy Hashtags**, posts to Instagram, and taps **Move -> Published**.

---

## 6. Copy-Paste Setup Config Generated in UI

In Group Settings -> AI Agents, once a token is generated, the UI shows ready-to-copy snippets:
- **Remote MCP URL:** `https://<your-app>.vercel.app/api/mcp`
- **Header:** `Authorization: Bearer sk_kb_...`
- **OpenAPI Schema URL (for Custom GPT Actions):** `https://<your-app>.vercel.app/api/openapi.json`
- **MCP JSON snippet (for Cursor / Claude Desktop / Local Agents):**
  ```json
  {
    "mcpServers": {
      "simple-kanban": {
        "url": "https://<your-app>.vercel.app/api/mcp",
        "headers": {
          "Authorization": "Bearer sk_kb_YOUR_TOKEN"
        }
      }
    }
  }
  ```
