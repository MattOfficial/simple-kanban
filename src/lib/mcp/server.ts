import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { agentHasRole, type AuthenticatedAgent } from "@/lib/auth/agent-auth";
import type { ActorContext } from "@/lib/services/context";
import * as workspaceService from "@/lib/services/workspace-service";
import * as cardService from "@/lib/services/card-service";

function jsonResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

function errorResult(message: string) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }],
  };
}

const SERVER_INSTRUCTIONS = `You are connected to Simple Kanban, a YouTube & Instagram creator workflow board.
Follow these rules:
1. Always call get_workspace_context first so you know existing boards, columns, custom swimlanes, team members, AI agents, labels, categories, and card templates.
2. Fresh boards start with ZERO default columns or swimlanes. If the board is empty and the user asks you to set up or organize their board, use create_column and create_swimlane first.
3. Store user-copyable social content (titles, hooks, captions, hashtags, descriptions, pinned comments) inside copy_fields using clear field_key values (e.g., yt_title, yt_description, hook, caption, hashtags) so teammates can copy them in 1 tap on phone or desktop.
4. Use categories (via create_category and create_card/update_card categories) and card templates (list_templates, create_template, or create_card template) to organize and standardize recurring content formats.
5. Set scheduled_at (ISO datetime) whenever a publish date is known so the ticket appears on the Calendar view.
6. To check tickets assigned to your own AI queue, call search_cards with assignee set to your agent name.
7. Tickets moved to a column with is_done_column=true (or updated with is_completed=true) are marked finished and automatically archive 7 days after completion (searchable with include_archived=true).`;

export function createKanbanMcpServer(db: SupabaseClient, auth: AuthenticatedAgent) {
  const server = new McpServer(
    { name: "simple-kanban", version: "1.0.0" },
    { instructions: SERVER_INSTRUCTIONS }
  );

  const actor: ActorContext = {
    kind: "agent",
    agentId: auth.agent.id,
    agentName: auth.agent.name,
    role: auth.role,
  };

  function requireWrite() {
    if (!agentHasRole(auth.role, "write")) {
      throw new Error(`Agent "${auth.agent.name}" has read-only permissions.`);
    }
  }

  function requireAdmin() {
    if (!agentHasRole(auth.role, "admin")) {
      throw new Error(
        `Agent "${auth.agent.name}" needs admin role to modify board columns, swimlanes, or templates.`
      );
    }
  }

  async function resolveBoardId(boardId?: string): Promise<string> {
    if (boardId) return boardId;
    const ctx = await workspaceService.getWorkspaceContextForGroup(db, auth.groupId);
    if (!ctx.active_board) throw new Error("No board found in this group.");
    return ctx.active_board.id;
  }

  // 1. Discovery
  server.registerTool(
    "get_workspace_context",
    {
      description:
        "Inspect the group's boards, columns, custom swimlanes, members, active AI agents, labels, categories, and card templates. Call this first.",
      inputSchema: {
        board_id: z.string().uuid().optional().describe("Optional specific board UUID"),
      },
    },
    async ({ board_id }) => {
      try {
        const ctx = await workspaceService.getWorkspaceContextForGroup(db, auth.groupId, board_id);
        return jsonResult(ctx);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Failed to load context");
      }
    }
  );

  // 2. Board & Swimlane Configuration Tools
  server.registerTool(
    "create_column",
    {
      description: "Create a new column on a board (requires admin agent role).",
      inputSchema: {
        board_id: z.string().uuid().optional(),
        name: z.string().min(1).max(80),
        color: z.string().optional().default("slate"),
        wip_limit: z.number().int().positive().nullable().optional(),
        is_done_column: z.boolean().optional().default(false),
        position: z.number().optional(),
      },
    },
    async (args) => {
      try {
        requireAdmin();
        const boardId = await resolveBoardId(args.board_id);
        const col = await workspaceService.createColumn(db, auth.groupId, actor, {
          boardId,
          name: args.name,
          color: args.color,
          wipLimit: args.wip_limit,
          isDoneColumn: args.is_done_column,
          position: args.position,
        });
        return jsonResult(col);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Failed to create column");
      }
    }
  );

  server.registerTool(
    "update_column",
    {
      description: "Rename, recolor, reorder, or update WIP/done settings on a board column.",
      inputSchema: {
        column_id: z.string().uuid(),
        name: z.string().min(1).max(80).optional(),
        color: z.string().optional(),
        wip_limit: z.number().int().positive().nullable().optional(),
        is_done_column: z.boolean().optional(),
        position: z.number().optional(),
      },
    },
    async (args) => {
      try {
        requireAdmin();
        const col = await workspaceService.updateColumn(db, auth.groupId, args.column_id, {
          name: args.name,
          color: args.color,
          wipLimit: args.wip_limit,
          isDoneColumn: args.is_done_column,
          position: args.position,
        });
        return jsonResult(col);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Failed to update column");
      }
    }
  );

  server.registerTool(
    "delete_column",
    {
      description: "Delete a column and its cards from a board (requires admin agent role).",
      inputSchema: { column_id: z.string().uuid() },
    },
    async ({ column_id }) => {
      try {
        requireAdmin();
        await workspaceService.deleteColumn(db, auth.groupId, column_id);
        return jsonResult({ deleted: true, column_id });
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Failed to delete column");
      }
    }
  );

  server.registerTool(
    "create_swimlane",
    {
      description: "Create a custom swimlane row on a board (e.g., 'YouTube Shorts', 'Insta Reels').",
      inputSchema: {
        board_id: z.string().uuid().optional(),
        name: z.string().min(1).max(80),
        color: z.string().optional().default("indigo"),
        position: z.number().optional(),
      },
    },
    async (args) => {
      try {
        requireAdmin();
        const boardId = await resolveBoardId(args.board_id);
        const lane = await workspaceService.createSwimlane(db, auth.groupId, actor, {
          boardId,
          name: args.name,
          color: args.color,
          position: args.position,
        });
        return jsonResult(lane);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Failed to create swimlane");
      }
    }
  );

  server.registerTool(
    "update_swimlane",
    {
      description: "Rename, recolor, reorder, or collapse/expand a custom swimlane.",
      inputSchema: {
        swimlane_id: z.string().uuid(),
        name: z.string().min(1).max(80).optional(),
        color: z.string().optional(),
        position: z.number().optional(),
        is_collapsed: z.boolean().optional(),
      },
    },
    async (args) => {
      try {
        requireAdmin();
        const lane = await workspaceService.updateSwimlane(db, auth.groupId, args.swimlane_id, {
          name: args.name,
          color: args.color,
          position: args.position,
          isCollapsed: args.is_collapsed,
        });
        return jsonResult(lane);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Failed to update swimlane");
      }
    }
  );

  server.registerTool(
    "delete_swimlane",
    {
      description: "Delete a swimlane (cards keep their column and become un-laned).",
      inputSchema: { swimlane_id: z.string().uuid() },
    },
    async ({ swimlane_id }) => {
      try {
        requireAdmin();
        await workspaceService.deleteSwimlane(db, auth.groupId, swimlane_id);
        return jsonResult({ deleted: true, swimlane_id });
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Failed to delete swimlane");
      }
    }
  );

  server.registerTool(
    "create_label",
    {
      description: "Create a group-level label (e.g., 'IG Reel', 'YT Short', 'Sponsored').",
      inputSchema: {
        name: z.string().min(1).max(40),
        color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#6366f1"),
      },
    },
    async ({ name, color }) => {
      try {
        requireAdmin();
        const label = await workspaceService.createLabel(db, auth.groupId, name, color);
        return jsonResult(label);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Failed to create label");
      }
    }
  );

  server.registerTool(
    "delete_label",
    {
      description: "Delete a group-level label/tag by ID.",
      inputSchema: {
        label_id: z.string().uuid(),
      },
    },
    async ({ label_id }) => {
      try {
        requireAdmin();
        await workspaceService.deleteLabel(db, auth.groupId, label_id);
        return jsonResult({ deleted: true, label_id });
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Failed to delete label");
      }
    }
  );

  server.registerTool(
    "create_category",
    {
      description:
        "Create a group-level card category (e.g., 'Tutorial', 'Sponsorship', 'Vlog', 'Ad Read').",
      inputSchema: {
        name: z.string().min(1).max(40),
        color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#10b981"),
      },
    },
    async ({ name, color }) => {
      try {
        requireWrite();
        const category = await workspaceService.createCategory(db, auth.groupId, name, color);
        return jsonResult(category);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Failed to create category");
      }
    }
  );

  server.registerTool(
    "delete_category",
    {
      description: "Delete a group-level category by ID.",
      inputSchema: {
        category_id: z.string().uuid(),
      },
    },
    async ({ category_id }) => {
      try {
        requireAdmin();
        await workspaceService.deleteCategory(db, auth.groupId, category_id);
        return jsonResult({ deleted: true, category_id });
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Failed to delete category");
      }
    }
  );

  server.registerTool(
    "list_templates",
    {
      description: "List reusable card templates configured for a board.",
      inputSchema: {
        board_id: z.string().uuid().optional(),
      },
    },
    async ({ board_id }) => {
      try {
        const boardId = await resolveBoardId(board_id);
        const ctx = await workspaceService.getWorkspaceContextForGroup(db, auth.groupId, boardId);
        return jsonResult({ board_id: boardId, templates: ctx.templates });
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Failed to list templates");
      }
    }
  );

  server.registerTool(
    "create_template",
    {
      description:
        "Create a reusable template card with default description, categories, labels, 1-click copy fields, and checklist items.",
      inputSchema: {
        board_id: z.string().uuid().optional(),
        name: z.string().min(1).max(80),
        default_description: z.string().optional().default(""),
        default_categories: z
          .array(z.string())
          .optional()
          .describe("Category names or UUIDs to apply automatically"),
        default_labels: z
          .array(z.string())
          .optional()
          .describe("Label names or UUIDs to apply automatically"),
        default_copy_fields: z
          .array(
            z.object({
              field_key: z.string(),
              label: z.string(),
              field_type: z
                .enum(["short_text", "multiline", "hashtags", "tags_csv"])
                .optional()
                .default("multiline"),
              char_limit: z.number().int().positive().nullable().optional(),
              default_value: z.string().optional(),
            })
          )
          .optional()
          .default([]),
        default_checklists: z
          .array(z.object({ title: z.string(), items: z.array(z.string()) }))
          .optional()
          .default([]),
      },
    },
    async (args) => {
      try {
        requireAdmin();
        const boardId = await resolveBoardId(args.board_id);
        const ctx = await workspaceService.getWorkspaceContextForGroup(db, auth.groupId, boardId);

        const defaultCategoryIds: string[] = [];
        for (const cat of args.default_categories ?? []) {
          const lower = cat.trim().toLowerCase();
          const match = ctx.categories.find((c) => c.id === cat || c.name.toLowerCase() === lower);
          if (match) defaultCategoryIds.push(match.id);
        }

        const defaultLabelIds: string[] = [];
        for (const lb of args.default_labels ?? []) {
          const lower = lb.trim().toLowerCase();
          const match = ctx.labels.find((l) => l.id === lb || l.name.toLowerCase() === lower);
          if (match) defaultLabelIds.push(match.id);
        }

        const tpl = await workspaceService.createCardTemplate(db, auth.groupId, {
          boardId,
          name: args.name,
          defaultDescription: args.default_description,
          defaultCategoryIds,
          defaultLabelIds,
          defaultCopyFields: args.default_copy_fields,
          defaultChecklists: args.default_checklists,
        });
        return jsonResult(tpl);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Failed to create template");
      }
    }
  );

  // 3. Card Search & Inspection
  server.registerTool(
    "search_cards",
    {
      description:
        "Search tickets across title, description, and copy fields. Filter by column, swimlane, assignee (human email/name or AI agent name or 'unassigned'), label, category, or scheduled date range.",
      inputSchema: {
        board_id: z.string().uuid().optional(),
        query: z.string().optional(),
        column: z.string().optional().describe("Column UUID or exact name"),
        swimlane: z.string().optional().describe("Swimlane UUID or exact name"),
        assignee: z.string().optional().describe("Email, display name, AI agent name, or 'unassigned'"),
        label: z.string().optional(),
        category: z.string().optional().describe("Category UUID or exact name"),
        scheduled_from: z.string().optional().describe("ISO date/datetime"),
        scheduled_to: z.string().optional().describe("ISO date/datetime"),
        include_archived: z.boolean().optional().default(false),
        limit: z.number().int().min(1).max(100).optional().default(25),
      },
    },
    async (args) => {
      try {
        const cards = await cardService.searchCards(db, auth.groupId, {
          boardId: args.board_id,
          query: args.query,
          column: args.column,
          swimlane: args.swimlane,
          assignee: args.assignee,
          label: args.label,
          category: args.category,
          scheduledFrom: args.scheduled_from,
          scheduledTo: args.scheduled_to,
          includeArchived: args.include_archived,
          limit: args.limit,
        });
        return jsonResult({ count: cards.length, cards });
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Search failed");
      }
    }
  );

  server.registerTool(
    "get_card",
    {
      description:
        "Retrieve full details of a single card including copy fields, checklists, links, attachments, and comments.",
      inputSchema: { card_id: z.string().uuid() },
    },
    async ({ card_id }) => {
      try {
        const card = await cardService.getCardFull(db, auth.groupId, card_id);
        return jsonResult(card);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Card not found");
      }
    }
  );

  // 4. Card Creation, Updating & Moving
  server.registerTool(
    "create_card",
    {
      description:
        "Create a rich ticket with column, optional swimlane, template, categories, labels, assignees, copyable fields (title/hook/caption/hashtags), checklists, links, and scheduled publish date.",
      inputSchema: {
        board_id: z.string().uuid().optional(),
        column: z.string().min(1).describe("Target column ID or exact name"),
        swimlane: z.string().optional().describe("Optional swimlane ID or exact name"),
        title: z.string().min(1).max(200),
        description: z.string().optional().default(""),
        priority: z.enum(["low", "medium", "high", "urgent"]).optional().default("medium"),
        scheduled_at: z.string().nullable().optional().describe("ISO datetime e.g. 2026-12-05T18:00:00Z"),
        has_specific_time: z.boolean().optional().default(false),
        assignees: z.array(z.string()).optional().describe("Emails, display names, or user IDs"),
        assigned_agent: z.string().optional().describe("Optional AI agent name or ID"),
        labels: z.array(z.string()).optional().describe("Label names or IDs"),
        categories: z.array(z.string()).optional().describe("Category names or IDs"),
        template: z.string().optional().describe("Optional template name or ID"),
        is_completed: z.boolean().optional().describe("Mark ticket finished right away (auto-archives after 7 days)"),
        cover_image_url: z
          .string()
          .nullable()
          .optional()
          .describe("Optional hosted image URL or Markdown link e.g. [cover.png (230×337)](https://...)"),
        show_cover_preview: z
          .boolean()
          .optional()
          .describe("Whether to display the image preview on the board card (default true)"),
        copy_fields: z
          .array(
            z.object({
              field_key: z.string(),
              label: z.string(),
              content: z.string(),
              field_type: z
                .enum(["short_text", "multiline", "hashtags", "tags_csv"])
                .optional()
                .default("multiline"),
              char_limit: z.number().int().positive().nullable().optional(),
            })
          )
          .optional(),
        checklists: z
          .array(z.object({ title: z.string(), items: z.array(z.string()) }))
          .optional(),
        links: z.array(z.object({ label: z.string(), url: z.string().url() })).optional(),
      },
    },
    async (args) => {
      try {
        requireWrite();
        const boardId = await resolveBoardId(args.board_id);
        const ctx = await workspaceService.getWorkspaceContextForGroup(db, auth.groupId, boardId);

        const col = ctx.columns.find(
          (c) => c.id === args.column || c.name.toLowerCase() === args.column.trim().toLowerCase()
        );
        if (!col) {
          throw new Error(
            `Column "${args.column}" not found. Existing columns: ${
              ctx.columns.map((c) => c.name).join(", ") || "(none yet — create one with create_column)"
            }`
          );
        }

        let swimlaneId: string | null = null;
        if (args.swimlane) {
          const lane = ctx.swimlanes.find(
            (l) =>
              l.id === args.swimlane || l.name.toLowerCase() === args.swimlane!.trim().toLowerCase()
          );
          if (!lane) throw new Error(`Swimlane "${args.swimlane}" not found.`);
          swimlaneId = lane.id;
        }

        const assigneeIds: string[] = [];
        for (const a of args.assignees ?? []) {
          const lower = a.trim().toLowerCase();
          const m = ctx.members.find(
            (u) =>
              u.user_id === a ||
              u.email.toLowerCase() === lower ||
              u.display_name.toLowerCase() === lower
          );
          if (m) assigneeIds.push(m.user_id);
        }

        let assignedAgentId: string | null = null;
        if (args.assigned_agent) {
          const lower = args.assigned_agent.trim().toLowerCase();
          const ag = ctx.agents.find(
            (x) => x.id === args.assigned_agent || x.name.toLowerCase() === lower
          );
          if (ag) assignedAgentId = ag.id;
        }

        const labelIds: string[] = [];
        for (const lb of args.labels ?? []) {
          const lower = lb.trim().toLowerCase();
          const match = ctx.labels.find((l) => l.id === lb || l.name.toLowerCase() === lower);
          if (match) labelIds.push(match.id);
        }

        const categoryIds: string[] = [];
        for (const cat of args.categories ?? []) {
          const lower = cat.trim().toLowerCase();
          const match = ctx.categories.find((c) => c.id === cat || c.name.toLowerCase() === lower);
          if (match) categoryIds.push(match.id);
        }

        let templateId: string | null = null;
        if (args.template) {
          const lower = args.template.trim().toLowerCase();
          const tpl = ctx.templates.find(
            (t) => t.id === args.template || t.name.toLowerCase() === lower
          );
          if (tpl) templateId = tpl.id;
        }

        const card = await cardService.createCard(db, auth.groupId, actor, {
          boardId,
          columnId: col.id,
          swimlaneId,
          title: args.title,
          description: args.description,
          priority: args.priority,
          scheduledAt: args.scheduled_at,
          hasSpecificTime: args.has_specific_time,
          assigneeIds,
          assignedAgentId,
          labelIds,
          categoryIds,
          templateId,
          isCompleted: args.is_completed,
          coverImageUrl: args.cover_image_url,
          showCoverPreview: args.show_cover_preview,
          copyFields: args.copy_fields,
          checklists: args.checklists,
          links: args.links,
        });

        return jsonResult(card);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Failed to create card");
      }
    }
  );

  server.registerTool(
    "update_card",
    {
      description:
        "Update a card's title, description, priority, schedule date, assignees, labels, categories, or archive status.",
      inputSchema: {
        card_id: z.string().uuid(),
        title: z.string().min(1).max(200).optional(),
        description: z.string().optional(),
        priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
        scheduled_at: z.string().nullable().optional(),
        has_specific_time: z.boolean().optional(),
        cover_image_url: z
          .string()
          .nullable()
          .optional()
          .describe("Hosted image URL or Markdown link e.g. [cover.png (230×337)](https://...), or null to clear"),
        show_cover_preview: z
          .boolean()
          .optional()
          .describe("Whether to display the image preview on the board card"),
        is_completed: z.boolean().optional().describe("Mark finished (true) or reopen (false)"),
        is_archived: z.boolean().optional(),
        assignees: z.array(z.string()).optional(),
        labels: z.array(z.string()).optional(),
        categories: z.array(z.string()).optional().describe("Category names or IDs (replaces existing)"),
      },
    },
    async (args) => {
      try {
        requireWrite();
        const ctx = await workspaceService.getWorkspaceContextForGroup(db, auth.groupId);

        let assigneeIds: string[] | undefined;
        if (args.assignees !== undefined) {
          assigneeIds = [];
          for (const a of args.assignees) {
            const lower = a.trim().toLowerCase();
            const m = ctx.members.find(
              (u) =>
                u.user_id === a ||
                u.email.toLowerCase() === lower ||
                u.display_name.toLowerCase() === lower
            );
            if (m) assigneeIds.push(m.user_id);
          }
        }

        let labelIds: string[] | undefined;
        if (args.labels !== undefined) {
          labelIds = [];
          for (const lb of args.labels) {
            const lower = lb.trim().toLowerCase();
            const match = ctx.labels.find((l) => l.id === lb || l.name.toLowerCase() === lower);
            if (match) labelIds.push(match.id);
          }
        }

        let categoryIds: string[] | undefined;
        if (args.categories !== undefined) {
          categoryIds = [];
          for (const cat of args.categories) {
            const lower = cat.trim().toLowerCase();
            const match = ctx.categories.find((c) => c.id === cat || c.name.toLowerCase() === lower);
            if (match) categoryIds.push(match.id);
          }
        }

        const card = await cardService.updateCard(db, auth.groupId, actor, args.card_id, {
          title: args.title,
          description: args.description,
          priority: args.priority,
          scheduledAt: args.scheduled_at,
          hasSpecificTime: args.has_specific_time,
          coverImageUrl: args.cover_image_url,
          showCoverPreview: args.show_cover_preview,
          isCompleted: args.is_completed,
          isArchived: args.is_archived,
          assigneeIds,
          labelIds,
          categoryIds,
        });
        return jsonResult(card);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Failed to update card");
      }
    }
  );

  server.registerTool(
    "move_card",
    {
      description: "Move a ticket to a different board, column, and/or custom swimlane.",
      inputSchema: {
        card_id: z.string().uuid(),
        board: z.string().optional().describe("Target Board UUID or exact name (to move between boards)"),
        column: z.string().optional().describe("Column UUID or exact name"),
        swimlane: z.string().nullable().optional().describe("Swimlane UUID, name, or null to clear"),
        position: z.enum(["top", "bottom"]).optional().default("bottom"),
      },
    },
    async (args) => {
      try {
        requireWrite();
        const isUuid = (val?: string | null) =>
          Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val));

        const moved = await cardService.moveCard(db, auth.groupId, actor, args.card_id, {
          boardId: isUuid(args.board) ? args.board : undefined,
          boardName: args.board && !isUuid(args.board) ? args.board : undefined,
          columnId: isUuid(args.column) ? args.column : undefined,
          columnName: args.column && !isUuid(args.column) ? args.column : undefined,
          swimlaneId:
            args.swimlane === null
              ? null
              : isUuid(args.swimlane)
              ? args.swimlane!
              : undefined,
          swimlaneName:
            args.swimlane !== undefined && args.swimlane !== null && !isUuid(args.swimlane)
              ? args.swimlane
              : undefined,
          position: args.position,
        });
        return jsonResult(moved);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Failed to move card");
      }
    }
  );

  server.registerTool(
    "upsert_copy_fields",
    {
      description:
        "Create or update structured 1-click copy blocks on a card (e.g., hook, caption, hashtags, yt_title, yt_description).",
      inputSchema: {
        card_id: z.string().uuid(),
        fields: z.array(
          z.object({
            field_key: z.string().min(1),
            label: z.string().optional(),
            content: z.string(),
            field_type: z
              .enum(["short_text", "multiline", "hashtags", "tags_csv"])
              .optional(),
            char_limit: z.number().int().positive().nullable().optional(),
          })
        ),
      },
    },
    async (args) => {
      try {
        requireWrite();
        const fields = await cardService.upsertCopyFields(
          db,
          auth.groupId,
          actor,
          args.card_id,
          args.fields
        );
        return jsonResult(fields);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Failed to upsert copy fields");
      }
    }
  );

  server.registerTool(
    "manage_checklist",
    {
      description: "Add a checklist, add an item to a checklist, or toggle completion of an item.",
      inputSchema: {
        card_id: z.string().uuid(),
        action: z.enum(["add_checklist", "add_item", "toggle_item"]),
        checklist_title: z.string().optional(),
        checklist_id: z.string().uuid().optional(),
        item_text: z.string().optional(),
        item_id: z.string().uuid().optional(),
        is_completed: z.boolean().optional(),
      },
    },
    async (args) => {
      try {
        requireWrite();
        if (args.action === "add_checklist") {
          const cl = await cardService.addChecklist(
            db,
            auth.groupId,
            args.card_id,
            args.checklist_title || "Checklist"
          );
          return jsonResult(cl);
        }
        if (args.action === "add_item") {
          if (!args.checklist_id || !args.item_text) {
            throw new Error("checklist_id and item_text are required for add_item");
          }
          const item = await cardService.addChecklistItem(
            db,
            auth.groupId,
            args.checklist_id,
            args.item_text
          );
          return jsonResult(item);
        }
        if (!args.item_id || args.is_completed === undefined) {
          throw new Error("item_id and is_completed are required for toggle_item");
        }
        const item = await cardService.toggleChecklistItem(
          db,
          auth.groupId,
          actor,
          args.item_id,
          args.is_completed
        );
        return jsonResult(item);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Checklist action failed");
      }
    }
  );

  server.registerTool(
    "add_link",
    {
      description: "Attach an external media/reference link (Google Drive, Frame.io, YouTube, etc.) to a card.",
      inputSchema: {
        card_id: z.string().uuid(),
        label: z.string().min(1),
        url: z.string().url(),
      },
    },
    async ({ card_id, label, url }) => {
      try {
        requireWrite();
        const link = await cardService.addCardLink(db, auth.groupId, card_id, label, url);
        return jsonResult(link);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Failed to add link");
      }
    }
  );

  server.registerTool(
    "add_comment",
    {
      description: "Leave a comment on a card (optionally @mentioning a teammate by display name).",
      inputSchema: {
        card_id: z.string().uuid(),
        body: z.string().min(1),
      },
    },
    async ({ card_id, body }) => {
      try {
        requireWrite();
        const comment = await cardService.addCardComment(
          db,
          auth.groupId,
          actor,
          card_id,
          body
        );
        return jsonResult(comment);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Failed to add comment");
      }
    }
  );

  server.registerTool(
    "get_calendar_schedule",
    {
      description: "List scheduled cards within a date range (plus optionally unscheduled backlog cards).",
      inputSchema: {
        from_date: z.string().describe("ISO date/datetime start"),
        to_date: z.string().describe("ISO date/datetime end"),
        board_id: z.string().uuid().optional(),
        assignee: z.string().optional(),
        include_unscheduled: z.boolean().optional().default(true),
      },
    },
    async (args) => {
      try {
        const result = await cardService.getCalendarSchedule(db, auth.groupId, {
          fromDate: args.from_date,
          toDate: args.to_date,
          boardId: args.board_id,
          assignee: args.assignee,
          includeUnscheduled: args.include_unscheduled,
        });
        return jsonResult(result);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Failed to load schedule");
      }
    }
  );

  return server;
}
