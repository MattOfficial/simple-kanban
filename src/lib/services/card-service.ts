import type { SupabaseClient } from "@supabase/supabase-js";
import { hasCardSessionChanges, type CardSessionChanges } from "@/lib/card-session-batch";
import { dispatchNotifications, type NotifyPayload } from "@/lib/notifications/dispatch";
import { parseHostedImageInput } from "@/lib/hosted-image";
import { detectLinkProvider, formatScheduledBadge, normalizeTimeZone } from "@/lib/utils";
import {
  assertBoardInGroup,
  assertCardInGroup,
  logActivity,
  nextFractionalPosition,
  type ActorContext,
} from "./context";
import { autoArchiveExpiredCardsForGroup } from "./archive-service";
import { createCardTemplate, getGroupDirectory, hydrateCardsForBoard } from "./workspace-service";
import type {
  CardFull,
  CardPriority,
  CopyField,
  CopyFieldType,
  GroupMember,
  TemplateChecklistDef,
  TemplateCopyFieldDef,
} from "@/types/database";

export interface SearchCardsParams {
  boardId?: string;
  query?: string;
  column?: string;
  swimlane?: string;
  assignee?: string;
  label?: string;
  category?: string;
  scheduledFrom?: string;
  scheduledTo?: string;
  includeArchived?: boolean;
  limit?: number;
}

export async function getCardFull(
  db: SupabaseClient,
  groupId: string,
  cardId: string
): Promise<CardFull> {
  const cardMeta = await assertCardInGroup(db, cardId, groupId);
  const [{ data: cardRow }, directory] = await Promise.all([
    db.from("cards").select("*").eq("id", cardMeta.id).single(),
    getGroupDirectory(db, groupId),
  ]);

  if (!cardRow) throw new Error("Card not found");

  const hydrated = await hydrateCardsForBoard(
    db,
    [cardRow as Record<string, unknown>],
    directory.members,
    directory.agents,
    directory.labels,
    directory.categories
  );

  return hydrated[0];
}

export async function searchCards(
  db: SupabaseClient,
  groupId: string,
  params: SearchCardsParams
): Promise<CardFull[]> {
  const { data: boards } = await db
    .from("boards")
    .select("id")
    .eq("group_id", groupId)
    .eq("is_archived", false);

  const allowedBoardIds = (boards ?? []).map((b) => String(b.id));
  if (allowedBoardIds.length === 0) return [];

  const targetBoardIds = params.boardId
    ? allowedBoardIds.filter((id) => id === params.boardId)
    : allowedBoardIds;

  if (targetBoardIds.length === 0) return [];

  if (!params.includeArchived) {
    await autoArchiveExpiredCardsForGroup(db, groupId, params.boardId);
  }

  let queryBuilder = db.from("cards").select("*").in("board_id", targetBoardIds);

  if (!params.includeArchived) {
    queryBuilder = queryBuilder.eq("is_archived", false);
  }
  if (params.scheduledFrom) {
    queryBuilder = queryBuilder.gte("scheduled_at", params.scheduledFrom);
  }
  if (params.scheduledTo) {
    queryBuilder = queryBuilder.lte("scheduled_at", params.scheduledTo);
  }

  const [{ data: cardRows }, directory, { data: cols }, { data: lanes }] = await Promise.all([
    queryBuilder.order("position", { ascending: true }),
    getGroupDirectory(db, groupId),
    db.from("columns").select("*").in("board_id", targetBoardIds),
    db.from("swimlanes").select("*").in("board_id", targetBoardIds),
  ]);

  let cards = await hydrateCardsForBoard(
    db,
    (cardRows ?? []) as Record<string, unknown>[],
    directory.members,
    directory.agents,
    directory.labels,
    directory.categories
  );

  if (params.column) {
    const colTarget = params.column.trim().toLowerCase();
    const matchedColIds = new Set(
      (cols ?? [])
        .filter((c) => c.id === params.column || c.name.toLowerCase() === colTarget)
        .map((c) => c.id)
    );
    cards = cards.filter((c) => matchedColIds.has(c.column_id));
  }

  if (params.swimlane) {
    const laneTarget = params.swimlane.trim().toLowerCase();
    if (laneTarget === "none" || laneTarget === "unassigned") {
      cards = cards.filter((c) => !c.swimlane_id);
    } else {
      const matchedLaneIds = new Set(
        (lanes ?? [])
          .filter((l) => l.id === params.swimlane || l.name.toLowerCase() === laneTarget)
          .map((l) => l.id)
      );
      cards = cards.filter((c) => c.swimlane_id && matchedLaneIds.has(c.swimlane_id));
    }
  }

  if (params.assignee) {
    const target = params.assignee.trim().toLowerCase();
    if (target === "unassigned") {
      cards = cards.filter((c) => c.assignees.length === 0 && !c.assigned_agent_id);
    } else {
      cards = cards.filter(
        (c) =>
          c.assignees.some(
            (u) =>
              u.id === params.assignee ||
              u.email.toLowerCase() === target ||
              u.display_name.toLowerCase().includes(target)
          ) ||
          (c.assigned_agent &&
            (c.assigned_agent.id === params.assignee ||
              c.assigned_agent.name.toLowerCase().includes(target)))
      );
    }
  }

  if (params.label) {
    const target = params.label.trim().toLowerCase();
    cards = cards.filter((c) =>
      c.labels.some((l) => l.id === params.label || l.name.toLowerCase() === target)
    );
  }

  if (params.category) {
    const target = params.category.trim().toLowerCase();
    cards = cards.filter((c) =>
      c.categories.some((cat) => cat.id === params.category || cat.name.toLowerCase() === target)
    );
  }

  if (params.query) {
    const q = params.query.trim().toLowerCase();
    cards = cards.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.copy_fields.some(
          (cf) => cf.content.toLowerCase().includes(q) || cf.label.toLowerCase().includes(q)
        )
    );
  }

  const limit = Math.min(Math.max(params.limit ?? 50, 1), 200);
  return cards.slice(0, limit);
}

export interface CreateCardInput {
  boardId: string;
  columnId: string;
  swimlaneId?: string | null;
  title: string;
  description?: string;
  priority?: CardPriority;
  scheduledAt?: string | null;
  hasSpecificTime?: boolean;
  assigneeIds?: string[];
  assignedAgentId?: string | null;
  labelIds?: string[];
  categoryIds?: string[];
  templateId?: string | null;
  isCompleted?: boolean;
  coverImageUrl?: string | null;
  coverImageWidth?: number | null;
  coverImageHeight?: number | null;
  showCoverPreview?: boolean;
  copyFields?: Array<{
    field_key: string;
    label: string;
    content: string;
    field_type?: CopyFieldType;
    char_limit?: number | null;
  }>;
  checklists?: Array<{ title: string; items: string[] }>;
  links?: Array<{ label: string; url: string }>;
}

function normalizeHostedCoverInput(params: {
  coverImageUrl?: string | null;
  coverImageWidth?: number | null;
  coverImageHeight?: number | null;
}): {
  url: string | null;
  width: number | null;
  height: number | null;
} {
  if (params.coverImageUrl === undefined || params.coverImageUrl === null) {
    return {
      url: null,
      width: params.coverImageWidth ?? null,
      height: params.coverImageHeight ?? null,
    };
  }

  const trimmed = params.coverImageUrl.trim();
  if (!trimmed) {
    return { url: null, width: null, height: null };
  }

  const parsed = parseHostedImageInput(trimmed);
  if (!parsed) {
    throw new Error(
      "Invalid hosted image URL. Paste an http(s) URL or Markdown image link."
    );
  }

  return {
    url: parsed.url,
    width: params.coverImageWidth ?? parsed.width,
    height: params.coverImageHeight ?? parsed.height,
  };
}

export async function createCard(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  input: CreateCardInput
): Promise<CardFull> {
  await assertBoardInGroup(db, input.boardId, groupId);

  const [{ data: existingInCol }, { data: targetCol }] = await Promise.all([
    db
      .from("cards")
      .select("position")
      .eq("column_id", input.columnId)
      .eq("is_archived", false),
    db
      .from("columns")
      .select("id, is_done_column")
      .eq("id", input.columnId)
      .maybeSingle(),
  ]);

  const position = nextFractionalPosition((existingInCol ?? []).map((r) => Number(r.position)));
  const completedAt =
    input.isCompleted || Boolean(targetCol?.is_done_column) ? new Date().toISOString() : null;

  // Optional template merge
  let labelIds = [...(input.labelIds ?? [])];
  let categoryIds = [...(input.categoryIds ?? [])];
  let descriptionText = input.description ?? "";
  const copyFieldsToCreate = [...(input.copyFields ?? [])];
  let checklistsToCreate = [...(input.checklists ?? [])];

  if (input.templateId) {
    const { data: tpl } = await db
      .from("card_templates")
      .select("*")
      .eq("id", input.templateId)
      .eq("board_id", input.boardId)
      .maybeSingle();

    if (tpl) {
      labelIds = [...new Set([...labelIds, ...((tpl.default_label_ids as string[]) ?? [])])];
      categoryIds = [...new Set([...categoryIds, ...((tpl.default_category_ids as string[]) ?? [])])];
      if (!descriptionText.trim() && typeof tpl.default_description === "string" && tpl.default_description) {
        descriptionText = tpl.default_description;
      }
      const existingKeys = new Set(copyFieldsToCreate.map((cf) => cf.field_key));
      const tplFields = (tpl.default_copy_fields as TemplateCopyFieldDef[]) ?? [];
      for (const f of tplFields) {
        if (!existingKeys.has(f.field_key)) {
          copyFieldsToCreate.push({
            field_key: f.field_key,
            label: f.label,
            content: f.default_value ?? "",
            field_type: f.field_type,
            char_limit: f.char_limit,
          });
        }
      }
      const tplChecklists = (tpl.default_checklists as TemplateChecklistDef[]) ?? [];
      if (checklistsToCreate.length === 0) {
        checklistsToCreate = tplChecklists;
      }
    }
  }

  const hasHostedCoverInput =
    input.coverImageUrl !== undefined &&
    input.coverImageUrl !== null &&
    input.coverImageUrl.trim() !== "";
  const normalizedCover = hasHostedCoverInput
    ? normalizeHostedCoverInput({
        coverImageUrl: input.coverImageUrl,
        coverImageWidth: input.coverImageWidth,
        coverImageHeight: input.coverImageHeight,
      })
    : { url: null, width: null, height: null };

  const insertPayload: Record<string, unknown> = {
    board_id: input.boardId,
    column_id: input.columnId,
    swimlane_id: input.swimlaneId ?? null,
    position,
    title: input.title.trim(),
    description: descriptionText,
    priority: input.priority ?? "medium",
    scheduled_at: input.scheduledAt ?? null,
    has_specific_time: input.hasSpecificTime ?? false,
    completed_at: completedAt,
    archived_at: null,
    created_by_user_id: actor.kind === "user" ? actor.userId : null,
    created_by_agent_id: actor.kind === "agent" ? actor.agentId : null,
    assigned_agent_id: input.assignedAgentId ?? null,
  };

  if (normalizedCover.url) {
    insertPayload.cover_image_url = normalizedCover.url;
    insertPayload.cover_image_width = normalizedCover.width;
    insertPayload.cover_image_height = normalizedCover.height;
    insertPayload.show_cover_preview = input.showCoverPreview ?? true;
  } else if (input.showCoverPreview !== undefined) {
    insertPayload.show_cover_preview = input.showCoverPreview;
  }

  const { data: card, error } = await db
    .from("cards")
    .insert(insertPayload)
    .select("*")
    .single();

  if (error || !card) throw new Error(error?.message ?? "Failed to create card");

  const parallelInserts: PromiseLike<unknown>[] = [];

  if (input.assigneeIds && input.assigneeIds.length > 0) {
    parallelInserts.push(
      db
        .from("card_assignees")
        .insert(input.assigneeIds.map((uid) => ({ card_id: card.id, user_id: uid })))
    );
  }

  if (labelIds.length > 0) {
    parallelInserts.push(
      db.from("card_labels").insert(labelIds.map((lid) => ({ card_id: card.id, label_id: lid })))
    );
  }

  if (categoryIds.length > 0) {
    parallelInserts.push(
      db
        .from("card_categories")
        .insert(categoryIds.map((cid) => ({ card_id: card.id, category_id: cid })))
    );
  }

  if (copyFieldsToCreate.length > 0) {
    parallelInserts.push(
      db.from("card_copy_fields").insert(
        copyFieldsToCreate.map((cf, idx) => ({
          card_id: card.id,
          field_key: cf.field_key,
          label: cf.label,
          content: cf.content,
          field_type: cf.field_type ?? "multiline",
          char_limit: cf.char_limit ?? null,
          position: (idx + 1) * 1000,
        }))
      )
    );
  }

  if (input.links && input.links.length > 0) {
    parallelInserts.push(
      db.from("card_links").insert(
        input.links.map((lk, idx) => ({
          card_id: card.id,
          label: lk.label,
          url: lk.url,
          provider: detectLinkProvider(lk.url),
          position: (idx + 1) * 1000,
        }))
      )
    );
  }

  parallelInserts.push(
    logActivity(db, {
      groupId,
      boardId: input.boardId,
      cardId: card.id,
      actor,
      action: "card.created",
      metadata: { title: card.title },
    })
  );

  await Promise.all(parallelInserts);

  for (let i = 0; i < checklistsToCreate.length; i++) {
    const clDef = checklistsToCreate[i];
    const { data: cl } = await db
      .from("checklists")
      .insert({ card_id: card.id, title: clDef.title, position: (i + 1) * 1000 })
      .select("*")
      .single();

    if (cl && clDef.items.length > 0) {
      await db.from("checklist_items").insert(
        clDef.items.map((text, idx) => ({
          checklist_id: cl.id,
          text,
          position: (idx + 1) * 1000,
        }))
      );
    }
  }

  const actorName = actor.kind === "user" ? actor.displayName : `${actor.agentName} (AI)`;
  const allAssignees = [...new Set(input.assigneeIds ?? [])];
  const otherAssignees = allAssignees.filter(
    (uid) => actor.kind !== "user" || uid !== actor.userId
  );

  await dispatchNotifications({
    groupId,
    cardId: card.id,
    recipientUserIds: otherAssignees,
    type: otherAssignees.length > 0 ? "assigned" : actor.kind === "agent" ? "agent_update" : "moved",
    title:
      otherAssignees.length > 0 ? `Assigned: ${card.title}` : `New Ticket: ${card.title}`,
    body:
      otherAssignees.length > 0
        ? `${actorName} assigned you to "${card.title}".`
        : `${actorName} created "${card.title}".`,
    groupTitle:
      allAssignees.length > 0 ? `New Ticket Assigned: ${card.title}` : `New Ticket: ${card.title}`,
    groupBodyTemplate:
      allAssignees.length > 0
        ? `${actorName} created "${card.title}" and assigned it to {{mentions}}.`
        : undefined,
    mentionUserIds: allAssignees,
    actionPath: `/boards/${input.boardId}?card=${card.id}`,
    db,
  });

  return getCardFull(db, groupId, card.id);
}

async function notifyCardMoved(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string,
  boardId: string,
  cardTitle: string,
  targetColumnId: string,
  knownColumnName?: string
) {
  let colName = knownColumnName;
  if (!colName) {
    const { data: col } = await db
      .from("columns")
      .select("name")
      .eq("id", targetColumnId)
      .maybeSingle();
    colName = col?.name ?? undefined;
  }
  if (!colName) return;

  const { data: assignees } = await db
    .from("card_assignees")
    .select("user_id")
    .eq("card_id", cardId);
  const allAssigneeIds = [...new Set((assignees ?? []).map((a) => String(a.user_id)))];
  const recipientIds = allAssigneeIds.filter(
    (uid) => actor.kind !== "user" || uid !== actor.userId
  );

  const actorName = actor.kind === "user" ? actor.displayName : `${actor.agentName} (AI)`;
  await dispatchNotifications({
    groupId,
    cardId,
    recipientUserIds: recipientIds,
    type: "moved",
    title: `Moved to ${colName}: ${cardTitle}`,
    body: `${actorName} moved "${cardTitle}" to ${colName}.`,
    groupBodyTemplate:
      allAssigneeIds.length > 0
        ? `${actorName} moved "${cardTitle}" to ${colName} (Assigned: {{mentions}}).`
        : undefined,
    mentionUserIds: allAssigneeIds,
    actionPath: `/boards/${boardId}?card=${cardId}`,
    db,
  });
}

export async function updateCard(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string,
  patch: {
    title?: string;
    description?: string;
    priority?: CardPriority;
    columnId?: string;
    swimlaneId?: string | null;
    position?: number;
    scheduledAt?: string | null;
    hasSpecificTime?: boolean;
    coverAttachmentId?: string | null;
    coverImageUrl?: string | null;
    coverImageWidth?: number | null;
    coverImageHeight?: number | null;
    showCoverPreview?: boolean;
    isCompleted?: boolean;
    isArchived?: boolean;
    assigneeIds?: string[];
    assignedAgentId?: string | null;
    labelIds?: string[];
    categoryIds?: string[];
  },
  options?: { notify?: boolean }
): Promise<CardFull> {
  const shouldNotify = options?.notify !== false;
  const existing = await assertCardInGroup(db, cardId, groupId);

  const updateFields: Record<string, unknown> = {};
  if (patch.title !== undefined) updateFields.title = patch.title.trim();
  if (patch.description !== undefined) updateFields.description = patch.description;
  if (patch.priority !== undefined) updateFields.priority = patch.priority;
  if (patch.columnId !== undefined) updateFields.column_id = patch.columnId;
  if (patch.swimlaneId !== undefined) updateFields.swimlane_id = patch.swimlaneId;
  if (patch.position !== undefined) updateFields.position = patch.position;
  if (patch.scheduledAt !== undefined) updateFields.scheduled_at = patch.scheduledAt;
  if (patch.hasSpecificTime !== undefined) updateFields.has_specific_time = patch.hasSpecificTime;
  if (patch.coverAttachmentId !== undefined) updateFields.cover_attachment_id = patch.coverAttachmentId;
  if (patch.coverImageUrl !== undefined) {
    const normalizedCover = normalizeHostedCoverInput({
      coverImageUrl: patch.coverImageUrl,
      coverImageWidth: patch.coverImageWidth,
      coverImageHeight: patch.coverImageHeight,
    });
    updateFields.cover_image_url = normalizedCover.url;
    updateFields.cover_image_width = normalizedCover.width;
    updateFields.cover_image_height = normalizedCover.height;
  } else {
    if (patch.coverImageWidth !== undefined) updateFields.cover_image_width = patch.coverImageWidth;
    if (patch.coverImageHeight !== undefined) updateFields.cover_image_height = patch.coverImageHeight;
  }
  if (patch.showCoverPreview !== undefined) updateFields.show_cover_preview = patch.showCoverPreview;
  if (patch.assignedAgentId !== undefined) updateFields.assigned_agent_id = patch.assignedAgentId;

  const effectiveColumnId = patch.columnId ?? existing.column_id;
  let oldColIsDone = false;
  let newColIsDone = false;
  if (
    (patch.columnId !== undefined && patch.columnId !== existing.column_id) ||
    patch.isArchived !== undefined
  ) {
    const colIdsToCheck = [...new Set([existing.column_id, effectiveColumnId])];
    const { data: colRows } = await db
      .from("columns")
      .select("id, is_done_column")
      .in("id", colIdsToCheck);
    const colDoneMap = new Map(
      (colRows ?? []).map((c) => [String(c.id), Boolean(c.is_done_column)])
    );
    oldColIsDone = colDoneMap.get(existing.column_id) ?? false;
    newColIsDone = colDoneMap.get(effectiveColumnId) ?? false;
  }

  if (patch.columnId !== undefined && patch.columnId !== existing.column_id) {
    if (newColIsDone) {
      updateFields.completed_at = existing.completed_at ?? new Date().toISOString();
    } else if (oldColIsDone) {
      updateFields.completed_at = null;
    }
  }

  if (patch.isCompleted !== undefined) {
    updateFields.completed_at = patch.isCompleted
      ? existing.completed_at ?? new Date().toISOString()
      : null;
  }

  if (patch.isArchived !== undefined) {
    if (patch.isArchived) {
      updateFields.is_archived = true;
      updateFields.archived_at = new Date().toISOString();
    } else {
      updateFields.is_archived = false;
      updateFields.archived_at = null;
      if (patch.isCompleted === undefined) {
        updateFields.completed_at = newColIsDone ? new Date().toISOString() : null;
      } else if (patch.isCompleted) {
        updateFields.completed_at = new Date().toISOString();
      }
    }
  }

  if (Object.keys(updateFields).length > 0) {
    const { error } = await db.from("cards").update(updateFields).eq("id", cardId);
    if (error) throw new Error(error.message);
  }

  if (patch.assigneeIds !== undefined) {
    const { data: prevAssignees } = await db
      .from("card_assignees")
      .select("user_id")
      .eq("card_id", cardId);
    const prevSet = new Set((prevAssignees ?? []).map((a) => String(a.user_id)));

    await db.from("card_assignees").delete().eq("card_id", cardId);
    if (patch.assigneeIds.length > 0) {
      await db.from("card_assignees").insert(
        patch.assigneeIds.map((uid) => ({ card_id: cardId, user_id: uid }))
      );
    }

    const newlyAddedAll = [...new Set(patch.assigneeIds)].filter((uid) => !prevSet.has(uid));
    const newlyAddedOther = newlyAddedAll.filter(
      (uid) => actor.kind !== "user" || uid !== actor.userId
    );
    if (shouldNotify && newlyAddedAll.length > 0) {
      const cardTitle = patch.title ?? existing.title;
      const actorName = actor.kind === "user" ? actor.displayName : `${actor.agentName} (AI)`;
      await dispatchNotifications({
        groupId,
        cardId,
        recipientUserIds: newlyAddedOther,
        type: "assigned",
        title: `Assigned: ${cardTitle}`,
        body: `${actorName} assigned you to "${cardTitle}".`,
        groupBodyTemplate: `${actorName} assigned {{mentions}} to "${cardTitle}".`,
        mentionUserIds: newlyAddedAll,
        actionPath: `/boards/${existing.board_id}?card=${cardId}`,
        db,
      });
    }
  }

  if (patch.labelIds !== undefined) {
    await db.from("card_labels").delete().eq("card_id", cardId);
    if (patch.labelIds.length > 0) {
      await db.from("card_labels").insert(
        patch.labelIds.map((lid) => ({ card_id: cardId, label_id: lid }))
      );
    }
  }

  if (patch.categoryIds !== undefined) {
    await db.from("card_categories").delete().eq("card_id", cardId);
    if (patch.categoryIds.length > 0) {
      await db.from("card_categories").insert(
        patch.categoryIds.map((cid) => ({ card_id: cardId, category_id: cid }))
      );
    }
  }

  if (shouldNotify && patch.columnId && patch.columnId !== existing.column_id) {
    await notifyCardMoved(
      db,
      groupId,
      actor,
      cardId,
      existing.board_id,
      patch.title ?? existing.title,
      patch.columnId
    );
  }

  await logActivity(db, {
    groupId,
    boardId: existing.board_id,
    cardId,
    actor,
    action: "card.updated",
    metadata: { fields: Object.keys(patch) },
  });

  return getCardFull(db, groupId, cardId);
}

export async function moveCard(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string,
  target: {
    boardId?: string;
    boardName?: string;
    columnId?: string;
    columnName?: string;
    swimlaneId?: string | null;
    swimlaneName?: string | null;
    position?: number | "top" | "bottom";
  },
  options?: { notify?: boolean }
): Promise<CardFull> {
  const shouldNotify = options?.notify !== false;
  const existing = await assertCardInGroup(db, cardId, groupId);

  let destinationBoardId = existing.board_id;
  let destinationBoardName = "";

  if (target.boardId || target.boardName) {
    const { data: groupBoards } = await db
      .from("boards")
      .select("id, name")
      .eq("group_id", groupId)
      .eq("is_archived", false);

    const matchedBoard = (groupBoards ?? []).find((b) =>
      target.boardId
        ? b.id === target.boardId
        : b.name.toLowerCase() === target.boardName!.trim().toLowerCase()
    );
    if (!matchedBoard) {
      throw new Error(
        target.boardName
          ? `Board "${target.boardName}" not found in this group`
          : "Target board does not belong to this group"
      );
    }
    destinationBoardId = matchedBoard.id;
    destinationBoardName = matchedBoard.name;
  }

  const switchingBoards = destinationBoardId !== existing.board_id;
  let targetColumnId = target.columnId ?? (switchingBoards ? "" : existing.column_id);
  let targetColumnLabel = "";
  let targetColIsDone = false;

  const { data: sourceColRow } = await db
    .from("columns")
    .select("id, is_done_column")
    .eq("id", existing.column_id)
    .maybeSingle();
  const sourceColIsDone = Boolean(sourceColRow?.is_done_column);

  if (target.columnName) {
    const { data: cols } = await db
      .from("columns")
      .select("id, name, is_done_column")
      .eq("board_id", destinationBoardId);
    const match = (cols ?? []).find(
      (c) => c.name.toLowerCase() === target.columnName!.trim().toLowerCase()
    );
    if (!match) {
      throw new Error(`Column "${target.columnName}" not found on target board`);
    }
    targetColumnId = match.id;
    targetColumnLabel = match.name;
    targetColIsDone = Boolean(match.is_done_column);
  } else if (target.columnId) {
    const { data: col } = await db
      .from("columns")
      .select("id, name, is_done_column")
      .eq("id", target.columnId)
      .eq("board_id", destinationBoardId)
      .maybeSingle();
    if (!col) throw new Error("Target column does not belong to the target board");
    targetColumnLabel = col.name;
    targetColIsDone = Boolean(col.is_done_column);
  } else if (switchingBoards) {
    const { data: firstCols } = await db
      .from("columns")
      .select("id, name, is_done_column")
      .eq("board_id", destinationBoardId)
      .order("position", { ascending: true })
      .limit(1);
    const firstCol = firstCols?.[0];
    if (!firstCol) {
      throw new Error("Target board has no columns yet. Add at least one column before moving tickets there.");
    }
    targetColumnId = firstCol.id;
    targetColumnLabel = firstCol.name;
    targetColIsDone = Boolean(firstCol.is_done_column);
  } else {
    targetColIsDone = sourceColIsDone;
  }

  let targetSwimlaneId: string | null | undefined = target.swimlaneId;
  if (target.swimlaneName !== undefined) {
    if (target.swimlaneName === null || target.swimlaneName === "") {
      targetSwimlaneId = null;
    } else {
      const { data: lanes } = await db
        .from("swimlanes")
        .select("id, name")
        .eq("board_id", destinationBoardId);
      const laneMatch = (lanes ?? []).find(
        (l) => l.name.toLowerCase() === target.swimlaneName!.trim().toLowerCase()
      );
      if (!laneMatch) {
        throw new Error(`Swimlane "${target.swimlaneName}" not found on target board`);
      }
      targetSwimlaneId = laneMatch.id;
    }
  } else if (switchingBoards && targetSwimlaneId === undefined) {
    // Do not retain a swimlane ID belonging to the previous board.
    targetSwimlaneId = null;
  }

  let nextPos: number;
  if (typeof target.position === "number") {
    nextPos = target.position;
  } else {
    const { data: siblings } = await db
      .from("cards")
      .select("position")
      .eq("column_id", targetColumnId)
      .eq("is_archived", false)
      .neq("id", cardId);
    const positions = (siblings ?? []).map((s) => Number(s.position));
    if (target.position === "top") {
      nextPos = positions.length > 0 ? Math.min(...positions) / 2 : 1000;
    } else {
      nextPos = nextFractionalPosition(positions);
    }
  }

  const updatePayload: Record<string, unknown> = {
    column_id: targetColumnId,
    position: nextPos,
  };
  if (switchingBoards) {
    updatePayload.board_id = destinationBoardId;
  }
  if (targetSwimlaneId !== undefined) {
    updatePayload.swimlane_id = targetSwimlaneId;
  }
  if (targetColIsDone) {
    updatePayload.completed_at = existing.completed_at ?? new Date().toISOString();
  } else if (sourceColIsDone) {
    updatePayload.completed_at = null;
  }

  const { error } = await db.from("cards").update(updatePayload).eq("id", cardId);
  if (error) throw new Error(error.message);

  await logActivity(db, {
    groupId,
    boardId: destinationBoardId,
    cardId,
    actor,
    action: switchingBoards ? "card.moved_board" : "card.moved",
    metadata: {
      from_board_id: existing.board_id,
      board_id: destinationBoardId,
      board_name: destinationBoardName || undefined,
      column_id: targetColumnId,
      column_name: targetColumnLabel,
    },
  });

  if (shouldNotify && (targetColumnId !== existing.column_id || switchingBoards)) {
    await notifyCardMoved(
      db,
      groupId,
      actor,
      cardId,
      destinationBoardId,
      existing.title,
      targetColumnId,
      targetColumnLabel || undefined
    );
  }

  return getCardFull(db, groupId, cardId);
}

export async function upsertCopyFields(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string,
  fields: Array<{
    field_key: string;
    label?: string;
    content: string;
    field_type?: CopyFieldType;
    char_limit?: number | null;
  }>
): Promise<CopyField[]> {
  const existing = await assertCardInGroup(db, cardId, groupId);
  const { data: currentFields } = await db
    .from("card_copy_fields")
    .select("*")
    .eq("card_id", cardId)
    .order("position", { ascending: true });

  const currentMap = new Map<string, CopyField>();
  (currentFields ?? []).forEach((f) => currentMap.set(f.field_key, f as CopyField));

  let maxPos =
    (currentFields ?? []).reduce((m, f) => Math.max(m, Number(f.position)), 0) || 0;

  for (const field of fields) {
    const prev = currentMap.get(field.field_key);
    if (prev) {
      await db
        .from("card_copy_fields")
        .update({
          label: field.label ?? prev.label,
          content: field.content,
          field_type: field.field_type ?? prev.field_type,
          char_limit: field.char_limit !== undefined ? field.char_limit : prev.char_limit,
        })
        .eq("id", prev.id);
    } else {
      maxPos += 1000;
      await db.from("card_copy_fields").insert({
        card_id: cardId,
        field_key: field.field_key,
        label: field.label ?? field.field_key,
        content: field.content,
        field_type: field.field_type ?? "multiline",
        char_limit: field.char_limit ?? null,
        position: maxPos,
      });
    }
  }

  await logActivity(db, {
    groupId,
    boardId: existing.board_id,
    cardId,
    actor,
    action: "card.copy_fields_updated",
    metadata: { keys: fields.map((f) => f.field_key) },
  });

  const { data: updated } = await db
    .from("card_copy_fields")
    .select("*")
    .eq("card_id", cardId)
    .order("position", { ascending: true });

  return (updated ?? []) as CopyField[];
}

export async function deleteCopyField(
  db: SupabaseClient,
  groupId: string,
  cardId: string,
  fieldKey: string
) {
  await assertCardInGroup(db, cardId, groupId);
  const { error } = await db
    .from("card_copy_fields")
    .delete()
    .eq("card_id", cardId)
    .eq("field_key", fieldKey);
  if (error) throw new Error(error.message);
}

export async function addChecklist(
  db: SupabaseClient,
  groupId: string,
  cardId: string,
  title: string,
  items: string[] = []
) {
  await assertCardInGroup(db, cardId, groupId);
  const { data: existing } = await db
    .from("checklists")
    .select("position")
    .eq("card_id", cardId);
  const position = nextFractionalPosition((existing ?? []).map((r) => Number(r.position)));

  const { data: cl, error } = await db
    .from("checklists")
    .insert({ card_id: cardId, title: title.trim(), position })
    .select("*")
    .single();
  if (error || !cl) throw new Error(error?.message ?? "Failed to add checklist");

  if (items.length > 0) {
    await db.from("checklist_items").insert(
      items.map((text, idx) => ({
        checklist_id: cl.id,
        text: text.trim(),
        position: (idx + 1) * 1000,
      }))
    );
  }
  return cl;
}

export async function addChecklistItem(
  db: SupabaseClient,
  groupId: string,
  checklistId: string,
  text: string
) {
  const { data: cl } = await db
    .from("checklists")
    .select("id, card_id")
    .eq("id", checklistId)
    .maybeSingle();
  if (!cl) throw new Error("Checklist not found");
  await assertCardInGroup(db, cl.card_id, groupId);

  const { data: existing } = await db
    .from("checklist_items")
    .select("position")
    .eq("checklist_id", checklistId);
  const position = nextFractionalPosition((existing ?? []).map((r) => Number(r.position)));

  const { data, error } = await db
    .from("checklist_items")
    .insert({ checklist_id: checklistId, text: text.trim(), position })
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to add checklist item");
  return data;
}

export async function toggleChecklistItem(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  itemId: string,
  isCompleted: boolean
) {
  const { data: item } = await db
    .from("checklist_items")
    .select("id, checklist_id, checklists!inner(card_id)")
    .eq("id", itemId)
    .maybeSingle();
  if (!item) throw new Error("Checklist item not found");
  const clRef = Array.isArray(item.checklists) ? item.checklists[0] : item.checklists;
  await assertCardInGroup(db, (clRef as { card_id: string }).card_id, groupId);

  const { data, error } = await db
    .from("checklist_items")
    .update({
      is_completed: isCompleted,
      completed_by: isCompleted && actor.kind === "user" ? actor.userId : null,
      completed_at: isCompleted ? new Date().toISOString() : null,
    })
    .eq("id", itemId)
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to toggle checklist item");
  return data;
}

export async function deleteChecklist(db: SupabaseClient, groupId: string, checklistId: string) {
  const { data: cl } = await db
    .from("checklists")
    .select("id, card_id")
    .eq("id", checklistId)
    .maybeSingle();
  if (!cl) throw new Error("Checklist not found");
  await assertCardInGroup(db, cl.card_id, groupId);
  const { error } = await db.from("checklists").delete().eq("id", checklistId);
  if (error) throw new Error(error.message);
}

export async function deleteChecklistItem(db: SupabaseClient, groupId: string, itemId: string) {
  const { data: item } = await db
    .from("checklist_items")
    .select("id, checklists!inner(card_id)")
    .eq("id", itemId)
    .maybeSingle();
  if (!item) throw new Error("Checklist item not found");
  const clRef = Array.isArray(item.checklists) ? item.checklists[0] : item.checklists;
  await assertCardInGroup(db, (clRef as { card_id: string }).card_id, groupId);
  const { error } = await db.from("checklist_items").delete().eq("id", itemId);
  if (error) throw new Error(error.message);
}

export async function addCardLink(
  db: SupabaseClient,
  groupId: string,
  cardId: string,
  label: string,
  url: string
) {
  await assertCardInGroup(db, cardId, groupId);
  const { data: existing } = await db.from("card_links").select("position").eq("card_id", cardId);
  const position = nextFractionalPosition((existing ?? []).map((r) => Number(r.position)));

  const { data, error } = await db
    .from("card_links")
    .insert({
      card_id: cardId,
      label: label.trim(),
      url: url.trim(),
      provider: detectLinkProvider(url),
      position,
    })
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to add link");
  return data;
}

export async function deleteCardLink(db: SupabaseClient, groupId: string, linkId: string) {
  const { data: lk } = await db
    .from("card_links")
    .select("id, card_id")
    .eq("id", linkId)
    .maybeSingle();
  if (!lk) throw new Error("Link not found");
  await assertCardInGroup(db, lk.card_id, groupId);
  const { error } = await db.from("card_links").delete().eq("id", linkId);
  if (error) throw new Error(error.message);
}

function extractMentionedUserIds(bodies: string[], members: GroupMember[]): string[] {
  if (bodies.length === 0) return [];
  const lowerCombined = bodies.map((b) => b.toLowerCase()).join("\n");
  return members
    .filter((m) => {
      if (!m.profile) return false;
      const byDisplay = lowerCombined.includes(`@${m.profile.display_name.toLowerCase()}`);
      const byTgHandle = m.profile.telegram_username
        ? lowerCombined.includes(`@${m.profile.telegram_username.toLowerCase()}`)
        : false;
      return byDisplay || byTgHandle;
    })
    .map((m) => m.user_id);
}

export async function addCardComment(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string,
  body: string,
  options?: { notify?: boolean }
) {
  const shouldNotify = options?.notify !== false;
  const card = await assertCardInGroup(db, cardId, groupId);
  const { data, error } = await db
    .from("card_comments")
    .insert({
      card_id: cardId,
      author_user_id: actor.kind === "user" ? actor.userId : null,
      author_agent_id: actor.kind === "agent" ? actor.agentId : null,
      body: body.trim(),
    })
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to post comment");

  await logActivity(db, {
    groupId,
    boardId: card.board_id,
    cardId,
    actor,
    action: "card.commented",
  });

  if (shouldNotify) {
    // Notify card assignees (and any @mentioned display name)
    const [{ data: assignees }, directory] = await Promise.all([
      db.from("card_assignees").select("user_id").eq("card_id", cardId),
      getGroupDirectory(db, groupId),
    ]);

    const mentionedIds = extractMentionedUserIds([body], directory.members);

    const targetIds = [
      ...new Set([
        ...(assignees ?? []).map((a) => String(a.user_id)),
        ...mentionedIds,
      ]),
    ];
    const recipients = targetIds.filter((uid) => actor.kind !== "user" || uid !== actor.userId);

    const actorName = actor.kind === "user" ? actor.displayName : `${actor.agentName} (AI)`;
    const commentSnippet = body.trim().slice(0, 140);
    await dispatchNotifications({
      groupId,
      cardId,
      recipientUserIds: recipients,
      type: "mentioned",
      title: `Comment on ${card.title}`,
      body: `${actorName}: ${commentSnippet}`,
      groupBodyTemplate:
        targetIds.length > 0 ? `${actorName}: ${commentSnippet} (cc: {{mentions}})` : undefined,
      mentionUserIds: targetIds,
      actionPath: `/boards/${card.board_id}?card=${cardId}`,
      db,
    });
  }

  return data;
}

function summarizeList(items: string[], max = 3): string {
  const clean = items.map((s) => s.trim()).filter(Boolean);
  if (clean.length <= max) return clean.join(", ");
  return `${clean.slice(0, max).join(", ")} (+${clean.length - max} more)`;
}

function buildBatchChangeLines(
  changes: CardSessionChanges,
  resolveName: (uid: string) => string,
  options?: {
    recipientUserId?: string;
    useGroupMentionsPlaceholder?: boolean;
    timeZone?: string | null;
  }
): string[] {
  const lines: string[] = [];
  const addedIds = changes.addedAssigneeIds ?? [];
  const removedIds = changes.removedAssigneeIds ?? [];

  if (addedIds.length > 0) {
    if (options?.useGroupMentionsPlaceholder) {
      lines.push("• Assigned to {{mentions}}");
    } else if (options?.recipientUserId && addedIds.includes(options.recipientUserId)) {
      const others = addedIds.filter((id) => id !== options.recipientUserId);
      lines.push(
        others.length > 0
          ? `• Assigned to you and ${others.map(resolveName).join(", ")}`
          : "• Assigned to you"
      );
    } else {
      lines.push(`• Assigned to ${addedIds.map(resolveName).join(", ")}`);
    }
  }

  if (removedIds.length > 0) {
    lines.push(`• Unassigned ${removedIds.map(resolveName).join(", ")}`);
  }

  if (changes.assignedAgentName !== undefined) {
    lines.push(`• AI Agent: ${changes.assignedAgentName || "None (Human Queue)"}`);
  }

  if (changes.movedBoard) {
    const colSuffix = changes.movedBoard.toColumnName ? ` (${changes.movedBoard.toColumnName})` : "";
    lines.push(`• Moved to board ${changes.movedBoard.toBoardName}${colSuffix}`);
  } else if (changes.columnChange) {
    const doneSuffix =
      changes.completedChange === true && changes.columnChange.toIsDone ? " (Finished)" : "";
    lines.push(`• Moved to ${changes.columnChange.toName}${doneSuffix}`);
  }

  if (changes.swimlaneChange) {
    lines.push(`• Swimlane: ${changes.swimlaneChange.toName || "None"}`);
  }

  if (changes.completedChange !== undefined && !(changes.completedChange === true && changes.columnChange?.toIsDone)) {
    lines.push(changes.completedChange ? "• Marked finished" : "• Reopened ticket");
  }

  if (changes.archivedChange !== undefined) {
    lines.push(changes.archivedChange ? "• Archived ticket" : "• Restored ticket to board");
  }

  if (changes.titleChange) {
    lines.push(`• Renamed to "${changes.titleChange.to}"`);
  }

  if (changes.descriptionChanged) {
    lines.push("• Updated production notes");
  }

  if (changes.priorityChange) {
    const p = changes.priorityChange.to;
    lines.push(`• Priority set to ${p.charAt(0).toUpperCase()}${p.slice(1)}`);
  }

  if (changes.scheduleChange) {
    if (changes.scheduleChange.scheduledAt) {
      const effectiveTimeZone = normalizeTimeZone(
        options?.timeZone ?? changes.scheduleChange.timeZone
      );
      const formatted = formatScheduledBadge(
        changes.scheduleChange.scheduledAt,
        changes.scheduleChange.hasSpecificTime,
        effectiveTimeZone
      );
      lines.push(`• Scheduled for ${formatted || changes.scheduleChange.scheduledAt}`);
    } else {
      lines.push("• Cleared scheduled date");
    }
  }

  if (changes.addedCategoryNames?.length) {
    lines.push(`• Added categories: ${summarizeList(changes.addedCategoryNames)}`);
  }
  if (changes.removedCategoryNames?.length) {
    lines.push(`• Removed categories: ${summarizeList(changes.removedCategoryNames)}`);
  }
  if (changes.addedLabelNames?.length) {
    lines.push(`• Added labels: ${summarizeList(changes.addedLabelNames)}`);
  }
  if (changes.removedLabelNames?.length) {
    lines.push(`• Removed labels: ${summarizeList(changes.removedLabelNames)}`);
  }
  if (changes.updatedCopyFieldLabels?.length) {
    lines.push(`• Updated copy: ${summarizeList(changes.updatedCopyFieldLabels)}`);
  }
  if (changes.removedCopyFieldLabels?.length) {
    lines.push(`• Removed copy: ${summarizeList(changes.removedCopyFieldLabels)}`);
  }
  if (changes.addedChecklistTitles?.length) {
    const n = changes.addedChecklistTitles.length;
    lines.push(`• Added checklist${n > 1 ? "s" : ""}: ${summarizeList(changes.addedChecklistTitles)}`);
  }
  if (changes.removedChecklistTitles?.length) {
    const n = changes.removedChecklistTitles.length;
    lines.push(`• Removed checklist${n > 1 ? "s" : ""}: ${summarizeList(changes.removedChecklistTitles)}`);
  }
  if (changes.completedChecklistItems?.length) {
    const n = changes.completedChecklistItems.length;
    lines.push(`• Checked ${n} item${n > 1 ? "s" : ""}: ${summarizeList(changes.completedChecklistItems)}`);
  }
  if (changes.uncheckedChecklistItems?.length) {
    const n = changes.uncheckedChecklistItems.length;
    lines.push(`• Unchecked ${n} item${n > 1 ? "s" : ""}: ${summarizeList(changes.uncheckedChecklistItems)}`);
  }
  if (changes.addedChecklistItems?.length) {
    const n = changes.addedChecklistItems.length;
    lines.push(`• Added ${n} checklist item${n > 1 ? "s" : ""}: ${summarizeList(changes.addedChecklistItems)}`);
  }
  if (changes.removedChecklistItems?.length) {
    const n = changes.removedChecklistItems.length;
    lines.push(`• Removed ${n} checklist item${n > 1 ? "s" : ""}`);
  }
  if (changes.addedLinkLabels?.length) {
    const n = changes.addedLinkLabels.length;
    lines.push(`• Added link${n > 1 ? "s" : ""}: ${summarizeList(changes.addedLinkLabels)}`);
  }
  if (changes.removedLinkLabels?.length) {
    const n = changes.removedLinkLabels.length;
    lines.push(`• Removed ${n} link${n > 1 ? "s" : ""}`);
  }
  if (changes.addedAttachmentNames?.length) {
    const n = changes.addedAttachmentNames.length;
    lines.push(`• Uploaded ${n} file${n > 1 ? "s" : ""}: ${summarizeList(changes.addedAttachmentNames)}`);
  }
  if (changes.removedAttachmentNames?.length) {
    const n = changes.removedAttachmentNames.length;
    lines.push(`• Removed ${n} file${n > 1 ? "s" : ""}`);
  }
  if (changes.coverChanged) {
    lines.push("• Updated cover image");
  }
  if (changes.addedComments?.length) {
    const n = changes.addedComments.length;
    const latestSnippet = changes.addedComments[n - 1].trim().slice(0, 120);
    lines.push(
      n === 1
        ? `• Commented: "${latestSnippet}"`
        : `• Added ${n} comments (latest: "${latestSnippet}")`
    );
  }

  return lines;
}

/**
 * Dispatches one consolidated notification for all updates performed during a single
 * open-ticket modal session.
 */
export async function dispatchCardBatchNotification(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string,
  changes: CardSessionChanges
): Promise<{ sent: boolean }> {
  if (!hasCardSessionChanges(changes)) {
    return { sent: false };
  }

  const card = await assertCardInGroup(db, cardId, groupId);
  const [{ data: assignees }, directory] = await Promise.all([
    db.from("card_assignees").select("user_id").eq("card_id", cardId),
    getGroupDirectory(db, groupId),
  ]);

  const memberNameById = new Map<string, string>();
  const memberTimeZoneById = new Map<string, string>();
  let ownerFallbackTimeZone: string | null = null;
  let firstMemberFallbackTimeZone: string | null = null;
  for (const m of directory.members) {
    const label = m.profile?.display_name || m.profile?.email || "Teammate";
    memberNameById.set(m.user_id, label);
    const tz = normalizeTimeZone(m.profile?.notification_prefs?.timezone);
    if (tz) {
      memberTimeZoneById.set(m.user_id, tz);
      if (m.role === "owner" && !ownerFallbackTimeZone) ownerFallbackTimeZone = tz;
      if (!firstMemberFallbackTimeZone) firstMemberFallbackTimeZone = tz;
    }
  }
  const resolveName = (uid: string) => memberNameById.get(uid) ?? "Teammate";

  const actorProfileTimeZone =
    actor.kind === "user" ? memberTimeZoneById.get(actor.userId) ?? null : null;
  const requestTimeZone = normalizeTimeZone(changes.scheduleChange?.timeZone);
  const groupTimeZone =
    requestTimeZone ?? actorProfileTimeZone ?? ownerFallbackTimeZone ?? firstMemberFallbackTimeZone;

  const currentAssigneeIds = [...new Set((assignees ?? []).map((a) => String(a.user_id)))];
  const addedAssigneeIds = [...new Set(changes.addedAssigneeIds ?? [])];
  const addedComments = (changes.addedComments ?? []).map((c) => c.trim()).filter(Boolean);
  const mentionedIds = extractMentionedUserIds(addedComments, directory.members);

  const allRelevantUserIds = [
    ...new Set([...currentAssigneeIds, ...addedAssigneeIds, ...mentionedIds]),
  ];
  const recipientIds = allRelevantUserIds.filter(
    (uid) => actor.kind !== "user" || uid !== actor.userId
  );

  const actorName = actor.kind === "user" ? actor.displayName : `${actor.agentName} (AI)`;
  const cardTitle = changes.titleChange?.to ?? card.title;
  const actionPath = `/boards/${card.board_id}?card=${cardId}`;

  const summaryLines = buildBatchChangeLines(changes, resolveName, { timeZone: groupTimeZone });
  if (summaryLines.length === 0) {
    return { sent: false };
  }

  const hasOnlyAddedAssignees =
    summaryLines.length === 1 &&
    addedAssigneeIds.length > 0 &&
    !(changes.removedAssigneeIds?.length);

  const hasOnlyMove =
    summaryLines.length === 1 &&
    (Boolean(changes.columnChange) || Boolean(changes.movedBoard)) &&
    changes.completedChange === undefined;

  const hasOnlySingleComment =
    summaryLines.length === 1 && addedComments.length === 1;

  if (hasOnlyAddedAssignees) {
    const addedNames = addedAssigneeIds.map(resolveName).join(", ");
    const perRecipient: NotifyPayload["perRecipient"] = {};
    for (const uid of recipientIds) {
      if (addedAssigneeIds.includes(uid)) {
        perRecipient[uid] = {
          type: "assigned",
          title: `Assigned: ${cardTitle}`,
          body: `${actorName} assigned you to "${cardTitle}".`,
        };
      } else {
        perRecipient[uid] = {
          type: "assigned",
          title: `Assigned: ${cardTitle}`,
          body: `${actorName} assigned ${addedNames} to "${cardTitle}".`,
        };
      }
    }

    await dispatchNotifications({
      groupId,
      cardId,
      recipientUserIds: recipientIds,
      type: "assigned",
      title: `Assigned: ${cardTitle}`,
      body: `${actorName} assigned ${addedNames} to "${cardTitle}".`,
      perRecipient,
      emailTriggers: { assignedUserIds: addedAssigneeIds },
      groupBodyTemplate: `${actorName} assigned {{mentions}} to "${cardTitle}".`,
      mentionUserIds: addedAssigneeIds,
      actionPath,
      db,
    });
    return { sent: true };
  }

  if (hasOnlyMove) {
    const destName = changes.movedBoard
      ? `${changes.movedBoard.toBoardName}${
          changes.movedBoard.toColumnName ? ` · ${changes.movedBoard.toColumnName}` : ""
        }`
      : changes.columnChange!.toName;

    await dispatchNotifications({
      groupId,
      cardId,
      recipientUserIds: recipientIds,
      type: "moved",
      title: `Moved to ${destName}: ${cardTitle}`,
      body: `${actorName} moved "${cardTitle}" to ${destName}.`,
      groupBodyTemplate:
        currentAssigneeIds.length > 0
          ? `${actorName} moved "${cardTitle}" to ${destName} (Assigned: {{mentions}}).`
          : undefined,
      mentionUserIds: currentAssigneeIds,
      actionPath,
      db,
    });
    return { sent: true };
  }

  if (hasOnlySingleComment) {
    const snippet = addedComments[0].slice(0, 140);
    await dispatchNotifications({
      groupId,
      cardId,
      recipientUserIds: recipientIds,
      type: "mentioned",
      title: `Comment on ${cardTitle}`,
      body: `${actorName}: ${snippet}`,
      groupBodyTemplate:
        allRelevantUserIds.length > 0 ? `${actorName}: ${snippet} (cc: {{mentions}})` : undefined,
      mentionUserIds: allRelevantUserIds,
      actionPath,
      db,
    });
    return { sent: true };
  }

  // Multi-action or general batched summary
  const defaultType: NotifyPayload["type"] =
    addedAssigneeIds.length > 0
      ? "assigned"
      : addedComments.length > 0
      ? "mentioned"
      : "moved";

  const batchTitle = `Updated: ${cardTitle}`;
  const defaultBody = `${actorName} updated "${cardTitle}":\n${summaryLines.join("\n")}`;

  const perRecipient: NotifyPayload["perRecipient"] = {};
  for (const uid of recipientIds) {
    const recipientTimeZone = memberTimeZoneById.get(uid) ?? groupTimeZone;
    const recipientLines = buildBatchChangeLines(changes, resolveName, {
      recipientUserId: uid,
      timeZone: recipientTimeZone,
    });
    const recipientType: NotifyPayload["type"] = addedAssigneeIds.includes(uid)
      ? "assigned"
      : addedComments.length > 0
      ? "mentioned"
      : "moved";
    perRecipient[uid] = {
      type: recipientType,
      title: batchTitle,
      body: `${actorName} updated "${cardTitle}":\n${recipientLines.join("\n")}`,
    };
  }

  const groupLines = buildBatchChangeLines(changes, resolveName, {
    useGroupMentionsPlaceholder: addedAssigneeIds.length > 0,
    timeZone: groupTimeZone,
  });

  let groupBodyTemplate: string | undefined;
  let mentionUserIds: string[] = [];
  if (addedAssigneeIds.length > 0) {
    mentionUserIds = addedAssigneeIds;
    groupBodyTemplate = `${actorName} updated "${cardTitle}":\n${groupLines.join("\n")}`;
  } else if (allRelevantUserIds.length > 0) {
    mentionUserIds = allRelevantUserIds;
    const tagPrefix = addedComments.length > 0 ? "cc" : "Assigned";
    groupBodyTemplate = `${actorName} updated "${cardTitle}" (${tagPrefix}: {{mentions}}):\n${groupLines.join("\n")}`;
  }

  await dispatchNotifications({
    groupId,
    cardId,
    recipientUserIds: recipientIds,
    type: defaultType,
    title: batchTitle,
    body: defaultBody,
    perRecipient,
    emailTriggers: {
      assignedUserIds: addedAssigneeIds,
      mentionedUserIds: addedComments.length > 0 ? allRelevantUserIds : [],
    },
    groupTitle: batchTitle,
    groupBodyTemplate,
    mentionUserIds,
    actionPath,
    db,
  });

  return { sent: true };
}

export async function getCalendarSchedule(
  db: SupabaseClient,
  groupId: string,
  params: {
    fromDate: string;
    toDate: string;
    boardId?: string;
    assignee?: string;
    includeUnscheduled?: boolean;
  }
) {
  const scheduled = await searchCards(db, groupId, {
    boardId: params.boardId,
    assignee: params.assignee,
    scheduledFrom: params.fromDate,
    scheduledTo: params.toDate,
    limit: 200,
  });

  let unscheduled: CardFull[] = [];
  if (params.includeUnscheduled) {
    const allCards = await searchCards(db, groupId, {
      boardId: params.boardId,
      assignee: params.assignee,
      limit: 200,
    });
    unscheduled = allCards.filter((c) => !c.scheduled_at);
  }

  return { scheduled, unscheduled };
}

export async function saveCardAsTemplate(
  db: SupabaseClient,
  groupId: string,
  cardId: string,
  templateName: string
) {
  const card = await getCardFull(db, groupId, cardId);
  return createCardTemplate(db, groupId, {
    boardId: card.board_id,
    name: templateName,
    defaultDescription: card.description,
    defaultLabelIds: card.labels.map((l) => l.id),
    defaultCategoryIds: card.categories.map((c) => c.id),
    defaultCopyFields: card.copy_fields.map((cf) => ({
      field_key: cf.field_key,
      label: cf.label,
      field_type: cf.field_type,
      char_limit: cf.char_limit,
      default_value: cf.content,
    })),
    defaultChecklists: card.checklists.map((cl) => ({
      title: cl.title,
      items: cl.items.map((item) => item.text),
    })),
  });
}

export async function archiveFinishedCards(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  params: { boardId: string; columnId?: string }
): Promise<{ archivedIds: string[]; archivedCount: number }> {
  await assertBoardInGroup(db, params.boardId, groupId);

  const [{ data: cols }, { data: activeCards }] = await Promise.all([
    db.from("columns").select("id, is_done_column").eq("board_id", params.boardId),
    db
      .from("cards")
      .select("id, column_id, title, completed_at")
      .eq("board_id", params.boardId)
      .eq("is_archived", false),
  ]);

  const doneColIds = new Set(
    (cols ?? []).filter((c) => Boolean(c.is_done_column)).map((c) => String(c.id))
  );

  const matching = (activeCards ?? []).filter((c) => {
    const colId = String(c.column_id);
    if (params.columnId && colId !== params.columnId) return false;
    return Boolean(c.completed_at) || doneColIds.has(colId);
  });

  if (matching.length === 0) {
    return { archivedIds: [], archivedCount: 0 };
  }

  const nowIso = new Date().toISOString();
  const ids = matching.map((c) => String(c.id));

  const { error } = await db
    .from("cards")
    .update({ is_archived: true, archived_at: nowIso })
    .in("id", ids)
    .eq("is_archived", false);

  if (error) throw new Error(error.message);

  await Promise.all(
    matching.map((c) =>
      logActivity(db, {
        groupId,
        boardId: params.boardId,
        cardId: String(c.id),
        actor,
        action: "card.archived",
        metadata: { reason: "bulk_finished_archive", title: String(c.title) },
      })
    )
  );

  return { archivedIds: ids, archivedCount: ids.length };
}

export async function restoreCard(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string,
  target?: { boardId?: string; columnId?: string; swimlaneId?: string | null }
): Promise<CardFull> {
  const existing = await assertCardInGroup(db, cardId, groupId);
  let targetBoardId = existing.board_id;

  if (target?.boardId && target.boardId !== existing.board_id) {
    await assertBoardInGroup(db, target.boardId, groupId);
    targetBoardId = target.boardId;
  }

  const { data: boardCols } = await db
    .from("columns")
    .select("id, is_done_column, position")
    .eq("board_id", targetBoardId)
    .order("position", { ascending: true });

  const cols = (boardCols ?? []) as Array<{ id: string; is_done_column: boolean; position: number }>;
  if (cols.length === 0) {
    throw new Error("Target board has no columns yet. Add a column before restoring.");
  }

  const requestedCol = target?.columnId
    ? cols.find((c) => c.id === target.columnId)
    : cols.find((c) => c.id === existing.column_id) ?? cols[0];

  if (!requestedCol) {
    throw new Error("Target column does not belong to the target board.");
  }

  const { data: siblings } = await db
    .from("cards")
    .select("position")
    .eq("column_id", requestedCol.id)
    .eq("is_archived", false)
    .neq("id", cardId);

  const position = nextFractionalPosition((siblings ?? []).map((s) => Number(s.position)));
  const completedAt = requestedCol.is_done_column ? new Date().toISOString() : null;

  const updatePayload: Record<string, unknown> = {
    is_archived: false,
    archived_at: null,
    completed_at: completedAt,
    board_id: targetBoardId,
    column_id: requestedCol.id,
    position,
  };
  if (target?.swimlaneId !== undefined) {
    updatePayload.swimlane_id = target.swimlaneId;
  } else if (targetBoardId !== existing.board_id) {
    updatePayload.swimlane_id = null;
  }

  const { error } = await db.from("cards").update(updatePayload).eq("id", cardId);
  if (error) throw new Error(error.message);

  await logActivity(db, {
    groupId,
    boardId: targetBoardId,
    cardId,
    actor,
    action: "card.restored",
    metadata: { column_id: requestedCol.id },
  });

  return getCardFull(db, groupId, cardId);
}

export async function deleteCardPermanently(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string
): Promise<void> {
  const existing = await assertCardInGroup(db, cardId, groupId);

  const { data: attachments } = await db
    .from("card_attachments")
    .select("storage_path")
    .eq("card_id", cardId);

  const paths = (attachments ?? [])
    .map((a) => String(a.storage_path))
    .filter(Boolean);
  if (paths.length > 0) {
    await db.storage.from("card-assets").remove(paths);
  }

  const { error } = await db.from("cards").delete().eq("id", cardId);
  if (error) throw new Error(error.message);

  await logActivity(db, {
    groupId,
    boardId: existing.board_id,
    cardId: null,
    actor,
    action: "card.deleted",
    metadata: { deleted_card_id: cardId, title: existing.title },
  });
}
