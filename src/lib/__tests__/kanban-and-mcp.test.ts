import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_DARK_THEME_ID,
  DEFAULT_LIGHT_THEME_ID,
  THEME_PRESETS,
  getEffectiveThemeMode,
  getPreferredThemeForMode,
} from "@/lib/themes";
import {
  detectImageOrientation,
  parseHostedImageInput,
  resolveCardCover,
} from "@/lib/hosted-image";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  agentHasRole,
  authenticateAgentRequest,
  generateAgentToken,
  hashAgentToken,
  type AuthenticatedAgent,
} from "@/lib/auth/agent-auth";
import { createKanbanMcpServer } from "@/lib/mcp/server";
import {
  buildGroupTelegramMessages,
  dispatchNotifications,
  getNormalizedBotUsername,
  isValidTelegramButtonUrl,
} from "@/lib/notifications/dispatch";
import {
  addCardComment,
  addChecklist,
  addChecklistItem,
  archiveFinishedCards,
  claimCard,
  createCard,
  deleteCardPermanently,
  dispatchCardBatchNotification,
  moveCard,
  recordPublish,
  releaseCard,
  restoreCard,
  saveCardAsTemplate,
  searchCards,
  syncCoverFromAttachment,
  toggleChecklistItem,
  updateCard,
} from "@/lib/services/card-service";
import { enqueueCardMutation, waitForCardQueueIdle } from "@/lib/card-mutation-queue";
import {
  computeCardSessionChanges,
  createCardSessionSnapshot,
  hasCardSessionChanges,
  rebaseHydratedCollectionsInSnapshot,
} from "@/lib/card-session-batch";
import {
  autoArchiveExpiredCardsForGroup,
  autoArchiveExpiredCardsGlobal,
} from "@/lib/services/archive-service";
import {
  getAutoArchiveInfo,
  isCardDueForAutoArchive,
  isCardFinished,
} from "@/lib/finished-tickets";
import {
  getCardTintStyle,
  getContrastTextColor,
  getUserCardColor,
  USER_COLOR_PALETTE,
} from "@/lib/member-colors";
import {
  assertUniqueBoardName,
  createCardTemplate,
  createCategory,
  createColumn,
  createLabel,
  createSwimlane,
  deleteCategory,
  deleteLabel,
  reorderColumns,
  updateColumn,
} from "@/lib/services/workspace-service";
import {
  computeReorderedColumnIds,
  getColumnDragId,
  parseColumnDragId,
} from "@/components/board/desktop-kanban";
import {
  detectLinkProvider,
  formatBytes,
  formatDateTimeLabel,
  formatScheduledBadge,
  normalizeTelegramUsername,
  normalizeTimeZone,
  slugify,
} from "@/lib/utils";
import {
  cardSessionFlushSchema,
  copyFieldInputSchema,
  createCardSchema,
  createColumnSchema,
  createLinkSchema,
  createSwimlaneSchema,
} from "@/lib/validation/schemas";

type Row = Record<string, unknown>;

/**
 * Lightweight in-memory query mock for SupabaseClient to verify MCP tool routing,
 * validation, permissions, and protocol responses end-to-end without network calls.
 */
function createMockSupabase() {
  const groupId = "11111111-1111-4111-8111-111111111111";
  const boardId = "22222222-2222-4222-8222-222222222222";
  const userId = "33333333-3333-4333-8333-333333333333";

  const tables: Record<string, Row[]> = {
    profiles: [
      {
        id: userId,
        email: "owner@example.com",
        display_name: "Studio Owner",
        avatar_url: null,
        telegram_chat_id: "204310381",
        telegram_username: "matt110110",
        telegram_link_code: null,
        notification_prefs: {
          in_app: true,
          telegram: true,
          email_on_assign: true,
          email_on_mention: true,
          daily_digest: false,
        },
        created_at: "2026-12-01T00:00:00Z",
      },
      {
        id: "66666666-6666-4666-8666-666666666666",
        email: "priyanshi@example.com",
        display_name: "Priyanshi",
        avatar_url: null,
        telegram_chat_id: "987654321",
        telegram_username: "priyanshi_ig",
        telegram_link_code: null,
        notification_prefs: {
          in_app: true,
          telegram: true,
          email_on_assign: false,
          email_on_mention: false,
          daily_digest: false,
        },
        created_at: "2026-12-01T00:00:00Z",
      },
    ],
    groups: [{ id: groupId, name: "YT & Insta Studio", slug: "yt-insta" }],
    group_members: [
      {
        group_id: groupId,
        user_id: userId,
        role: "owner",
        joined_at: "2026-12-01T00:00:00Z",
        profile: {
          id: userId,
          email: "owner@example.com",
          display_name: "Studio Owner",
          avatar_url: null,
          telegram_chat_id: null,
          telegram_username: null,
          telegram_link_code: null,
          notification_prefs: {
            in_app: true,
            telegram: true,
            email_on_assign: true,
            email_on_mention: true,
            daily_digest: false,
          },
          created_at: "2026-12-01T00:00:00Z",
        },
      },
    ],
    group_agents: [
      {
        id: "44444444-4444-4444-8444-444444444444",
        group_id: groupId,
        name: "GPT 6.2",
        token_prefix: "sk_kb_test12",
        role: "admin",
        last_used_at: null,
        revoked_at: null,
        created_by: null,
        created_at: "2026-12-01T00:00:00Z",
      },
    ],
    agent_tokens: [],
    boards: [
      {
        id: boardId,
        group_id: groupId,
        name: "Content Pipeline",
        description: "",
        calendar_ics_token: "ics-token",
        is_archived: false,
        position: 1000,
        created_at: "2026-12-01T00:00:00Z",
      },
    ],
    columns: [],
    swimlanes: [],
    labels: [],
    categories: [],
    card_templates: [],
    cards: [],
    card_assignees: [],
    card_labels: [],
    card_categories: [],
    card_copy_fields: [],
    checklists: [],
    checklist_items: [],
    card_links: [],
    card_attachments: [],
    card_comments: [],
    activity_logs: [],
    notifications: [],
    publish_idempotency_keys: [],
  };

  let idCounter = 1;
  const nextUuid = () =>
    `aaaaaaaa-aaaa-4aaa-8aaa-${String(idCounter++).padStart(12, "0")}`;

  function makeBuilder(table: string) {
    let op: "select" | "insert" | "update" | "delete" = "select";
    let payload: unknown = null;
    const filters: Array<(r: Row) => boolean> = [];

    const builder: Record<string, unknown> = {
      select() {
        return builder;
      },
      insert(rows: Row | Row[]) {
        op = "insert";
        payload = rows;
        return builder;
      },
      update(patch: Row) {
        op = "update";
        payload = patch;
        return builder;
      },
      delete() {
        op = "delete";
        return builder;
      },
      eq(col: string, val: unknown) {
        if (col === "boards.group_id") {
          filters.push((r) => {
            const b = tables.boards.find((x) => x.id === r.board_id);
            return b?.group_id === val;
          });
        } else {
          filters.push((r) => r[col] === val);
        }
        return builder;
      },
      neq(col: string, val: unknown) {
        filters.push((r) => r[col] !== val);
        return builder;
      },
      in(col: string, vals: unknown[]) {
        filters.push((r) => vals.includes(r[col]));
        return builder;
      },
      is(col: string, val: unknown) {
        filters.push((r) => (r[col] ?? null) === val);
        return builder;
      },
      gte(col: string, val: string) {
        filters.push((r) => typeof r[col] === "string" && (r[col] as string) >= val);
        return builder;
      },
      lte(col: string, val: string) {
        filters.push((r) => typeof r[col] === "string" && (r[col] as string) <= val);
        return builder;
      },
      not(col: string, _op: string, val: unknown) {
        filters.push((r) => (r[col] ?? null) !== val);
        return builder;
      },
      or(expr: string) {
        const clauses = expr.split(",").map((part) => part.trim()).filter(Boolean);
        filters.push((r) =>
          clauses.some((clause) => {
            const firstDot = clause.indexOf(".");
            const secondDot = clause.indexOf(".", firstDot + 1);
            if (firstDot === -1 || secondDot === -1) return false;
            const col = clause.slice(0, firstDot);
            const opName = clause.slice(firstDot + 1, secondDot);
            const val = clause.slice(secondDot + 1);
            if (opName === "is" && val === "null") {
              return (r[col] ?? null) === null;
            }
            if (opName === "eq") {
              return String(r[col] ?? "") === val;
            }
            if (opName === "lt") {
              return typeof r[col] === "string" && (r[col] as string) < val;
            }
            return false;
          })
        );
        return builder;
      },
      order() {
        return builder;
      },
      limit(count: number) {
        return {
          then(onFulfilled: (v: { data: Row[]; error: null }) => unknown) {
            return execute().then((res) =>
              onFulfilled({ ...res, data: res.data.slice(0, count) })
            );
          },
        };
      },
      single() {
        return execute().then((res) => ({
          data: Array.isArray(res.data) ? res.data[0] ?? null : res.data,
          error: res.error,
        }));
      },
      maybeSingle() {
        return execute().then((res) => ({
          data: Array.isArray(res.data) ? res.data[0] ?? null : res.data,
          error: res.error,
        }));
      },
      then(onFulfilled: (v: { data: Row[]; error: null }) => unknown) {
        return execute().then(onFulfilled);
      },
    };

    async function execute(): Promise<{ data: Row[]; error: null }> {
      const list = tables[table] ?? [];
      if (op === "select") {
        const matched = list.filter((r) => filters.every((fn) => fn(r)));
        if (table === "checklists") {
          return {
            data: matched.map((cl) => ({
              ...cl,
              checklist_items: tables.checklist_items.filter((i) => i.checklist_id === cl.id),
            })),
            error: null,
          };
        }
        if (table === "checklist_items") {
          return {
            data: matched.map((item) => ({
              ...item,
              checklists: tables.checklists.find((cl) => cl.id === item.checklist_id) ?? null,
            })),
            error: null,
          };
        }
        if (table === "cards") {
          return {
            data: matched.map((c) => ({
              ...c,
              boards: tables.boards.find((b) => b.id === c.board_id) ?? null,
            })),
            error: null,
          };
        }
        return { data: matched, error: null };
      }

      if (op === "insert") {
        const items = Array.isArray(payload) ? (payload as Row[]) : [payload as Row];
        const inserted = items.map((item) => {
          const row: Row = {
            id: (item.id as string) || nextUuid(),
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            is_archived: false,
            ...(table === "cards" ? { completed_at: null, archived_at: null } : {}),
            ...item,
          };
          list.push(row);
          return row;
        });
        return { data: inserted, error: null };
      }

      if (op === "update") {
        const patch = payload as Row;
        const updated: Row[] = [];
        for (const r of list) {
          if (filters.every((fn) => fn(r))) {
            Object.assign(r, patch, { updated_at: new Date().toISOString() });
            updated.push(r);
          }
        }
        return { data: updated, error: null };
      }

      if (op === "delete") {
        tables[table] = list.filter((r) => !filters.every((fn) => fn(r)));
        return { data: [], error: null };
      }

      return { data: [], error: null };
    }

    return builder;
  }

  const removedStoragePaths: string[] = [];
  const storedObjects = new Map<string, Uint8Array>();

  const client = {
    from: (table: string) => makeBuilder(table),
    storage: {
      createBucket: async () => ({ data: { name: "card-covers" }, error: null }),
      from: (bucket: string) => ({
        upload: async (objectPath: string, bytes: Uint8Array) => {
          storedObjects.set(`${bucket}/${objectPath}`, bytes);
          return { data: { path: objectPath }, error: null };
        },
        download: async (objectPath: string) => {
          const buf = storedObjects.get(`${bucket}/${objectPath}`);
          if (!buf) return { data: null, error: { message: "Not found" } };
          return {
            data: new Blob([Uint8Array.from(buf)]),
            error: null,
          };
        },
        getPublicUrl: (objectPath: string) => ({
          data: {
            publicUrl: `https://cdn.simplekanban.test/storage/v1/object/public/${bucket}/${objectPath}`,
          },
        }),
        createSignedUrl: async (objectPath: string) => ({
          data: {
            signedUrl: `https://cdn.simplekanban.test/storage/v1/object/sign/${bucket}/${objectPath}?token=signed`,
          },
        }),
        createSignedUrls: async () => ({ data: [] }),
        remove: async (paths: string[]) => {
          removedStoragePaths.push(...paths);
          return { data: [], error: null };
        },
      }),
    },
  } as unknown as SupabaseClient;

  return { client, groupId, boardId, tables, removedStoragePaths, storedObjects };
}

async function callMcpJsonRpc(
  db: SupabaseClient,
  auth: AuthenticatedAgent,
  rpcPayload: Record<string, unknown>,
  options?: { fetchImpl?: typeof fetch }
) {
  const server = createKanbanMcpServer(db, auth, options);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    const req = new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify(rpcPayload),
    });
    const res = await transport.handleRequest(req);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  } finally {
    await server.close();
  }
}

describe("Agent Auth & Utilities", () => {
  it("generates sk_kb_ tokens and deterministically hashes them", () => {
    const { rawToken, prefix, hash } = generateAgentToken();
    expect(rawToken.startsWith("sk_kb_")).toBe(true);
    expect(prefix).toBe(rawToken.slice(0, 12));
    expect(hash).toBe(hashAgentToken(rawToken));
    expect(hash).toHaveLength(64);
  });

  it("enforces agent role hierarchy", () => {
    expect(agentHasRole("read", "read")).toBe(true);
    expect(agentHasRole("read", "write")).toBe(false);
    expect(agentHasRole("write", "read")).toBe(true);
    expect(agentHasRole("write", "admin")).toBe(false);
    expect(agentHasRole("admin", "admin")).toBe(true);
  });

  it("detects external media providers and formats bytes/slugs", () => {
    expect(detectLinkProvider("https://drive.google.com/file/d/123")).toBe("gdrive");
    expect(detectLinkProvider("https://youtu.be/abc")).toBe("youtube");
    expect(detectLinkProvider("https://www.instagram.com/reel/xyz")).toBe("instagram");
    expect(detectLinkProvider("https://app.frame.io/presentations/1")).toBe("frameio");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(slugify("YouTube & Instagram Studio!")).toBe("youtube-instagram-studio");
  });

  it("authenticates agent bearer tokens and persists last_used_at", async () => {
    const { client, groupId, tables } = createMockSupabase();
    const activeToken = generateAgentToken();
    const revokedToken = generateAgentToken();

    tables.agent_tokens.push(
      {
        id: "44444444-4444-4444-8444-444444444444",
        group_id: groupId,
        name: "GPT 6.2",
        token_prefix: activeToken.prefix,
        token_hash: activeToken.hash,
        role: "admin",
        last_used_at: null,
        revoked_at: null,
        created_by: null,
        created_at: "2026-12-01T00:00:00Z",
      },
      {
        id: "55555555-5555-4555-8555-555555555555",
        group_id: groupId,
        name: "Revoked Bot",
        token_prefix: revokedToken.prefix,
        token_hash: revokedToken.hash,
        role: "write",
        last_used_at: null,
        revoked_at: "2026-12-02T00:00:00Z",
        created_by: null,
        created_at: "2026-12-01T00:00:00Z",
      }
    );

    // Invalid / missing / revoked tokens fail without mutating last_used_at
    expect(await authenticateAgentRequest(null, client)).toBeNull();
    expect(await authenticateAgentRequest("Basic abc", client)).toBeNull();
    expect(await authenticateAgentRequest("Bearer invalid_prefix_123", client)).toBeNull();
    expect(await authenticateAgentRequest(`Bearer ${revokedToken.rawToken}`, client)).toBeNull();
    expect(tables.agent_tokens[1].last_used_at).toBeNull();

    // Valid token authenticates and immediately persists last_used_at in agent_tokens
    const auth = await authenticateAgentRequest(`Bearer ${activeToken.rawToken}`, client);
    expect(auth).not.toBeNull();
    expect(auth?.agent.name).toBe("GPT 6.2");
    expect(auth?.agent.last_used_at).toEqual(expect.any(String));
    expect(tables.agent_tokens[0].last_used_at).toBe(auth?.agent.last_used_at);
    expect(Number.isNaN(Date.parse(String(tables.agent_tokens[0].last_used_at)))).toBe(false);

    // Case-insensitive Bearer scheme also authenticates and advances last_used_at
    const secondAuth = await authenticateAgentRequest(`bearer ${activeToken.rawToken}`, client);
    expect(secondAuth?.agent.id).toBe("44444444-4444-4444-8444-444444444444");
  });

  it("formats agent last_used_at timestamps consistently for a target timezone", () => {
    const iso = "2026-12-16T16:19:00.000Z";
    expect(formatDateTimeLabel(iso, "UTC")).toBe("Dec 16, 2026, 4:19 PM");
    expect(formatDateTimeLabel(iso, "Asia/Kolkata")).toBe("Dec 16, 2026, 9:49 PM");
    expect(formatDateTimeLabel(iso, "Mars/Olympus")).toBe("Dec 16, 2026, 4:19 PM");
    expect(formatDateTimeLabel(null, "UTC")).toBe("");
    expect(formatDateTimeLabel("not-a-date", "UTC")).toBe("");
  });
});

describe("Zod Validation Schemas", () => {
  it("validates column, swimlane, copy field, link, and card payloads", () => {
    const validUuid = "11111111-1111-4111-8111-111111111111";
    expect(createColumnSchema.safeParse({ boardId: validUuid, name: "Insta Reels" }).success).toBe(
      true
    );
    expect(createSwimlaneSchema.safeParse({ boardId: validUuid, name: "YT Shorts" }).success).toBe(
      true
    );
    expect(
      copyFieldInputSchema.safeParse({
        field_key: "hashtags",
        label: "Hashtags",
        content: "#tech",
        field_type: "hashtags",
      }).success
    ).toBe(true);
    expect(
      createLinkSchema.safeParse({ label: "Drive", url: "ftp://invalid.com/file" }).success
    ).toBe(false);
    expect(
      createCardSchema.safeParse({
        boardId: validUuid,
        columnId: validUuid,
        title: "New Reel",
      }).success
    ).toBe(true);
  });
});

describe("Self-Documenting Remote MCP Server", () => {
  it("exposes workflow instructions on initialize and lists all tools", async () => {
    const { client, groupId } = createMockSupabase();
    const auth: AuthenticatedAgent = {
      groupId,
      role: "admin",
      agent: {
        id: "44444444-4444-4444-8444-444444444444",
        group_id: groupId,
        name: "GPT 6.2",
        token_prefix: "sk_kb_test12",
        role: "admin",
        last_used_at: null,
        revoked_at: null,
        created_by: null,
        created_at: "2026-12-01T00:00:00Z",
      },
    };

    const initRes = await callMcpJsonRpc(client, auth, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "vitest-agent", version: "1.0.0" },
      },
    });
    expect(initRes.status).toBe(200);
    const result = initRes.body.result as { instructions?: string };
    expect(result.instructions).toContain("get_workspace_context");
    expect(result.instructions).toContain("ZERO default columns");

    const listRes = await callMcpJsonRpc(client, auth, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    });
    const tools = (listRes.body.result as { tools: Array<{ name: string }> }).tools.map(
      (t) => t.name
    );
    expect(tools).toEqual(
      expect.arrayContaining([
        "get_workspace_context",
        "create_column",
        "create_swimlane",
        "create_card",
        "upsert_copy_fields",
        "move_card",
        "search_cards",
        "get_calendar_schedule",
      ])
    );
  });

  it("lets an admin AI configure an empty board, create a card with copy fields, and move it", async () => {
    const { client, groupId, tables } = createMockSupabase();
    const auth: AuthenticatedAgent = {
      groupId,
      role: "admin",
      agent: {
        id: "44444444-4444-4444-8444-444444444444",
        group_id: groupId,
        name: "GPT 6.2",
        token_prefix: "sk_kb_test12",
        role: "admin",
        last_used_at: null,
        revoked_at: null,
        created_by: null,
        created_at: "2026-12-01T00:00:00Z",
      },
    };

    // 1. Create columns & swimlane on initially empty board
    await callMcpJsonRpc(client, auth, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "create_column", arguments: { name: "Scripting" } },
    });
    await callMcpJsonRpc(client, auth, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "create_column", arguments: { name: "Ready to Post" } },
    });
    await callMcpJsonRpc(client, auth, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "create_swimlane", arguments: { name: "Insta Reels" } },
    });

    expect(tables.columns).toHaveLength(2);
    expect(tables.swimlanes).toHaveLength(1);

    // 2. Create card with copy_fields & scheduled date
    const createRes = await callMcpJsonRpc(client, auth, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "create_card",
        arguments: {
          column: "Scripting",
          swimlane: "Insta Reels",
          title: "AI Desk Tour",
          scheduled_at: "2026-12-05T18:00:00Z",
          has_specific_time: true,
          copy_fields: [
            { field_key: "hook", label: "Hook", content: "Wait for the 1-cable trick" },
            { field_key: "hashtags", label: "Hashtags", content: "#desksetup #ai" },
          ],
        },
      },
    });
    const createdText = (
      (createRes.body.result as { content: Array<{ text: string }> }).content[0].text
    );
    const createdCard = JSON.parse(createdText) as { id: string; copy_fields: unknown[] };
    expect(createdCard.copy_fields).toHaveLength(2);

    // 3. Move card to Ready to Post
    const moveRes = await callMcpJsonRpc(client, auth, {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "move_card",
        arguments: { card_id: createdCard.id, column: "Ready to Post" },
      },
    });
    const movedCard = JSON.parse(
      (moveRes.body.result as { content: Array<{ text: string }> }).content[0].text
    ) as { column_id: string };
    const readyCol = tables.columns.find((c) => c.name === "Ready to Post");
    expect(movedCard.column_id).toBe(readyCol?.id);
  });

  it("blocks write/admin actions for read-only agent tokens", async () => {
    const { client, groupId } = createMockSupabase();
    const readAuth: AuthenticatedAgent = {
      groupId,
      role: "read",
      agent: {
        id: "55555555-5555-4555-8555-555555555555",
        group_id: groupId,
        name: "Viewer Bot",
        token_prefix: "sk_kb_read00",
        role: "read",
        last_used_at: null,
        revoked_at: null,
        created_by: null,
        created_at: "2026-12-01T00:00:00Z",
      },
    };

    const res = await callMcpJsonRpc(client, readAuth, {
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: { name: "create_column", arguments: { name: "Unauthorized" } },
    });
    const toolRes = res.body.result as { isError?: boolean; content: Array<{ text: string }> };
    expect(toolRes.isError).toBe(true);
    expect(toolRes.content[0].text).toContain("needs admin role");
  });

  it("rejects duplicate board names (case-insensitive) within the same group", async () => {
    const { client, groupId, boardId } = createMockSupabase();
    await expect(
      assertUniqueBoardName(client, groupId, "  content pipeline ")
    ).rejects.toThrow("already exists");

    await expect(
      assertUniqueBoardName(client, groupId, "Content Pipeline", boardId)
    ).resolves.toBe("Content Pipeline");

    await expect(
      assertUniqueBoardName(client, groupId, "Sponsor Pipeline")
    ).resolves.toBe("Sponsor Pipeline");
  });

  it("rejects duplicate column, swimlane, and label names (case-insensitive)", async () => {
    const { client, groupId, boardId } = createMockSupabase();
    const actor = { kind: "user" as const, userId: "33333333-3333-4333-8333-333333333333", displayName: "Owner" };

    const col1 = await createColumn(client, groupId, actor, { boardId, name: "DOG" });
    await createColumn(client, groupId, actor, { boardId, name: "CAT" });

    await expect(
      createColumn(client, groupId, actor, { boardId, name: "  dog " })
    ).rejects.toThrow("already exists");

    await expect(
      updateColumn(client, groupId, col1.id, { name: "cat" })
    ).rejects.toThrow("already exists");

    await createSwimlane(client, groupId, actor, { boardId, name: "IG Reels" });
    await expect(
      createSwimlane(client, groupId, actor, { boardId, name: "ig reels" })
    ).rejects.toThrow("already exists");

    await createLabel(client, groupId, "YouTube", "#ef4444");
    await expect(createLabel(client, groupId, "youtube", "#ef4444")).rejects.toThrow(
      "already exists"
    );
  });

  it("supports categories, creating template cards, creating cards from templates, and saving cards as templates", async () => {
    const { client, groupId, boardId } = createMockSupabase();
    const actor = { kind: "user" as const, userId: "33333333-3333-4333-8333-333333333333", displayName: "Owner" };

    const col = await createColumn(client, groupId, actor, { boardId, name: "Scripting" });
    const sponsorCat = await createCategory(client, groupId, "Sponsorship", "#10b981");
    await expect(createCategory(client, groupId, "  sponsorship ", "#10b981")).rejects.toThrow(
      "already exists"
    );

    const tpl = await createCardTemplate(client, groupId, {
      boardId,
      name: "Sponsored Reel",
      defaultDescription: "Sponsor brief & disclosure notes",
      defaultCategoryIds: [sponsorCat.id],
      defaultCopyFields: [
        {
          field_key: "caption",
          label: "Caption",
          field_type: "multiline",
          char_limit: 2200,
          default_value: "Paid partnership CTA",
        },
      ],
      defaultChecklists: [{ title: "QA", items: ["Check #ad disclosure"] }],
    });

    await expect(
      createCardTemplate(client, groupId, { boardId, name: "sponsored reel" })
    ).rejects.toThrow("already exists");

    const card = await createCard(client, groupId, actor, {
      boardId,
      columnId: col.id,
      title: "BrandX IG Reel",
      templateId: tpl.id,
    });

    expect(card.description).toBe("Sponsor brief & disclosure notes");
    expect(card.categories.map((c) => c.name)).toEqual(["Sponsorship"]);
    expect(card.copy_fields).toHaveLength(1);
    expect(card.copy_fields[0].content).toBe("Paid partnership CTA");
    expect(card.checklists).toHaveLength(1);
    expect(card.checklists[0].items.map((i) => i.text)).toEqual(["Check #ad disclosure"]);

    const filtered = await searchCards(client, groupId, { boardId, category: "sponsorship" });
    expect(filtered.map((c) => c.id)).toEqual([card.id]);

    const savedTpl = await saveCardAsTemplate(client, groupId, card.id, "Saved BrandX Blueprint");
    expect(savedTpl.name).toBe("Saved BrandX Blueprint");
    expect(savedTpl.default_description).toBe("Sponsor brief & disclosure notes");
    expect(savedTpl.default_category_ids).toEqual([sponsorCat.id]);
    expect(savedTpl.default_checklists).toEqual([
      { title: "QA", items: ["Check #ad disclosure"] },
    ]);
  });

  it("normalizes Telegram bot usernames, skips invalid localhost button URLs, and notifies shared group chats", async () => {
    expect(isValidTelegramButtonUrl("http://localhost:3000/boards/123")).toBe(false);
    expect(isValidTelegramButtonUrl("https://127.0.0.1:3000/boards/123")).toBe(false);
    expect(isValidTelegramButtonUrl("https://simple-kanban.vercel.app/boards/123")).toBe(true);

    const prevToken = process.env.TELEGRAM_BOT_TOKEN;
    const prevUsername = process.env.TELEGRAM_BOT_USERNAME;
    const prevAppUrl = process.env.NEXT_PUBLIC_APP_URL;
    const prevFetch = globalThis.fetch;

    const sentPayloads: Array<Record<string, unknown>> = [];
    process.env.TELEGRAM_BOT_TOKEN = "123456:TEST_TOKEN";
    process.env.TELEGRAM_BOT_USERNAME = "@yt_kanban_alerts_bot";
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    globalThis.fetch = vi.fn(async (_url, init) => {
      sentPayloads.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    try {
      expect(getNormalizedBotUsername()).toBe("yt_kanban_alerts_bot");
      const { client, groupId, boardId } = createMockSupabase();
      await client
        .from("groups")
        .update({ telegram_group_chat_id: "-100123456789" })
        .eq("id", groupId);

      // Should still notify the shared group Telegram chat even when no personal DM recipients exist
      await dispatchNotifications({
        groupId,
        recipientUserIds: [],
        type: "moved",
        title: "Moved to Editing: BrandX Reel",
        body: "Matt moved BrandX Reel to Editing.",
        actionPath: "/boards/b1?card=c1",
        db: client,
      });

      expect(sentPayloads).toHaveLength(1);
      expect(sentPayloads[0].chat_id).toBe("-100123456789");
      expect(sentPayloads[0].reply_markup).toBeUndefined();

      expect(normalizeTelegramUsername("  @priyanshi_ig ")).toBe("priyanshi_ig");
      expect(normalizeTelegramUsername("   ")).toBeNull();

      // Explicit group @mentions: prefers telegram_username, falls back to tg://user?id= then bold display name
      const formatted = buildGroupTelegramMessages({
        title: "Assigned: Demo <1>",
        body: "fallback",
        groupBodyTemplate: 'Matt assigned {{mentions}} to "Demo <1>".',
        mentionProfiles: [
          { display_name: "Priyanshi", telegram_chat_id: "987654321", telegram_username: "@priyanshi_ig" },
          { display_name: "Camera", telegram_chat_id: "555444333", telegram_username: null },
          { display_name: "Editor", telegram_chat_id: null, telegram_username: null },
        ],
      });
      expect(formatted.html).toContain("@priyanshi_ig");
      expect(formatted.html).toContain('<a href="tg://user?id=555444333">@Camera</a>');
      expect(formatted.html).toContain("<b>@Editor</b>");
      expect(formatted.html).toContain("&lt;1&gt;");
      expect(formatted.fallbackHtml).not.toContain("tg://user?id=");

      // End-to-end card assignment: personal DM uses "you", group @mentions stored telegram_username
      sentPayloads.length = 0;
      const col = await createColumn(client, groupId, {
        kind: "user",
        userId: "33333333-3333-4333-8333-333333333333",
        displayName: "Matt",
      }, { boardId, name: "Needs Review" });
      const card = await createCard(
        client,
        groupId,
        { kind: "user", userId: "33333333-3333-4333-8333-333333333333", displayName: "Matt" },
        { boardId, columnId: col.id, title: "BrandX Reel" }
      );
      sentPayloads.length = 0;

      await updateCard(
        client,
        groupId,
        { kind: "user", userId: "33333333-3333-4333-8333-333333333333", displayName: "Matt" },
        card.id,
        { assigneeIds: ["66666666-6666-4666-8666-666666666666"] }
      );

      expect(sentPayloads).toHaveLength(2);
      const dmPayload = sentPayloads.find((p) => p.chat_id === "987654321");
      const groupPayload = sentPayloads.find((p) => p.chat_id === "-100123456789");
      expect(dmPayload?.text).toContain('Matt assigned you to "BrandX Reel".');
      expect(groupPayload?.text).toContain('Matt assigned @priyanshi_ig to "BrandX Reel".');
    } finally {
      process.env.TELEGRAM_BOT_TOKEN = prevToken;
      process.env.TELEGRAM_BOT_USERNAME = prevUsername;
      process.env.NEXT_PUBLIC_APP_URL = prevAppUrl;
      globalThis.fetch = prevFetch;
    }
  });

  it("deletes labels and categories, scrubs template defaults, and enforces MCP admin role", async () => {
    const { client, tables, groupId, boardId } = createMockSupabase();
    const labelA = await createLabel(client, groupId, "IG Reel", "#6366f1");
    const labelB = await createLabel(client, groupId, "YT Short", "#ef4444");
    const catA = await createCategory(client, groupId, "Sponsorship", "#10b981");

    const tpl = await createCardTemplate(client, groupId, {
      boardId,
      name: "Promo Blueprint",
      defaultLabelIds: [labelA.id, labelB.id],
      defaultCategoryIds: [catA.id],
    });

    await deleteLabel(client, groupId, labelA.id);
    expect(tables.labels.map((l) => l.id)).toEqual([labelB.id]);

    const refreshedTpl = tables.card_templates.find((t) => t.id === tpl.id);
    expect(refreshedTpl?.default_label_ids).toEqual([labelB.id]);

    await expect(deleteLabel(client, groupId, labelA.id)).rejects.toThrow("not found");
    await expect(
      deleteLabel(client, "99999999-9999-4999-8999-999999999999", labelB.id)
    ).rejects.toThrow("not found");

    const readAuth: AuthenticatedAgent = {
      groupId,
      role: "read",
      agent: {
        id: "55555555-5555-4555-8555-555555555555",
        group_id: groupId,
        name: "Viewer Bot",
        token_prefix: "sk_kb_read00",
        role: "read",
        last_used_at: null,
        revoked_at: null,
        created_by: null,
        created_at: "2026-12-01T00:00:00Z",
      },
    };
    const deniedRes = await callMcpJsonRpc(client, readAuth, {
      jsonrpc: "2.0",
      id: 21,
      method: "tools/call",
      params: { name: "delete_label", arguments: { label_id: labelB.id } },
    });
    expect((deniedRes.body.result as { isError?: boolean }).isError).toBe(true);
    expect(tables.labels).toHaveLength(1);

    const adminAuth: AuthenticatedAgent = {
      ...readAuth,
      role: "admin",
      agent: { ...readAuth.agent, role: "admin" },
    };
    await callMcpJsonRpc(client, adminAuth, {
      jsonrpc: "2.0",
      id: 22,
      method: "tools/call",
      params: { name: "delete_label", arguments: { label_id: labelB.id } },
    });
    expect(tables.labels).toHaveLength(0);

    await deleteCategory(client, groupId, catA.id);
    expect(tables.categories).toHaveLength(0);
    expect(refreshedTpl?.default_category_ids).toEqual([]);
  });

  it("moves tickets across boards cleanly and computes deterministic/custom user card colors", async () => {
    const { client, tables, groupId, boardId } = createMockSupabase();
    const actor = {
      kind: "user" as const,
      userId: "33333333-3333-4333-8333-333333333333",
      displayName: "Owner",
    };

    const secondBoardId = "77777777-7777-4777-8777-777777777777";
    tables.boards.push({
      id: secondBoardId,
      group_id: groupId,
      name: "Sponsor Pipeline",
      description: "",
      calendar_ics_token: "ics-token-2",
      is_archived: false,
      position: 2000,
      created_at: "2026-12-01T00:00:00Z",
    });

    const sourceCol = await createColumn(client, groupId, actor, { boardId, name: "Ideas" });
    const sourceLane = await createSwimlane(client, groupId, actor, { boardId, name: "Reels" });
    const card = await createCard(client, groupId, actor, {
      boardId,
      columnId: sourceCol.id,
      swimlaneId: sourceLane.id,
      title: "BrandX Deal",
    });

    // Target board with zero columns should fail with clear guidance
    await expect(
      moveCard(client, groupId, actor, card.id, { boardId: secondBoardId })
    ).rejects.toThrow("no columns yet");

    const destCol = await createColumn(client, groupId, actor, {
      boardId: secondBoardId,
      name: "Inbound",
    });

    const moved = await moveCard(client, groupId, actor, card.id, {
      boardId: secondBoardId,
    });
    expect(moved.board_id).toBe(secondBoardId);
    expect(moved.column_id).toBe(destCol.id);
    expect(moved.swimlane_id).toBeNull();

    // User card tint colors: deterministic auto color + custom override support
    const autoColor = getUserCardColor({
      id: "33333333-3333-4333-8333-333333333333",
      notification_prefs: {
        in_app: true,
        telegram: true,
        email_on_assign: true,
        email_on_mention: true,
        daily_digest: false,
      },
    });
    expect(USER_COLOR_PALETTE).toContain(autoColor);

    const customColor = getUserCardColor({
      id: "33333333-3333-4333-8333-333333333333",
      notification_prefs: {
        in_app: true,
        telegram: true,
        email_on_assign: true,
        email_on_mention: true,
        daily_digest: false,
        card_color: "#ec4899",
      },
    });
    expect(customColor).toBe("#ec4899");
    expect(getCardTintStyle([])).toBeUndefined();
    expect(
      getCardTintStyle([
        {
          id: "33333333-3333-4333-8333-333333333333",
          notification_prefs: {
            in_app: true,
            telegram: true,
            email_on_assign: true,
            email_on_mention: true,
            daily_digest: false,
            card_color: "#ec4899",
          },
        },
      ])?.borderLeftColor
    ).toBe("#ec4899");
  });

  it("defines CSS theme rules and neobrutalism tokens for every day/night preset in THEME_PRESETS", () => {
    const css = fs.readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");
    const darkPresets = THEME_PRESETS.filter((p) => p.mode === "dark");
    const lightPresets = THEME_PRESETS.filter((p) => p.mode === "light");
    expect(darkPresets.length).toBeGreaterThanOrEqual(5);
    expect(lightPresets.length).toBeGreaterThanOrEqual(4);

    for (const preset of THEME_PRESETS) {
      expect(css).toContain(`[data-theme="${preset.id}"]`);
    }
    expect(css).toContain("--shadow:");
    expect(css).toContain("--radius-base:");
    expect(css).toContain(".nb-card");
    expect(css).toContain(".nb-btn");

    expect(getEffectiveThemeMode(DEFAULT_LIGHT_THEME_ID)).toBe("light");
    expect(getEffectiveThemeMode(DEFAULT_DARK_THEME_ID)).toBe("dark");
    expect(getPreferredThemeForMode("light")).toBe(DEFAULT_LIGHT_THEME_ID);
    expect(getPreferredThemeForMode("dark")).toBe(DEFAULT_DARK_THEME_ID);
    expect(getContrastTextColor("#ffdc58")).toBe("#000000");
    expect(getContrastTextColor("#1e2230")).toBe("#ffffff");
    expect(getContrastTextColor("#4f46e5")).toBe("#ffffff");
  });

  it("computes finished state and 7-day auto-archive countdown boundaries", () => {
    const now = new Date("2026-12-05T12:00:00Z");

    expect(
      isCardFinished({ completed_at: null }, { is_done_column: false })
    ).toBe(false);
    expect(
      isCardFinished({ completed_at: null }, { is_done_column: true })
    ).toBe(true);
    expect(
      isCardFinished({ completed_at: "2026-12-05T10:00:00Z" }, { is_done_column: false })
    ).toBe(true);

    expect(getAutoArchiveInfo(null, now)).toBeNull();

    const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const info5d = getAutoArchiveInfo(twoDaysAgo, now);
    expect(info5d?.isExpired).toBe(false);
    expect(info5d?.daysRemaining).toBe(5);
    expect(info5d?.shortLabel).toBe("5d left");

    const sixDaysTwelveHoursAgo = new Date(
      now.getTime() - (6 * 24 + 12) * 60 * 60 * 1000
    ).toISOString();
    const info12h = getAutoArchiveInfo(sixDaysTwelveHoursAgo, now);
    expect(info12h?.isExpired).toBe(false);
    expect(info12h?.shortLabel).toBe("12h left");
    expect(isCardDueForAutoArchive({ is_archived: false, completed_at: sixDaysTwelveHoursAgo }, now)).toBe(
      false
    );

    const exactSevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const infoExpired = getAutoArchiveInfo(exactSevenDaysAgo, now);
    expect(infoExpired?.isExpired).toBe(true);
    expect(isCardDueForAutoArchive({ is_archived: false, completed_at: exactSevenDaysAgo }, now)).toBe(
      true
    );
    expect(isCardDueForAutoArchive({ is_archived: true, completed_at: exactSevenDaysAgo }, now)).toBe(
      false
    );
  });

  it("tracks completion timestamps, auto-archives after 7 days, restores without immediate re-archive, and cleans up deleted cards", async () => {
    const { client, tables, groupId, boardId, removedStoragePaths } = createMockSupabase();
    const actor = {
      kind: "user" as const,
      userId: "33333333-3333-4333-8333-333333333333",
      displayName: "Owner",
    };

    const editingCol = await createColumn(client, groupId, actor, {
      boardId,
      name: "Editing",
      isDoneColumn: false,
    });
    const publishedCol = await createColumn(client, groupId, actor, {
      boardId,
      name: "Published",
      isDoneColumn: true,
    });

    // 1. Card created in active column has no completed_at; moving to Done sets it; moving back clears it
    const activeCard = await createCard(client, groupId, actor, {
      boardId,
      columnId: editingCol.id,
      title: "Reel in Progress",
    });
    expect(activeCard.completed_at).toBeNull();

    const movedToDone = await moveCard(client, groupId, actor, activeCard.id, {
      columnId: publishedCol.id,
    });
    expect(movedToDone.completed_at).not.toBeNull();

    const reopenedByMove = await moveCard(client, groupId, actor, activeCard.id, {
      columnId: editingCol.id,
    });
    expect(reopenedByMove.completed_at).toBeNull();

    // 2. Card finished manually in an active column sets completed_at and can be reopened
    const finishedInEditing = await updateCard(client, groupId, actor, activeCard.id, {
      isCompleted: true,
    });
    expect(finishedInEditing.completed_at).not.toBeNull();

    const reopenedExplicitly = await updateCard(client, groupId, actor, activeCard.id, {
      isCompleted: false,
    });
    expect(reopenedExplicitly.completed_at).toBeNull();

    // 3. Toggling a column's isDoneColumn backfills completed_at on active cards in that column
    const readyCol = await createColumn(client, groupId, actor, {
      boardId,
      name: "Ready",
      isDoneColumn: false,
    });
    const readyCard = await createCard(client, groupId, actor, {
      boardId,
      columnId: readyCol.id,
      title: "Ready Card",
    });
    expect(readyCard.completed_at).toBeNull();

    await updateColumn(client, groupId, readyCol.id, { isDoneColumn: true });
    expect(tables.cards.find((c) => c.id === readyCard.id)?.completed_at).not.toBeNull();

    await updateColumn(client, groupId, readyCol.id, { isDoneColumn: false });
    expect(tables.cards.find((c) => c.id === readyCard.id)?.completed_at).toBeNull();

    // 4. 7-day auto-archive sweeps expired finished cards while keeping recent finished cards active
    const recentDoneCard = await createCard(client, groupId, actor, {
      boardId,
      columnId: publishedCol.id,
      title: "Published 2 Days Ago",
    });
    const twoDaysAgoIso = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const recentRow = tables.cards.find((c) => c.id === recentDoneCard.id)!;
    recentRow.completed_at = twoDaysAgoIso;

    const oldDoneCard = await createCard(client, groupId, actor, {
      boardId,
      columnId: publishedCol.id,
      title: "Published 8 Days Ago",
    });
    const eightDaysAgoIso = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    const oldRow = tables.cards.find((c) => c.id === oldDoneCard.id)!;
    oldRow.completed_at = eightDaysAgoIso;

    // searchCards (active view) automatically sweeps expired finished cards
    const activeSearch = await searchCards(client, groupId, { boardId });
    expect(activeSearch.map((c) => c.id)).toContain(recentDoneCard.id);
    expect(activeSearch.map((c) => c.id)).not.toContain(oldDoneCard.id);

    const archivedOldRow = tables.cards.find((c) => c.id === oldDoneCard.id)!;
    expect(archivedOldRow.is_archived).toBe(true);
    expect(archivedOldRow.archived_at).not.toBeNull();

    const archiveSearch = await searchCards(client, groupId, { boardId, includeArchived: true });
    expect(archiveSearch.map((c) => c.id)).toContain(oldDoneCard.id);

    // 5. Restoring an expired card back to a Done column resets its 7-day timer so it does not re-archive immediately
    const restoredToDone = await restoreCard(client, groupId, actor, oldDoneCard.id, {
      columnId: publishedCol.id,
    });
    expect(restoredToDone.is_archived).toBe(false);
    expect(restoredToDone.archived_at).toBeNull();
    expect(restoredToDone.completed_at).not.toBe(eightDaysAgoIso);
    expect(
      isCardDueForAutoArchive({
        is_archived: restoredToDone.is_archived,
        completed_at: restoredToDone.completed_at,
      })
    ).toBe(false);

    // Restoring to an active column clears completed_at
    const bulkRes = await archiveFinishedCards(client, groupId, actor, {
      boardId,
      columnId: publishedCol.id,
    });
    expect(bulkRes.archivedCount).toBe(2);

    const restoredToEditing = await restoreCard(client, groupId, actor, oldDoneCard.id, {
      columnId: editingCol.id,
    });
    expect(restoredToEditing.is_archived).toBe(false);
    expect(restoredToEditing.completed_at).toBeNull();

    // 6. Global cron auto-archive sweep works and permanent delete cleans up attachments
    const globalCard = await createCard(client, groupId, actor, {
      boardId,
      columnId: publishedCol.id,
      title: "Global Sweep Card",
    });
    tables.cards.find((c) => c.id === globalCard.id)!.completed_at = eightDaysAgoIso;
    const globalSwept = await autoArchiveExpiredCardsGlobal(client);
    expect(globalSwept).toBe(1);
    expect(tables.cards.find((c) => c.id === globalCard.id)?.is_archived).toBe(true);

    // No-op group sweep returns 0 when nothing else is expired
    const noopSweep = await autoArchiveExpiredCardsForGroup(client, groupId, boardId);
    expect(noopSweep.archivedCount).toBe(0);

    // Permanent delete removes attachment storage paths and card row
    tables.card_attachments.push({
      id: "99999999-9999-4999-8999-999999999991",
      card_id: globalCard.id,
      storage_path: `${groupId}/${globalCard.id}/thumb.png`,
      file_name: "thumb.png",
      mime_type: "image/png",
      size_bytes: 1234,
      uploaded_by: actor.userId,
      created_at: new Date().toISOString(),
    });
    await deleteCardPermanently(client, groupId, actor, globalCard.id);
    expect(removedStoragePaths).toEqual([`${groupId}/${globalCard.id}/thumb.png`]);
    expect(tables.cards.find((c) => c.id === globalCard.id)).toBeUndefined();

    // 7. MCP tools support is_completed and include_archived
    const mcpAuth: AuthenticatedAgent = {
      groupId,
      role: "admin",
      agent: {
        id: "44444444-4444-4444-8444-444444444444",
        group_id: groupId,
        name: "GPT 6.2",
        token_prefix: "sk_kb_test12",
        role: "admin",
        last_used_at: null,
        revoked_at: null,
        created_by: null,
        created_at: "2026-12-01T00:00:00Z",
      },
    };
    const mcpCreateRes = await callMcpJsonRpc(client, mcpAuth, {
      jsonrpc: "2.0",
      id: 99,
      method: "tools/call",
      params: {
        name: "create_card",
        arguments: {
          column: "Editing",
          title: "MCP Finished Ticket",
          is_completed: true,
        },
      },
    });
    const mcpCard = JSON.parse(
      (mcpCreateRes.body.result as { content: Array<{ text: string }> }).content[0].text
    ) as { id: string; completed_at: string | null };
    expect(mcpCard.completed_at).not.toBeNull();

    const mcpUpdateRes = await callMcpJsonRpc(client, mcpAuth, {
      jsonrpc: "2.0",
      id: 100,
      method: "tools/call",
      params: {
        name: "update_card",
        arguments: {
          card_id: mcpCard.id,
          is_completed: false,
        },
      },
    });
    const mcpReopened = JSON.parse(
      (mcpUpdateRes.body.result as { content: Array<{ text: string }> }).content[0].text
    ) as { completed_at: string | null };
    expect(mcpReopened.completed_at).toBeNull();
  });

  it("serializes concurrent per-card mutations without dropping or reordering writes", async () => {
    const cardId = "card-queue-test-1";
    const events: string[] = [];
    const pendingCounts: number[] = [];

    const p1 = enqueueCardMutation(
      cardId,
      async () => {
        events.push("t1:start");
        await new Promise((r) => setTimeout(r, 25));
        events.push("t1:end");
        return "one";
      },
      (n) => pendingCounts.push(n)
    );

    const p2 = enqueueCardMutation(
      cardId,
      async () => {
        events.push("t2:start");
        await new Promise((r) => setTimeout(r, 5));
        events.push("t2:end");
        throw new Error("simulated failure");
      },
      (n) => pendingCounts.push(n)
    );

    const p3 = enqueueCardMutation(
      cardId,
      async () => {
        events.push("t3:start");
        events.push("t3:end");
        return "three";
      },
      (n) => pendingCounts.push(n)
    );

    const [r1, r2, r3] = await Promise.allSettled([p1, p2, p3]);
    await waitForCardQueueIdle(cardId);

    expect(r1).toEqual({ status: "fulfilled", value: "one" });
    expect(r2.status).toBe("rejected");
    expect(r3).toEqual({ status: "fulfilled", value: "three" });
    expect(events).toEqual([
      "t1:start",
      "t1:end",
      "t2:start",
      "t2:end",
      "t3:start",
      "t3:end",
    ]);
    expect(pendingCounts[0]).toBe(1);
    expect(pendingCounts[1]).toBe(2);
    expect(pendingCounts[2]).toBe(3);
    expect(pendingCounts[pendingCounts.length - 1]).toBe(0);
  });

  it("computes net card session changes, cancels net-zero toggles, and supports lazy hydration", async () => {
    const { client, tables, groupId, boardId } = createMockSupabase();
    const actor = {
      kind: "user" as const,
      userId: "33333333-3333-4333-8333-333333333333",
      displayName: "Studio Owner",
    };

    const colScripting = await createColumn(client, groupId, actor, { boardId, name: "Scripting" });
    const colReady = await createColumn(client, groupId, actor, { boardId, name: "Ready to Post" });
    const baseCard = await createCard(client, groupId, actor, {
      boardId,
      columnId: colScripting.id,
      title: "Workflow Video",
      checklists: [{ title: "QA", items: ["Check audio", "Verify caption"] }],
    });

    const cols = tables.columns as unknown as Parameters<typeof createCardSessionSnapshot>[1];
    const snapshot = createCardSessionSnapshot(baseCard, cols, []);

    // Net-zero changes produce empty diff
    const noNetChanges = computeCardSessionChanges(snapshot, baseCard, {
      columns: cols,
      swimlanes: [],
    });
    expect(hasCardSessionChanges(noNetChanges)).toBe(false);

    // Multi-action changes produce consolidated diff
    const priyanshiProfile = tables.profiles[1] as unknown as typeof baseCard.assignees[number];
    const editedCard = {
      ...baseCard,
      column_id: colReady.id,
      priority: "urgent" as const,
      assignees: [priyanshiProfile],
      checklists: baseCard.checklists.map((cl) => ({
        ...cl,
        items: cl.items.map((it, idx) => (idx === 0 ? { ...it, is_completed: true } : it)),
      })),
      comments: [
        {
          id: "comment-new-1",
          card_id: baseCard.id,
          author_user_id: actor.userId,
          author_agent_id: null,
          body: "Ready for @Priyanshi!",
          created_at: new Date().toISOString(),
        },
      ],
    };

    const changes = computeCardSessionChanges(snapshot, editedCard, {
      columns: cols,
      swimlanes: [],
    });
    expect(hasCardSessionChanges(changes)).toBe(true);
    expect(changes.addedAssigneeIds).toEqual(["66666666-6666-4666-8666-666666666666"]);
    expect(changes.columnChange).toEqual({
      fromName: "Scripting",
      toName: "Ready to Post",
      toIsDone: false,
    });
    expect(changes.priorityChange).toEqual({ from: "medium", to: "urgent" });
    expect(changes.completedChecklistItems).toEqual(["Check audio"]);
    expect(changes.addedComments).toEqual(["Ready for @Priyanshi!"]);

    // Lazy hydration rebase (e.g. Group Calendar) keeps top-level edits while seeding hydrated checklists
    const calendarSkeleton = { ...baseCard, checklists: [], comments: [] };
    const calSnapshot = createCardSessionSnapshot(calendarSkeleton, cols, []);
    rebaseHydratedCollectionsInSnapshot(calSnapshot, baseCard);
    const calAfterAssignOnly = computeCardSessionChanges(
      calSnapshot,
      { ...baseCard, assignees: [priyanshiProfile] },
      { columns: cols, swimlanes: [] }
    );
    expect(calAfterAssignOnly.addedAssigneeIds).toEqual(["66666666-6666-4666-8666-666666666666"]);
    expect(calAfterAssignOnly.addedChecklistTitles).toBeUndefined();
    expect(calAfterAssignOnly.addedChecklistItems).toBeUndefined();
  });

  it("suppresses per-action notifications while ticket is open and sends one batched notification on close", async () => {
    const prevToken = process.env.TELEGRAM_BOT_TOKEN;
    const prevAppUrl = process.env.NEXT_PUBLIC_APP_URL;
    const prevFetch = globalThis.fetch;

    const sentPayloads: Array<Record<string, unknown>> = [];
    process.env.TELEGRAM_BOT_TOKEN = "123456:TEST_TOKEN";
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    globalThis.fetch = vi.fn(async (_url, init) => {
      sentPayloads.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    try {
      const { client, tables, groupId, boardId } = createMockSupabase();
      const priyanshiId = "66666666-6666-4666-8666-666666666666";
      const priyanshiProfile = tables.profiles.find((p) => p.id === priyanshiId)!;
      tables.group_members.push({
        group_id: groupId,
        user_id: priyanshiId,
        role: "member",
        joined_at: "2026-12-01T00:00:00Z",
        profile: priyanshiProfile,
      });
      await client
        .from("groups")
        .update({ telegram_group_chat_id: "-100123456789" })
        .eq("id", groupId);

      const actor = {
        kind: "user" as const,
        userId: "33333333-3333-4333-8333-333333333333",
        displayName: "Matt",
      };

      const colScripting = await createColumn(client, groupId, actor, { boardId, name: "Scripting" });
      const colReady = await createColumn(client, groupId, actor, { boardId, name: "Ready to Post" });

      const initialCard = await createCard(client, groupId, actor, {
        boardId,
        columnId: colScripting.id,
        title: "Batch Test Reel",
      });
      const cl = await addChecklist(client, groupId, initialCard.id, "Publish QA");
      const item1 = await addChecklistItem(client, groupId, cl.id, "Export 9:16");
      const openedCard = await (
        await import("@/lib/services/card-service")
      ).getCardFull(client, groupId, initialCard.id);

      const cols = tables.columns as unknown as Parameters<typeof createCardSessionSnapshot>[1];
      const snapshot = createCardSessionSnapshot(openedCard, cols, []);

      tables.notifications.length = 0;
      sentPayloads.length = 0;

      // Perform multiple actions inside the open ticket with notify=false
      await updateCard(
        client,
        groupId,
        actor,
        openedCard.id,
        { assigneeIds: [priyanshiId] },
        { notify: false }
      );
      await toggleChecklistItem(client, groupId, actor, item1.id, true);
      await updateCard(
        client,
        groupId,
        actor,
        openedCard.id,
        { columnId: colReady.id, priority: "urgent" },
        { notify: false }
      );
      await addCardComment(client, groupId, actor, openedCard.id, "Ready to upload!", {
        notify: false,
      });

      // Zero notifications while the ticket remains open
      expect(tables.notifications).toHaveLength(0);
      expect(sentPayloads).toHaveLength(0);

      // Simulate closing the ticket -> compute diff and flush 1 batched notification
      const finalCard = await (
        await import("@/lib/services/card-service")
      ).getCardFull(client, groupId, initialCard.id);
      const changes = computeCardSessionChanges(snapshot, finalCard, {
        columns: cols,
        swimlanes: [],
      });

      const flushRes = await dispatchCardBatchNotification(
        client,
        groupId,
        actor,
        openedCard.id,
        changes
      );
      expect(flushRes.sent).toBe(true);

      // Exactly 1 in-app notification for Priyanshi (and 0 for Matt)
      expect(tables.notifications).toHaveLength(1);
      expect(tables.notifications[0].user_id).toBe(priyanshiId);
      expect(tables.notifications[0].title).toBe("Updated: Batch Test Reel");
      expect(String(tables.notifications[0].body)).toContain("Assigned to you");
      expect(String(tables.notifications[0].body)).toContain("Moved to Ready to Post");
      expect(String(tables.notifications[0].body)).toContain("Priority set to Urgent");
      expect(String(tables.notifications[0].body)).toContain("Checked 1 item: Export 9:16");
      expect(String(tables.notifications[0].body)).toContain('Commented: "Ready to upload!"');

      // Exactly 1 DM + 1 shared Telegram group message
      expect(sentPayloads).toHaveLength(2);
      const dm = sentPayloads.find((p) => p.chat_id === "987654321");
      const groupMsg = sentPayloads.find((p) => p.chat_id === "-100123456789");
      expect(String(dm?.text)).toContain("Updated: Batch Test Reel");
      expect(String(dm?.text)).toContain("Assigned to you");
      expect(String(groupMsg?.text)).toContain("Assigned to @priyanshi_ig");
      expect(String(groupMsg?.text)).toContain("Moved to Ready to Post");

      // Empty/net-zero changes on close send nothing
      tables.notifications.length = 0;
      sentPayloads.length = 0;
      const noopFlush = await dispatchCardBatchNotification(client, groupId, actor, openedCard.id, {});
      expect(noopFlush.sent).toBe(false);
      expect(tables.notifications).toHaveLength(0);
      expect(sentPayloads).toHaveLength(0);

      // Single-action session on close uses crisp single-event format
      const singleRes = await dispatchCardBatchNotification(client, groupId, actor, openedCard.id, {
        addedAssigneeIds: [priyanshiId],
      });
      expect(singleRes.sent).toBe(true);
      expect(tables.notifications).toHaveLength(1);
      expect(tables.notifications[0].title).toBe("Assigned: Batch Test Reel");
      expect(tables.notifications[0].body).toBe('Matt assigned you to "Batch Test Reel".');
    } finally {
      process.env.TELEGRAM_BOT_TOKEN = prevToken;
      process.env.NEXT_PUBLIC_APP_URL = prevAppUrl;
      globalThis.fetch = prevFetch;
    }
  });

  it("parses markdown/raw hosted image links, detects portrait vs landscape, and supports per-card preview visibility", async () => {
    const anilistSample =
      "[bx198409-EiWJXfYnvfu4.png (230×337)](https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/bx198409-EiWJXfYnvfu4.png)";
    const parsedPortrait = parseHostedImageInput(anilistSample);
    expect(parsedPortrait).toEqual({
      url: "https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/bx198409-EiWJXfYnvfu4.png",
      label: "bx198409-EiWJXfYnvfu4.png (230×337)",
      width: 230,
      height: 337,
      orientation: "portrait",
    });

    const parsedLandscape = parseHostedImageInput(
      "![hero (1280x720)](https://cdn.example.com/hero.jpg)"
    );
    expect(parsedLandscape?.width).toBe(1280);
    expect(parsedLandscape?.height).toBe(720);
    expect(parsedLandscape?.orientation).toBe("landscape");

    const parsedRaw = parseHostedImageInput("https://cdn.example.com/poster.webp");
    expect(parsedRaw?.url).toBe("https://cdn.example.com/poster.webp");
    expect(parsedRaw?.orientation).toBeNull();

    expect(parseHostedImageInput("javascript:alert(1)")).toBeNull();
    expect(parseHostedImageInput("not a url")).toBeNull();
    expect(detectImageOrientation(400, 400)).toBe("square");

    const resolvedHosted = resolveCardCover({
      attachments: [
        {
          id: "att-1",
          card_id: "card-1",
          storage_path: "g/c/img.png",
          file_name: "img.png",
          mime_type: "image/png",
          size_bytes: 100,
          uploaded_by: null,
          created_at: new Date().toISOString(),
          signed_url: "https://signed.example.com/img.png",
        },
      ],
      coverAttachmentId: null,
      coverImageUrl: parsedPortrait?.url ?? null,
      coverImageWidth: parsedPortrait?.width ?? null,
      coverImageHeight: parsedPortrait?.height ?? null,
    });
    expect(resolvedHosted.source).toBe("hosted");
    expect(resolvedHosted.orientation).toBe("portrait");
    expect(resolvedHosted.url).toBe(parsedPortrait?.url);

    // Migration + Calendar view isolation assertions
    const migrationSql = fs.readFileSync(
      path.join(process.cwd(), "supabase/migrations/0007_hosted_image_cover_preview.sql"),
      "utf8"
    );
    expect(migrationSql).toContain("cover_image_url");
    expect(migrationSql).toContain("show_cover_preview");

    const calendarViewSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/calendar/calendar-view.tsx"),
      "utf8"
    );
    expect(calendarViewSrc).not.toContain("cover_url");
    expect(calendarViewSrc).not.toContain("cover_image_url");

    // Persistence in createCard / updateCard
    const { client, groupId, boardId } = createMockSupabase();
    const actor = {
      kind: "user" as const,
      userId: "33333333-3333-4333-8333-333333333333",
      displayName: "Owner",
    };
    const col = await createColumn(client, groupId, actor, { boardId, name: "Ideas" });

    const created = await createCard(client, groupId, actor, {
      boardId,
      columnId: col.id,
      title: "Anime Poster Card",
      coverImageUrl: anilistSample,
      showCoverPreview: true,
    });

    expect(created.cover_image_url).toBe(
      "https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/bx198409-EiWJXfYnvfu4.png"
    );
    expect(created.cover_image_width).toBe(230);
    expect(created.cover_image_height).toBe(337);
    expect(created.show_cover_preview).toBe(true);
    expect(created.cover_url).toBe(
      "https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/bx198409-EiWJXfYnvfu4.png"
    );

    const toggledOff = await updateCard(client, groupId, actor, created.id, {
      showCoverPreview: false,
    });
    expect(toggledOff.show_cover_preview).toBe(false);
    expect(toggledOff.cover_image_url).toBe(created.cover_image_url);

    const swappedLandscape = await updateCard(client, groupId, actor, created.id, {
      coverImageUrl: "[thumb (1920×1080)](https://cdn.example.com/thumb.png)",
      showCoverPreview: true,
    });
    expect(swappedLandscape.cover_image_url).toBe("https://cdn.example.com/thumb.png");
    expect(swappedLandscape.cover_image_width).toBe(1920);
    expect(swappedLandscape.cover_image_height).toBe(1080);
    expect(swappedLandscape.show_cover_preview).toBe(true);

    const cleared = await updateCard(client, groupId, actor, created.id, {
      coverImageUrl: null,
    });
    expect(cleared.cover_image_url).toBeNull();
    expect(cleared.cover_image_width).toBeNull();
    expect(cleared.cover_image_height).toBeNull();
    expect(cleared.cover_url).toBeNull();

    await expect(
      createCard(client, groupId, actor, {
        boardId,
        columnId: col.id,
        title: "Bad Image",
        coverImageUrl: "javascript:alert(1)",
      })
    ).rejects.toThrow(/Invalid hosted image URL/i);
  });

  it("formats scheduled date and time in the user's timezone for Telegram & in-app notifications", async () => {
    // 23:00 IST on Dec 18 is stored as 17:30 UTC on Dec 18
    const iso2300Ist = "2026-12-18T17:30:00.000Z";
    expect(formatScheduledBadge(iso2300Ist, true, "UTC")).toBe("Dec 18 · 5:30 PM");
    expect(formatScheduledBadge(iso2300Ist, true, "Asia/Kolkata")).toBe("Dec 18 · 11:00 PM");
    expect(formatScheduledBadge(iso2300Ist, true, "America/New_York")).toBe("Dec 18 · 12:30 PM");

    // Cross-midnight boundary: 2:00 AM IST on Dec 19 is 8:30 PM UTC on Dec 18
    const iso0200IstNextDay = "2026-12-18T20:30:00.000Z";
    expect(formatScheduledBadge(iso0200IstNextDay, true, "UTC")).toBe("Dec 18 · 8:30 PM");
    expect(formatScheduledBadge(iso0200IstNextDay, true, "Asia/Kolkata")).toBe("Dec 19 · 2:00 AM");

    // Date-only slot in UTC+13 (Pacific/Auckland)
    expect(formatScheduledBadge("2026-12-17T23:00:00.000Z", false, "Pacific/Auckland")).toBe(
      "Dec 18"
    );

    // Invalid timezone degrades safely without throwing
    expect(normalizeTimeZone("Mars/Olympus")).toBeNull();
    expect(normalizeTimeZone("  Asia/Kolkata ")).toBe("Asia/Kolkata");
    expect(() => formatScheduledBadge(iso2300Ist, true, "Mars/Olympus")).not.toThrow();

    // Schema preserves scheduleChange.timeZone
    const parsedFlush = cardSessionFlushSchema.safeParse({
      groupId: "11111111-1111-4111-8111-111111111111",
      changes: {
        scheduleChange: {
          scheduledAt: iso2300Ist,
          hasSpecificTime: true,
          timeZone: "Asia/Kolkata",
        },
      },
    });
    expect(parsedFlush.success).toBe(true);
    if (parsedFlush.success) {
      expect(parsedFlush.data.changes.scheduleChange?.timeZone).toBe("Asia/Kolkata");
    }

    const prevToken = process.env.TELEGRAM_BOT_TOKEN;
    const prevAppUrl = process.env.NEXT_PUBLIC_APP_URL;
    const prevFetch = globalThis.fetch;

    const sentPayloads: Array<Record<string, unknown>> = [];
    process.env.TELEGRAM_BOT_TOKEN = "123456:TEST_TOKEN";
    process.env.NEXT_PUBLIC_APP_URL = "https://simple-kanban.vercel.app";
    globalThis.fetch = vi.fn(async (_url, init) => {
      sentPayloads.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    try {
      const { client, tables, groupId, boardId } = createMockSupabase();
      const mattId = "33333333-3333-4333-8333-333333333333";
      const priyanshiId = "66666666-6666-4666-8666-666666666666";
      const priyanshiProfile = tables.profiles.find((p) => p.id === priyanshiId)!;
      tables.group_members.push({
        group_id: groupId,
        user_id: priyanshiId,
        role: "member",
        joined_at: "2026-12-01T00:00:00Z",
        profile: priyanshiProfile,
      });
      await client
        .from("groups")
        .update({ telegram_group_chat_id: "-100123456789" })
        .eq("id", groupId);

      const actor = {
        kind: "user" as const,
        userId: mattId,
        displayName: "Matt",
      };

      const colReady = await createColumn(client, groupId, actor, {
        boardId,
        name: "Ready to Schedule",
      });
      const card = await createCard(client, groupId, actor, {
        boardId,
        columnId: colReady.id,
        title: "A Livid Lady's Guide",
        assigneeIds: [mattId, priyanshiId],
      });

      const cols = tables.columns as unknown as Parameters<typeof createCardSessionSnapshot>[1];
      const snapshot = createCardSessionSnapshot(card, cols, []);

      // Equivalent instant in +00:00 vs .000Z format cancels out as net-zero change
      const sameInstantChanges = computeCardSessionChanges(
        {
          ...snapshot,
          scheduledAt: "2026-12-18T17:30:00+00:00",
          hasSpecificTime: true,
        },
        {
          ...card,
          scheduled_at: iso2300Ist,
          has_specific_time: true,
        },
        { columns: cols, swimlanes: [], timeZone: "Asia/Kolkata" }
      );
      expect(sameInstantChanges.scheduleChange).toBeUndefined();

      // Updating schedule to 23:00 IST sends Asia/Kolkata timezone with scheduleChange
      const changes = computeCardSessionChanges(
        snapshot,
        {
          ...card,
          scheduled_at: iso2300Ist,
          has_specific_time: true,
        },
        { columns: cols, swimlanes: [], timeZone: "Asia/Kolkata" }
      );
      expect(changes.scheduleChange).toEqual({
        scheduledAt: iso2300Ist,
        hasSpecificTime: true,
        timeZone: "Asia/Kolkata",
      });

      tables.notifications.length = 0;
      sentPayloads.length = 0;

      await dispatchCardBatchNotification(client, groupId, actor, card.id, changes);

      const dm = sentPayloads.find((p) => p.chat_id === "987654321");
      const groupMsg = sentPayloads.find((p) => p.chat_id === "-100123456789");
      expect(String(groupMsg?.text)).toContain("Scheduled for Dec 18 · 11:00 PM");
      expect(String(dm?.text)).toContain("Scheduled for Dec 18 · 11:00 PM");
      expect(String(tables.notifications[0].body)).toContain("Scheduled for Dec 18 · 11:00 PM");

      // Recipient with explicit personal timezone sees their own local time while group uses actor timezone
      (priyanshiProfile.notification_prefs as Record<string, unknown>).timezone =
        "America/New_York";
      tables.notifications.length = 0;
      sentPayloads.length = 0;

      await dispatchCardBatchNotification(client, groupId, actor, card.id, changes);
      const nyDm = sentPayloads.find((p) => p.chat_id === "987654321");
      const istGroup = sentPayloads.find((p) => p.chat_id === "-100123456789");
      expect(String(nyDm?.text)).toContain("Scheduled for Dec 18 · 12:30 PM");
      expect(String(tables.notifications[0].body)).toContain("Scheduled for Dec 18 · 12:30 PM");
      expect(String(istGroup?.text)).toContain("Scheduled for Dec 18 · 11:00 PM");

      // Fallback when scheduleChange omits timeZone: uses actor's saved profile timezone
      const mattMember = tables.group_members.find((m) => m.user_id === mattId)!;
      (
        (mattMember.profile as Record<string, unknown>).notification_prefs as Record<
          string,
          unknown
        >
      ).timezone = "Asia/Kolkata";
      sentPayloads.length = 0;

      await dispatchCardBatchNotification(client, groupId, actor, card.id, {
        scheduleChange: { scheduledAt: iso2300Ist, hasSpecificTime: true },
      });
      const fallbackGroup = sentPayloads.find((p) => p.chat_id === "-100123456789");
      expect(String(fallbackGroup?.text)).toContain("Scheduled for Dec 18 · 11:00 PM");
    } finally {
      process.env.TELEGRAM_BOT_TOKEN = prevToken;
      process.env.NEXT_PUBLIC_APP_URL = prevAppUrl;
      globalThis.fetch = prevFetch;
    }
  });

  it("reorders board columns via drag IDs and persists spaced column positions", async () => {
    const { client, tables, groupId, boardId } = createMockSupabase();
    const actor = {
      kind: "user" as const,
      userId: "33333333-3333-4333-8333-333333333333",
      displayName: "Owner",
    };

    const waiting = await createColumn(client, groupId, actor, { boardId, name: "Waiting on Assets" });
    const ready = await createColumn(client, groupId, actor, { boardId, name: "Ready to Schedule" });
    const scheduled = await createColumn(client, groupId, actor, { boardId, name: "Scheduled" });
    const published = await createColumn(client, groupId, actor, {
      boardId,
      name: "Published",
      isDoneColumn: true,
    });

    const cols = [waiting, ready, scheduled, published];
    const dragPublished = getColumnDragId(published.id, "swimlane-1");
    const dragScheduled = getColumnDragId(scheduled.id, "swimlane-1");
    expect(parseColumnDragId(dragPublished)).toBe(published.id);
    expect(parseColumnDragId("zone::123::null")).toBeNull();

    // Drag Published onto Scheduled -> moves Published between Ready to Schedule and Scheduled
    const nextOrder = computeReorderedColumnIds(cols, dragPublished, dragScheduled);
    expect(nextOrder).toEqual([waiting.id, ready.id, published.id, scheduled.id]);

    const persisted = await reorderColumns(client, groupId, boardId, nextOrder!);
    expect(persisted.map((c) => c.name)).toEqual([
      "Waiting on Assets",
      "Ready to Schedule",
      "Published",
      "Scheduled",
    ]);
    expect(persisted.map((c) => c.position)).toEqual([1000, 2000, 3000, 4000]);

    const sortedTableCols = [...tables.columns].sort(
      (a, b) => Number(a.position) - Number(b.position)
    );
    expect(sortedTableCols.map((c) => c.id)).toEqual([
      waiting.id,
      ready.id,
      published.id,
      scheduled.id,
    ]);

    // Preserves any omitted/concurrently added columns at the end
    const partialPersisted = await reorderColumns(client, groupId, boardId, [
      published.id,
      ready.id,
    ]);
    expect(partialPersisted.map((c) => c.id)).toEqual([
      published.id,
      ready.id,
      waiting.id,
      scheduled.id,
    ]);

    // Rejects reordering a board belonging to another group
    await expect(
      reorderColumns(client, "99999999-9999-4999-8999-999999999999", boardId, nextOrder!)
    ).rejects.toThrow("Board not found in this group");
  });
});

describe("Autonomous Reel Publishing Workflow (Muse MCP Acceptance Suite)", () => {
  it("runs the full Instagram Reel workflow: template, artifact validation gate, claim lock, slim search, idempotent write-back, duplicate protection, and secret redaction", async () => {
    const { client, groupId, boardId, tables, storedObjects } = createMockSupabase();
    const museId = "77777777-7777-4777-8777-777777777777";
    const dotId = "88888888-8888-4888-8888-888888888888";

    tables.group_agents.push(
      {
        id: museId,
        group_id: groupId,
        name: "Muse",
        token_prefix: "sk_kb_muse00",
        role: "admin",
        last_used_at: null,
        revoked_at: null,
        created_by: null,
        created_at: "2026-12-01T00:00:00Z",
      },
      {
        id: dotId,
        group_id: groupId,
        name: "Dot",
        token_prefix: "sk_kb_dot000",
        role: "admin",
        last_used_at: null,
        revoked_at: null,
        created_by: null,
        created_at: "2026-12-01T00:00:00Z",
      }
    );

    const museAuth: AuthenticatedAgent = {
      groupId,
      role: "admin",
      agent: tables.group_agents.find((a) => a.id === museId) as unknown as AuthenticatedAgent["agent"],
    };
    const dotAuth: AuthenticatedAgent = {
      groupId,
      role: "admin",
      agent: tables.group_agents.find((a) => a.id === dotId) as unknown as AuthenticatedAgent["agent"],
    };

    const callTool = async (
      auth: AuthenticatedAgent,
      name: string,
      args: Record<string, unknown>,
      fetchImpl?: typeof fetch
    ) => {
      const res = await callMcpJsonRpc(
        client,
        auth,
        {
          jsonrpc: "2.0",
          id: Math.floor(Math.random() * 100000),
          method: "tools/call",
          params: { name, arguments: args },
        },
        { fetchImpl }
      );
      const result = res.body.result as { isError?: boolean; content: Array<{ text: string }> };
      return {
        isError: Boolean(result.isError),
        rawText: result.content[0].text,
        data: JSON.parse(result.content[0].text) as Record<string, unknown>,
      };
    };

    // Mock unauthenticated HTTP fetch for artifact reachability tests
    const mockFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const hasAuth = Boolean(
        init?.headers &&
          ((init.headers as Record<string, string>).Authorization ||
            (init.headers as Record<string, string>).Cookie)
      );
      expect(hasAuth).toBe(false);
      expect(init?.credentials).toBe("omit");

      if (url === "https://cdn.example.com/missing-cover.png") {
        return new Response(null, { status: 404, statusText: "Not Found" });
      }
      if (url === "https://drive.example.com/login-wall") {
        return new Response("<html>Login</html>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }
      if (url === "https://cdn.example.com/reel-01.mp4") {
        return new Response(null, {
          status: 206,
          headers: {
            "Content-Type": "video/mp4",
            "Content-Range": "bytes 0-0/18432000",
          },
        });
      }
      if (url === "https://cdn.example.com/reel-01-cover.png") {
        return new Response(null, {
          status: 200,
          headers: {
            "Content-Type": "image/png",
            "Content-Length": "245760",
          },
        });
      }
      if (url === "https://www.youtube.com/watch?v=dQw4w9WgXcQ") {
        return new Response("<html>YouTube</html>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }
      if (url === "https://cdn.example.com/reel-01.srt") {
        return new Response("1\n00:00:00,000 --> 00:00:02,000\nHello", {
          status: 200,
          headers: { "Content-Type": "text/plain", "Content-Length": "42" },
        });
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch;

    // 1. Setup board columns & swimlane and verify secret redaction in get_workspace_context
    await callTool(museAuth, "create_column", { name: "Draft" });
    await callTool(museAuth, "create_column", { name: "Ready for Music" });
    await callTool(museAuth, "create_column", { name: "Published", is_done_column: true });
    await callTool(museAuth, "create_swimlane", { name: "Instagram Reels" });

    const ctxRes = await callTool(museAuth, "get_workspace_context", {});
    expect(ctxRes.isError).toBe(false);
    expect(ctxRes.rawText).not.toContain("calendar_ics_token");
    expect(ctxRes.rawText).not.toContain("ics-token");

    // 2. Ensure & inspect Instagram Reel template, then create card from template
    const tplRes = await callTool(museAuth, "ensure_instagram_reel_template", {});
    expect(tplRes.isError).toBe(false);
    expect(tplRes.data.name).toBe("Instagram Reel");

    const igCaption =
      "A 45-second breakdown of the tension curve in this scene — watch till the final reveal.";
    const createdRes = await callTool(museAuth, "create_card", {
      column: "Draft",
      swimlane: "Instagram Reels",
      template: "Instagram Reel",
      title: "Episode 42 — Tension Curve Breakdown",
      excerpt_slug: "ep42-tension-curve",
      video_url: "https://cdn.example.com/reel-01.mp4",
      video_metadata: {
        file_name: "reel-01.mp4",
        size_bytes: 18432000,
        duration_seconds: 45,
        width: 1080,
        height: 1920,
        mime_type: "video/mp4",
        sha256: "a".repeat(64),
      },
      cover_url: "https://cdn.example.com/missing-cover.png",
      transcript_url: "https://cdn.example.com/reel-01.srt",
      source_youtube_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      ig_caption: igCaption,
      hashtags: ["storytelling", "#filmmaking"],
      mentions: ["@mattonfiction"],
      music_mood: "tense minimal synth pulse",
      music_avoid: "cheesy corporate ukulele",
      publish_at: "2026-12-20T18:00:00+05:30",
      publish_at_is_hard_deadline: true,
    });

    expect(createdRes.isError).toBe(false);
    const cardId = String(createdRes.data.id);
    expect(createdRes.data.status).toBe("draft");
    expect(createdRes.data.platform).toBe("instagram_reels");
    expect(createdRes.data.platform_account).toBe("@mattonfiction");
    expect(createdRes.data.hashtags).toEqual(["#storytelling", "#filmmaking"]);
    expect(createdRes.data.mentions).toEqual(["mattonfiction"]);
    expect(createdRes.data.publish_at_is_hard_deadline).toBe(true);
    const createdCopyKeys = (createdRes.data.copy_fields as Array<{ field_key: string }>).map(
      (cf) => cf.field_key
    );
    expect(createdCopyKeys).toEqual(
      expect.arrayContaining(["ig_caption", "hashtags", "transcript", "music_mood"])
    );
    const createdChecklistItems = (
      createdRes.data.checklists as Array<{ items: Array<{ text: string }> }>
    )[0].items.map((i) => i.text);
    expect(createdChecklistItems).toEqual([
      "video uploaded",
      "cover uploaded",
      "caption written",
      "transcript added",
      "music added",
      "approved",
      "published",
    ]);

    // 3. Reject ready_for_music while cover URL is unreachable (404)
    const rejectedTransition = await callTool(
      museAuth,
      "transition_card_status",
      { card_id: cardId, status: "ready_for_music" },
      mockFetch
    );
    expect(rejectedTransition.isError).toBe(true);
    expect(rejectedTransition.data.target_status).toBe("ready_for_music");
    const missingItems = rejectedTransition.data.missing as Array<{ field: string; reason: string }>;
    expect(missingItems.some((m) => m.field === "cover_url" && m.reason.includes("404"))).toBe(true);

    // Also verify localhost and login-walled HTML URLs are caught by validate_artifacts
    await callTool(museAuth, "update_card", {
      card_id: cardId,
      cover_url: "http://127.0.0.1:8080/local.png",
    });
    const localhostCheck = await callTool(
      museAuth,
      "validate_artifacts",
      { card_id: cardId },
      mockFetch
    );
    expect(localhostCheck.data.valid).toBe(false);
    expect(
      (localhostCheck.data.missing_or_invalid as Array<{ field: string; reason: string }>).some(
        (m) => m.field === "cover_url" && m.reason.includes("local/private")
      )
    ).toBe(true);

    await callTool(museAuth, "update_card", {
      card_id: cardId,
      cover_url: "https://drive.example.com/login-wall",
    });
    const htmlCheck = await callTool(
      museAuth,
      "validate_artifacts",
      { card_id: cardId },
      mockFetch
    );
    expect(htmlCheck.data.valid).toBe(false);

    // 4. Fix cover_url to reachable URL -> ready_for_music succeeds!
    const fixedCoverRes = await callTool(
      museAuth,
      "update_card",
      {
        card_id: cardId,
        cover_url: "https://cdn.example.com/reel-01-cover.png",
      },
      mockFetch
    );
    expect(fixedCoverRes.isError).toBe(false);

    const readyRes = await callTool(
      museAuth,
      "transition_card_status",
      { card_id: cardId, status: "ready_for_music" },
      mockFetch
    );
    expect(readyRes.isError).toBe(false);
    expect(readyRes.data.status).toBe("ready_for_music");
    expect((readyRes.data.cover_metadata as Record<string, unknown>).reachable).toBe(true);
    expect((readyRes.data.video_metadata as Record<string, unknown>).size_bytes).toBe(18432000);

    // 5. Claim card as Muse -> assigns to Muse, sets claimed_at & blocks concurrent claim by Dot
    const claimRes = await callTool(museAuth, "claim_card", { card_id: cardId, lease_seconds: 900 });
    expect(claimRes.isError).toBe(false);
    expect(claimRes.data.claimed_by_agent_id).toBe(museId);
    expect(claimRes.data.assigned_agent_id).toBe(museId);
    expect(claimRes.data.claimed_at).toEqual(expect.any(String));

    const conflictClaimRes = await callTool(dotAuth, "claim_card", { card_id: cardId });
    expect(conflictClaimRes.isError).toBe(true);
    expect(String(conflictClaimRes.data.error)).toContain("already claimed by Muse");

    // Verify update_card can also update assigned_agent
    const reassignRes = await callTool(museAuth, "update_card", {
      card_id: cardId,
      assigned_agent: "Muse",
    });
    expect(reassignRes.isError).toBe(false);
    expect(reassignRes.data.assigned_agent_id).toBe(museId);

    // 6. search_cards slim mode with ready_only, status, assigned_agent & updated_since
    const slimRes = await callTool(museAuth, "search_cards", {
      ready_only: true,
      assigned_agent: "Muse",
      updated_since: "2020-01-01T00:00:00Z",
      slim: true,
    });
    expect(slimRes.isError).toBe(false);
    expect(slimRes.data.count).toBe(1);
    const slimCard = (slimRes.data.cards as Array<Record<string, unknown>>)[0];
    expect(slimCard.id).toBe(cardId);
    expect(slimCard.status).toBe("ready_for_music");
    expect(slimCard.column).toEqual({ id: expect.any(String), name: "Draft" });
    expect(slimCard.swimlane).toEqual({ id: expect.any(String), name: "Instagram Reels" });
    expect(slimCard.publish_at).toBe("2026-12-20T18:00:00+05:30");
    expect(slimCard.artifacts).toEqual({
      has_video: true,
      has_cover: true,
      has_transcript: true,
      has_source_youtube: true,
      has_ig_caption: true,
      all_required_present: true,
      all_required_validated: true,
    });
    // Slim mode must omit heavy fields
    expect(slimCard.description).toBeUndefined();
    expect(slimCard.copy_fields).toBeUndefined();
    expect(slimCard.comments).toBeUndefined();
    expect(slimCard.attachments).toBeUndefined();

    // Verify change-feed catches the status change
    const changesRes = await callTool(museAuth, "get_card_changes", {
      status: "ready_for_music",
    });
    expect(changesRes.isError).toBe(false);
    expect((changesRes.data.cards as Array<{ id: string }>).some((c) => c.id === cardId)).toBe(true);

    // 7. Approval flow & idempotent publish write-back (twice with same idempotency_key)
    const awaitingRes = await callTool(museAuth, "transition_card_status", {
      card_id: cardId,
      status: "awaiting_approval",
    });
    expect(awaitingRes.data.status).toBe("awaiting_approval");
    expect(awaitingRes.data.approval_requested_at).toEqual(expect.any(String));

    const approvedRes = await callTool(museAuth, "transition_card_status", {
      card_id: cardId,
      status: "approved",
      approved_by: "Matt",
      approval_note: "Music mix sounds clean, ship it.",
    });
    expect(approvedRes.data.status).toBe("approved");
    expect(approvedRes.data.approved_by).toBe("Matt");

    const publishPayload = {
      card_id: cardId,
      idempotency_key: "muse-publish-ep42-ig-001",
      published_url: "https://www.instagram.com/reel/C_Ep42Reel/",
      platform: "instagram_reels",
      platform_account: "@mattonfiction",
      music_title: "Midnight Pulse",
      music_artist: "A. Composer",
      music_source_url: "https://freemusicarchive.org/track/midnight-pulse",
      music_licence: "CC BY 4.0",
      final_caption: `${igCaption}\n\nMusic: Midnight Pulse by A. Composer (CC BY 4.0)`,
    };

    const pub1 = await callTool(museAuth, "record_publish", publishPayload);
    expect(pub1.isError).toBe(false);
    expect(pub1.data.idempotent_replay).toBe(false);
    expect(pub1.data.status).toBe("published");
    expect(pub1.data.published_url).toBe("https://www.instagram.com/reel/C_Ep42Reel");
    expect((pub1.data.links as unknown[])).toHaveLength(1);
    expect((pub1.data.comments as unknown[])).toHaveLength(1);
    const pubCol = tables.columns.find((c) => c.name === "Published");
    expect(pub1.data.column_id).toBe(pubCol?.id);

    // Retry with identical idempotency_key -> no duplicate link, comment, or copy field!
    const pub2 = await callTool(museAuth, "record_publish", publishPayload);
    expect(pub2.isError).toBe(false);
    expect(pub2.data.idempotent_replay).toBe(true);
    expect((pub2.data.links as unknown[])).toHaveLength(1);
    expect((pub2.data.comments as unknown[])).toHaveLength(1);
    const finalCaptionFields = (
      pub2.data.copy_fields as Array<{ field_key: string }>
    ).filter((cf) => cf.field_key === "final_caption");
    expect(finalCaptionFields).toHaveLength(1);

    // Same idempotency_key with different payload must fail
    const badReplay = await callTool(museAuth, "record_publish", {
      ...publishPayload,
      published_url: "https://www.instagram.com/reel/DIFFERENT/",
    });
    expect(badReplay.isError).toBe(true);

    // 8. Sibling linking & duplicate excerpt / published_url protection
    const ytSiblingRes = await callTool(museAuth, "create_card", {
      column: "Draft",
      title: "Episode 42 — YT Short",
      excerpt_slug: "ep42-tension-curve",
      platform: "youtube_shorts",
      source_youtube_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    });
    expect(ytSiblingRes.isError).toBe(false);
    const ytSiblings = ytSiblingRes.data.sibling_cards as Array<{ id: string }>;
    expect(ytSiblings.some((s) => s.id === cardId)).toBe(true);

    // Cross-platform publish for same excerpt on youtube_shorts succeeds
    const ytPub = await callTool(museAuth, "record_publish", {
      card_id: String(ytSiblingRes.data.id),
      idempotency_key: "muse-publish-ep42-yt-001",
      published_url: "https://www.youtube.com/shorts/Ep42Short",
      platform: "youtube_shorts",
    });
    expect(ytPub.isError).toBe(false);

    // Duplicate same-platform excerpt publish on instagram_reels is blocked!
    const dupIgCardRes = await callTool(museAuth, "create_card", {
      column: "Draft",
      title: "Episode 42 — Accidental IG Duplicate",
      excerpt_slug: "ep42-tension-curve",
      platform: "instagram_reels",
      source_youtube_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    });
    const dupIgPub = await callTool(museAuth, "record_publish", {
      card_id: String(dupIgCardRes.data.id),
      idempotency_key: "muse-publish-ep42-ig-dup",
      published_url: "https://www.instagram.com/reel/BrandNewShortcode/",
      platform: "instagram_reels",
    });
    expect(dupIgPub.isError).toBe(true);
    expect(String(dupIgPub.data.error)).toContain("Duplicate publish blocked");

    // Duplicate published_url across cards is blocked!
    const dupUrlCardRes = await callTool(museAuth, "create_card", {
      column: "Draft",
      title: "Different Excerpt Same URL",
      excerpt_slug: "ep99-other",
    });
    const dupUrlPub = await callTool(museAuth, "record_publish", {
      card_id: String(dupUrlCardRes.data.id),
      idempotency_key: "muse-publish-dup-url",
      published_url: "https://www.instagram.com/reel/C_Ep42Reel",
      platform: "instagram_reels",
    });
    expect(dupUrlPub.isError).toBe(true);
    expect(String(dupUrlPub.data.error)).toContain("Duplicate published_url");

    // 9. Caption validation (>2000 warning, >2200 error, inline hashtags warning), overdue surfacing, and cover hosting
    const warnCapRes = await callTool(museAuth, "validate_caption", {
      ig_caption: `${"a".repeat(2050)} #inlineTag`,
      hashtags: ["reels", "creator"],
      mentions: ["@mattonfiction"],
    });
    expect(warnCapRes.data.valid).toBe(true);
    expect((warnCapRes.data.warnings as string[]).length).toBe(2);
    expect(warnCapRes.data.remaining_for_attribution).toBe(139);

    const errCapRes = await callTool(museAuth, "validate_caption", {
      ig_caption: "a".repeat(2205),
    });
    expect(errCapRes.data.valid).toBe(false);

    // Overdue publish_at surfacing & timezone validation
    const pastCardRes = await callTool(museAuth, "create_card", {
      column: "Draft",
      title: "Overdue Reel Slot",
      publish_at: "2020-01-01T10:00:00+05:30",
      publish_at_is_hard_deadline: true,
    });
    expect(pastCardRes.data.is_overdue).toBe(true);
    const overdueSearch = await callTool(museAuth, "search_cards", {
      overdue_only: true,
      slim: true,
    });
    expect(
      (overdueSearch.data.cards as Array<{ id: string }>).some(
        (c) => c.id === String(pastCardRes.data.id)
      )
    ).toBe(true);

    // Reject naive publish_at without timezone offset
    const naivePublishAt = await callTool(museAuth, "update_card", {
      card_id: String(pastCardRes.data.id),
      publish_at: "2026-12-20T18:00:00",
    });
    expect(naivePublishAt.isError).toBe(true);

    // Hosting cover image directly on the card populates cover_url + sha256 + reachable=true
    const attachCoverRes = await callTool(museAuth, "attach_cover", {
      card_id: String(pastCardRes.data.id),
      content_base64: Buffer.from("fake-png-bytes").toString("base64"),
      file_name: "thumb.png",
      mime_type: "image/png",
      width: 1080,
      height: 1920,
    });
    expect(attachCoverRes.isError).toBe(false);
    expect(String(attachCoverRes.data.cover_url)).toContain("/card-covers/");
    expect((attachCoverRes.data.cover_metadata as Record<string, unknown>).reachable).toBe(true);
    expect((attachCoverRes.data.cover_metadata as Record<string, unknown>).sha256).toHaveLength(64);

    // Sync cover_url automatically when an image attachment is synced
    const userActor = {
      kind: "user" as const,
      userId: "33333333-3333-4333-8333-333333333333",
      displayName: "Owner",
    };
    const attCard = await createCard(client, groupId, userActor, {
      boardId,
      columnId: tables.columns[0].id as string,
      title: "UI Cover Upload Sync",
    });
    const attStoragePath = `${groupId}/${attCard.id}/ui-cover.png`;
    storedObjects.set(`card-assets/${attStoragePath}`, new Uint8Array([1, 2, 3, 4]));
    tables.card_attachments.push({
      id: "99999999-9999-4999-8999-999999999999",
      card_id: attCard.id,
      storage_path: attStoragePath,
      file_name: "ui-cover.png",
      mime_type: "image/png",
      size_bytes: 4,
      uploaded_by: userActor.userId,
      created_at: new Date().toISOString(),
    });
    const synced = await syncCoverFromAttachment(
      client,
      groupId,
      attCard.id,
      "99999999-9999-4999-8999-999999999999"
    );
    expect(synced.coverUrl).toContain("/card-covers/");
    const attCardRow = tables.cards.find((c) => c.id === attCard.id);
    expect(attCardRow?.cover_url).toBe(synced.coverUrl);

    // Silence unused imports lint check by exercising direct service functions
    const released = await releaseCard(client, groupId, museAuth.agent ? {
      kind: "agent",
      agentId: museId,
      agentName: "Muse",
      role: "admin",
    } : userActor, String(pastCardRes.data.id));
    expect(released.claimed_by_agent_id).toBeNull();
    void claimCard;
    void recordPublish;
  });
});
