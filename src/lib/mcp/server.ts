import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { agentHasRole, type AuthenticatedAgent } from "@/lib/auth/agent-auth";
import {
  normalizeHashtags,
  normalizeMentions,
  redactSecretsForMcp,
  validateInstagramCaption,
} from "@/lib/publishing";
import { artifactMetadataSchema, workflowStatusSchema } from "@/lib/validation/schemas";
import type { ActorContext } from "@/lib/services/context";
import * as workspaceService from "@/lib/services/workspace-service";
import * as cardService from "@/lib/services/card-service";

function jsonResult(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(redactSecretsForMcp(data), null, 2),
      },
    ],
  };
}

function errorResult(message: string, details?: Record<string, unknown>) {
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(redactSecretsForMcp({ error: message, ...(details ?? {}) })),
      },
    ],
  };
}

function formatToolError(err: unknown, fallback: string) {
  if (err instanceof cardService.WorkflowValidationError) {
    return errorResult(err.message, err.details);
  }
  return errorResult(err instanceof Error ? err.message : fallback);
}

const SERVER_INSTRUCTIONS = `You are connected to Simple Kanban, a YouTube & Instagram creator workflow board.
Follow these rules:
1. Always call get_workspace_context first so you know existing boards, columns, custom swimlanes, team members, AI agents, labels, categories, card templates, and any overdue cards.
2. Fresh boards start with ZERO default columns or swimlanes. If the board is empty and the user asks you to set up or organize their board, use create_column and create_swimlane first.
3. Store user-copyable social content (titles, hooks, ig_caption, hashtags, transcript, music_mood) inside copy_fields so teammates can copy them in 1 tap on phone or desktop. Keep hashtags separate from ig_caption and aim for <= 2,000 characters in ig_caption (2,200 max) to leave room for music attribution.
4. For autonomous Instagram Reel publishing, use the "Instagram Reel" template, fill video_url, cover_url, source_youtube_url, transcript, and ig_caption, validate reachability with validate_artifacts, and transition status to ready_for_music.
5. Before processing a ready reel, call claim_card to acquire an exclusive lease lock (and release_card if aborted). Use search_cards with slim=true, ready_only=true, status, or updated_since (and get_card_changes) to poll efficiently.
6. Set publish_at (RFC 3339 with timezone offset) and publish_at_is_hard_deadline when scheduling slots. Set scheduled_at whenever a calendar date is known.
7. After publishing, call record_publish with a deterministic idempotency_key so retries cannot create duplicate links, comments, or copy fields, and duplicate excerpts/published URLs are blocked.
8. Tickets moved to a column with is_done_column=true (or updated with is_completed=true) are marked finished and automatically archive 7 days after completion (searchable with include_archived=true).`;

export function createKanbanMcpServer(
  db: SupabaseClient,
  auth: AuthenticatedAgent,
  options?: { fetchImpl?: typeof fetch }
) {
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

  server.registerTool(
    "ensure_instagram_reel_template",
    {
      description:
        "Ensure the built-in Instagram Reel card template (with ig_caption, hashtags, transcript, music_mood copy fields and 7-step publishing checklist) exists on the board.",
      inputSchema: {
        board_id: z.string().uuid().optional(),
      },
    },
    async ({ board_id }) => {
      try {
        requireWrite();
        const boardId = await resolveBoardId(board_id);
        const tpl = await workspaceService.ensureInstagramReelTemplate(db, auth.groupId, boardId);
        return jsonResult(tpl);
      } catch (err) {
        return formatToolError(err, "Failed to ensure Instagram Reel template");
      }
    }
  );

  // 3. Card Search & Inspection
  server.registerTool(
    "search_cards",
    {
      description:
        "Search tickets across title, description, and copy fields. Supports workflow status, assigned_agent, ready_only, overdue_only, updated_since cursor, and slim mode.",
      inputSchema: {
        board_id: z.string().uuid().optional(),
        query: z.string().optional(),
        column: z.string().optional().describe("Column UUID or exact name"),
        swimlane: z.string().optional().describe("Swimlane UUID or exact name"),
        assignee: z.string().optional().describe("Email, display name, AI agent name, or 'unassigned'"),
        assigned_agent: z.string().optional().describe("Filter by AI agent name, UUID, or 'unassigned'"),
        label: z.string().optional(),
        category: z.string().optional().describe("Category UUID or exact name"),
        status: z
          .union([workflowStatusSchema, z.array(workflowStatusSchema)])
          .optional()
          .describe("Workflow status or list of statuses"),
        ready_only: z
          .boolean()
          .optional()
          .describe("Only cards in status=ready_for_music"),
        unclaimed_only: z
          .boolean()
          .optional()
          .describe("Exclude cards currently locked by an unexpired claim"),
        overdue_only: z
          .boolean()
          .optional()
          .describe("Only unpublished cards whose publish_at timestamp has passed"),
        updated_since: z
          .string()
          .optional()
          .describe("ISO timestamp cursor; returns cards with updated_at > updated_since"),
        scheduled_from: z.string().optional().describe("ISO date/datetime"),
        scheduled_to: z.string().optional().describe("ISO date/datetime"),
        include_archived: z.boolean().optional().default(false),
        slim: z
          .boolean()
          .optional()
          .default(false)
          .describe("Return slim summaries (id, title, status, column, swimlane, publish_at, artifact presence)"),
        limit: z.number().int().min(1).max(100).optional().default(25),
      },
    },
    async (args) => {
      try {
        const searchParams: cardService.SearchCardsParams = {
          boardId: args.board_id,
          query: args.query,
          column: args.column,
          swimlane: args.swimlane,
          assignee: args.assignee,
          assignedAgent: args.assigned_agent,
          label: args.label,
          category: args.category,
          status: args.status,
          readyOnly: args.ready_only,
          unclaimedOnly: args.unclaimed_only,
          overdueOnly: args.overdue_only,
          updatedSince: args.updated_since,
          scheduledFrom: args.scheduled_from,
          scheduledTo: args.scheduled_to,
          includeArchived: args.include_archived,
          limit: args.limit,
        };
        const cards = args.slim
          ? await cardService.searchCards(db, auth.groupId, { ...searchParams, slim: true })
          : await cardService.searchCards(db, auth.groupId, searchParams);
        const maxUpdated = cards
          .map((c) => c.updated_at)
          .filter(Boolean)
          .sort()
          .pop();
        return jsonResult({
          count: cards.length,
          next_cursor: maxUpdated ?? args.updated_since ?? null,
          cards,
        });
      } catch (err) {
        return formatToolError(err, "Search failed");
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
        "Create a rich ticket with column, optional swimlane, template, categories, labels, assignees, structured artifacts, workflow status, publish deadline, copy fields, checklists, and links.",
      inputSchema: {
        board_id: z.string().uuid().optional(),
        column: z.string().min(1).describe("Target column ID or exact name"),
        swimlane: z.string().optional().describe("Optional swimlane ID or exact name"),
        title: z.string().min(1).max(200),
        description: z.string().optional().default(""),
        priority: z.enum(["low", "medium", "high", "urgent"]).optional().default("medium"),
        status: workflowStatusSchema.optional(),
        scheduled_at: z.string().nullable().optional().describe("ISO datetime e.g. 2026-12-05T18:00:00Z"),
        has_specific_time: z.boolean().optional().default(false),
        publish_at: z
          .string()
          .nullable()
          .optional()
          .describe("RFC 3339 datetime with timezone offset e.g. 2026-12-18T18:00:00+05:30"),
        publish_at_is_hard_deadline: z.boolean().optional(),
        assignees: z.array(z.string()).optional().describe("Emails, display names, or user IDs"),
        assigned_agent: z.string().optional().describe("Optional AI agent name or ID"),
        labels: z.array(z.string()).optional().describe("Label names or IDs"),
        categories: z.array(z.string()).optional().describe("Category names or IDs"),
        template: z.string().optional().describe("Optional template name or ID (e.g. 'Instagram Reel')"),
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
        video_url: z.string().nullable().optional(),
        video_metadata: artifactMetadataSchema.nullable().optional(),
        cover_url: z.string().nullable().optional(),
        cover_metadata: artifactMetadataSchema.nullable().optional(),
        transcript_url: z.string().nullable().optional(),
        transcript_text: z.string().nullable().optional(),
        transcript_metadata: artifactMetadataSchema.nullable().optional(),
        source_youtube_url: z.string().nullable().optional(),
        source_youtube_metadata: artifactMetadataSchema.nullable().optional(),
        excerpt_slug: z.string().nullable().optional(),
        platform: z.string().nullable().optional(),
        platform_account: z.string().nullable().optional(),
        music_mood: z.string().nullable().optional(),
        music_avoid: z.string().nullable().optional(),
        ig_caption: z.string().nullable().optional(),
        hashtags: z.union([z.array(z.string()), z.string()]).nullable().optional(),
        mentions: z.union([z.array(z.string()), z.string()]).nullable().optional(),
        validate_artifacts: z.boolean().optional(),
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
          if (!ag) throw new Error(`Agent "${args.assigned_agent}" not found in this group.`);
          assignedAgentId = ag.id;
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
          status: args.status,
          scheduledAt: args.scheduled_at,
          hasSpecificTime: args.has_specific_time,
          publishAt: args.publish_at,
          publishAtIsHardDeadline: args.publish_at_is_hard_deadline,
          assigneeIds,
          assignedAgentId,
          labelIds,
          categoryIds,
          templateId,
          templateName: templateId ? null : args.template ?? null,
          isCompleted: args.is_completed,
          coverImageUrl: args.cover_image_url,
          showCoverPreview: args.show_cover_preview,
          videoUrl: args.video_url,
          videoMetadata: args.video_metadata,
          coverUrl: args.cover_url,
          coverMetadata: args.cover_metadata,
          transcriptUrl: args.transcript_url,
          transcriptText: args.transcript_text,
          transcriptMetadata: args.transcript_metadata,
          sourceYoutubeUrl: args.source_youtube_url,
          sourceYoutubeMetadata: args.source_youtube_metadata,
          excerptSlug: args.excerpt_slug,
          platform: args.platform,
          platformAccount: args.platform_account,
          musicMood: args.music_mood,
          musicAvoid: args.music_avoid,
          igCaption: args.ig_caption,
          hashtags: args.hashtags,
          mentions: args.mentions,
          validateArtifacts: args.validate_artifacts,
          fetchImpl: options?.fetchImpl,
          copyFields: args.copy_fields,
          checklists: args.checklists,
          links: args.links,
        });

        return jsonResult(card);
      } catch (err) {
        return formatToolError(err, "Failed to create card");
      }
    }
  );

  server.registerTool(
    "update_card",
    {
      description:
        "Update a card's title, description, priority, workflow status, assigned_agent, structured artifacts, publish deadline, music hints, hashtags/mentions, assignees, labels, categories, or archive status.",
      inputSchema: {
        card_id: z.string().uuid(),
        title: z.string().min(1).max(200).optional(),
        description: z.string().optional(),
        priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
        status: workflowStatusSchema.optional(),
        scheduled_at: z.string().nullable().optional(),
        has_specific_time: z.boolean().optional(),
        publish_at: z
          .string()
          .nullable()
          .optional()
          .describe("RFC 3339 datetime with timezone offset"),
        publish_at_is_hard_deadline: z.boolean().optional(),
        cover_image_url: z
          .string()
          .nullable()
          .optional()
          .describe("Hosted image URL or Markdown link e.g. [cover.png (230×337)](https://...), or null to clear"),
        show_cover_preview: z
          .boolean()
          .optional()
          .describe("Whether to display the image preview on the board card"),
        video_url: z.string().nullable().optional(),
        video_metadata: artifactMetadataSchema.nullable().optional(),
        cover_url: z.string().nullable().optional(),
        cover_metadata: artifactMetadataSchema.nullable().optional(),
        transcript_url: z.string().nullable().optional(),
        transcript_text: z.string().nullable().optional(),
        transcript_metadata: artifactMetadataSchema.nullable().optional(),
        source_youtube_url: z.string().nullable().optional(),
        source_youtube_metadata: artifactMetadataSchema.nullable().optional(),
        approval_note: z.string().nullable().optional(),
        approved_by: z.string().nullable().optional(),
        excerpt_slug: z.string().nullable().optional(),
        platform: z.string().nullable().optional(),
        platform_account: z.string().nullable().optional(),
        music_mood: z.string().nullable().optional(),
        music_avoid: z.string().nullable().optional(),
        ig_caption: z.string().nullable().optional(),
        hashtags: z.union([z.array(z.string()), z.string()]).nullable().optional(),
        mentions: z.union([z.array(z.string()), z.string()]).nullable().optional(),
        validate_artifacts: z.boolean().optional(),
        is_completed: z.boolean().optional().describe("Mark finished (true) or reopen (false)"),
        is_archived: z.boolean().optional(),
        assignees: z.array(z.string()).optional(),
        assigned_agent: z
          .string()
          .nullable()
          .optional()
          .describe("AI agent name or ID, or null to unassign"),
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

        let assignedAgentId: string | null | undefined;
        if (args.assigned_agent !== undefined) {
          if (args.assigned_agent === null || args.assigned_agent.trim() === "") {
            assignedAgentId = null;
          } else {
            const lower = args.assigned_agent.trim().toLowerCase();
            const ag = ctx.agents.find(
              (x) => x.id === args.assigned_agent || x.name.toLowerCase() === lower
            );
            if (!ag) {
              throw new Error(`Agent "${args.assigned_agent}" not found in this group.`);
            }
            assignedAgentId = ag.id;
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
          status: args.status,
          scheduledAt: args.scheduled_at,
          hasSpecificTime: args.has_specific_time,
          publishAt: args.publish_at,
          publishAtIsHardDeadline: args.publish_at_is_hard_deadline,
          coverImageUrl: args.cover_image_url,
          showCoverPreview: args.show_cover_preview,
          videoUrl: args.video_url,
          videoMetadata: args.video_metadata,
          coverUrl: args.cover_url,
          coverMetadata: args.cover_metadata,
          transcriptUrl: args.transcript_url,
          transcriptText: args.transcript_text,
          transcriptMetadata: args.transcript_metadata,
          sourceYoutubeUrl: args.source_youtube_url,
          sourceYoutubeMetadata: args.source_youtube_metadata,
          approvalNote: args.approval_note,
          approvedBy: args.approved_by,
          excerptSlug: args.excerpt_slug,
          platform: args.platform,
          platformAccount: args.platform_account,
          musicMood: args.music_mood,
          musicAvoid: args.music_avoid,
          igCaption: args.ig_caption,
          hashtags: args.hashtags,
          mentions: args.mentions,
          validateArtifacts: args.validate_artifacts,
          fetchImpl: options?.fetchImpl,
          isCompleted: args.is_completed,
          isArchived: args.is_archived,
          assigneeIds,
          assignedAgentId,
          labelIds,
          categoryIds,
        });
        return jsonResult(card);
      } catch (err) {
        return formatToolError(err, "Failed to update card");
      }
    }
  );

  server.registerTool(
    "validate_artifacts",
    {
      description:
        "Fetch video_url, cover_url, transcript_url, and source_youtube_url unauthenticated to verify reachability, MIME type, and file size, saving validation metadata onto the card.",
      inputSchema: {
        card_id: z.string().uuid(),
      },
    },
    async ({ card_id }) => {
      try {
        requireWrite();
        const report = await cardService.validateCardArtifacts(db, auth.groupId, actor, card_id, {
          fetchImpl: options?.fetchImpl,
        });
        return jsonResult({
          card_id: report.card_id,
          valid: report.valid,
          missing_or_invalid: report.missing_or_invalid,
          results: report.results,
        });
      } catch (err) {
        return formatToolError(err, "Artifact validation failed");
      }
    }
  );

  server.registerTool(
    "attach_cover",
    {
      description:
        "Attach or host a cover image directly on a card from a base64 payload or hosted URL, automatically populating cover_url and cover_metadata.",
      inputSchema: {
        card_id: z.string().uuid(),
        url: z.string().optional().describe("External http(s) URL or Markdown image link"),
        content_base64: z.string().optional().describe("Base64-encoded image bytes to host on card storage"),
        file_name: z.string().optional().default("cover.png"),
        mime_type: z.string().optional().default("image/png"),
        width: z.number().int().positive().nullable().optional(),
        height: z.number().int().positive().nullable().optional(),
        show_cover_preview: z.boolean().optional().default(true),
      },
    },
    async (args) => {
      try {
        requireWrite();
        const card = await cardService.attachCardCover(db, auth.groupId, actor, args.card_id, {
          url: args.url,
          contentBase64: args.content_base64,
          fileName: args.file_name,
          mimeType: args.mime_type,
          width: args.width,
          height: args.height,
          showCoverPreview: args.show_cover_preview,
        });
        return jsonResult(card);
      } catch (err) {
        return formatToolError(err, "Failed to attach cover");
      }
    }
  );

  server.registerTool(
    "transition_card_status",
    {
      description:
        "Advance a publishing card through the workflow state machine (draft -> waiting_on_assets -> ready_for_music -> awaiting_approval -> approved -> scheduled -> published / failed), enforcing artifact validation gates.",
      inputSchema: {
        card_id: z.string().uuid(),
        status: workflowStatusSchema,
        approval_note: z.string().nullable().optional(),
        approved_by: z.string().nullable().optional(),
        publish_at: z.string().nullable().optional(),
        publish_at_is_hard_deadline: z.boolean().optional(),
      },
    },
    async (args) => {
      try {
        requireWrite();
        const card = await cardService.transitionCardStatus(db, auth.groupId, actor, args.card_id, {
          status: args.status,
          approvalNote: args.approval_note,
          approvedBy: args.approved_by,
          publishAt: args.publish_at,
          publishAtIsHardDeadline: args.publish_at_is_hard_deadline,
          fetchImpl: options?.fetchImpl,
        });
        return jsonResult(card);
      } catch (err) {
        return formatToolError(err, "Failed to transition status");
      }
    }
  );

  server.registerTool(
    "claim_card",
    {
      description:
        "Acquire an exclusive lease lock on a card so two agents never process the same reel concurrently. Assigns the card to the claiming agent and records claimed_at and claim_expires_at.",
      inputSchema: {
        card_id: z.string().uuid(),
        lease_seconds: z.number().int().min(30).max(86400).optional().default(1800),
        agent: z.string().optional().describe("Optional agent name/ID (defaults to authenticated caller)"),
      },
    },
    async (args) => {
      try {
        requireWrite();
        let targetAgentId = auth.agent.id;
        if (args.agent) {
          const ctx = await workspaceService.getWorkspaceContextForGroup(db, auth.groupId);
          const lower = args.agent.trim().toLowerCase();
          const ag = ctx.agents.find((x) => x.id === args.agent || x.name.toLowerCase() === lower);
          if (!ag) throw new Error(`Agent "${args.agent}" not found in this group.`);
          targetAgentId = ag.id;
        }
        const card = await cardService.claimCard(db, auth.groupId, actor, args.card_id, {
          agentId: targetAgentId,
          leaseSeconds: args.lease_seconds,
        });
        return jsonResult(card);
      } catch (err) {
        return formatToolError(err, "Failed to claim card");
      }
    }
  );

  server.registerTool(
    "release_card",
    {
      description: "Release an active claim lock on a card.",
      inputSchema: {
        card_id: z.string().uuid(),
        unassign: z.boolean().optional().default(false),
        force: z.boolean().optional().default(false),
      },
    },
    async (args) => {
      try {
        requireWrite();
        const card = await cardService.releaseCard(db, auth.groupId, actor, args.card_id, {
          unassign: args.unassign,
          force: args.force,
        });
        return jsonResult(card);
      } catch (err) {
        return formatToolError(err, "Failed to release card");
      }
    }
  );

  server.registerTool(
    "record_publish",
    {
      description:
        "Idempotently write back published_url, music licence attribution, and final_caption, move the card to Published, and block duplicate published_url or (platform, source_youtube_url, excerpt_slug) publishes.",
      inputSchema: {
        card_id: z.string().uuid(),
        idempotency_key: z.string().min(1).max(200),
        published_url: z.string().url(),
        published_at: z.string().optional().describe("RFC 3339 timestamp with timezone offset"),
        platform: z.string().optional().default("instagram_reels"),
        platform_account: z.string().optional(),
        music_title: z.string().optional(),
        music_artist: z.string().optional(),
        music_source_url: z.string().url().optional(),
        music_licence: z.string().optional(),
        music_checked_at: z.string().optional(),
        final_caption: z.string().optional(),
        comment: z.string().optional(),
        move_to_published: z.boolean().optional().default(true),
      },
    },
    async (args) => {
      try {
        requireWrite();
        const result = await cardService.recordPublish(db, auth.groupId, actor, args.card_id, {
          idempotencyKey: args.idempotency_key,
          publishedUrl: args.published_url,
          publishedAt: args.published_at,
          platform: args.platform,
          platformAccount: args.platform_account,
          musicTitle: args.music_title,
          musicArtist: args.music_artist,
          musicSourceUrl: args.music_source_url,
          musicLicence: args.music_licence,
          musicCheckedAt: args.music_checked_at,
          finalCaption: args.final_caption,
          comment: args.comment,
          moveToPublished: args.move_to_published,
        });
        return jsonResult({
          ...result.card,
          idempotent_replay: result.idempotent_replay,
        });
      } catch (err) {
        return formatToolError(err, "Failed to record publish");
      }
    }
  );

  server.registerTool(
    "validate_caption",
    {
      description:
        "Validate Instagram caption length (warns above 2,000 chars, fails above 2,200), check that hashtags are separated from caption body, and validate structured mention usernames.",
      inputSchema: {
        card_id: z.string().uuid().optional(),
        ig_caption: z.string().optional(),
        hashtags: z.union([z.array(z.string()), z.string()]).optional(),
        mentions: z.union([z.array(z.string()), z.string()]).optional(),
      },
    },
    async (args) => {
      try {
        let caption = args.ig_caption ?? "";
        let rawTags = args.hashtags;
        let rawMentions = args.mentions;
        if (args.card_id) {
          const card = await cardService.getCardFull(db, auth.groupId, args.card_id);
          if (args.ig_caption === undefined) {
            caption =
              card.copy_fields.find((cf) => cf.field_key === "ig_caption")?.content ??
              card.final_caption ??
              "";
          }
          if (rawTags === undefined) rawTags = card.hashtags;
          if (rawMentions === undefined) rawMentions = card.mentions;
        }
        const hashtags = rawTags !== undefined ? normalizeHashtags(rawTags) : [];
        const mentions = rawMentions !== undefined ? normalizeMentions(rawMentions) : [];
        const validation = validateInstagramCaption({ caption, hashtags, mentions });
        return jsonResult({ ...validation, hashtags, mentions });
      } catch (err) {
        return formatToolError(err, "Caption validation failed");
      }
    }
  );

  server.registerTool(
    "get_card_changes",
    {
      description:
        "Poll recent card activity events and changed cards since a cursor timestamp (plus overdue unpublished cards) without scanning the entire board.",
      inputSchema: {
        since: z.string().optional().describe("ISO timestamp cursor"),
        board_id: z.string().uuid().optional(),
        status: workflowStatusSchema.optional(),
        action: z.string().optional().describe("Filter activity action e.g. card.status_changed"),
        limit: z.number().int().min(1).max(200).optional().default(50),
      },
    },
    async (args) => {
      try {
        const changes = await cardService.getCardChanges(db, auth.groupId, {
          since: args.since,
          boardId: args.board_id,
          status: args.status,
          action: args.action,
          limit: args.limit,
        });
        return jsonResult(changes);
      } catch (err) {
        return formatToolError(err, "Failed to load card changes");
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
