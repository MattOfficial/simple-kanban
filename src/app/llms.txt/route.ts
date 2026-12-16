import { NextResponse } from "next/server";

export async function GET() {
  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "");

  const guide = `# Simple Kanban — AI Agent Integration Guide

## Connection Options
- Remote MCP (Streamable HTTP): POST ${baseUrl}/api/mcp
- OpenAPI Schema (REST / Custom GPT Actions): GET ${baseUrl}/api/openapi.json
- Auth Header: Authorization: Bearer sk_kb_<your_agent_token>

## Workflow Rules for AI Agents
1. Always call \`get_workspace_context\` (or GET /api/v1/context) first to inspect existing boards, columns, swimlanes, labels, templates, members, and agent identities.
2. Fresh boards start with ZERO default columns or swimlanes. If the board is empty and the user asks you to set up their workflow, create columns and swimlanes using \`create_column\` and \`create_swimlane\`.
3. Put user-copyable social content (titles, hooks, captions, hashtags, descriptions) inside \`copy_fields\` so team members can copy them with 1 tap on mobile and desktop.
4. When creating or updating cards, include \`scheduled_at\` (ISO datetime) whenever a publish date is known so it appears on the Calendar view.
5. Check \`search_cards\` with \`ready_only=true\`, \`slim=true\`, \`updated_since\`, or \`get_card_changes\` to find cards ready for autonomous publishing without scanning the full board.
6. Claim a card with \`claim_card\` before processing, verify artifact URLs via \`validate_artifacts\`, and use \`record_publish\` with a stable \`idempotency_key\` when writing back \`published_url\` and music licence details.
7. Tickets in columns with \`is_done_column=true\` or marked \`is_completed=true\` are finished and automatically archive after 7 days (still searchable via \`include_archived=true\`).
`;

  return new NextResponse(guide, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
