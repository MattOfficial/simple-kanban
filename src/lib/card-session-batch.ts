import { normalizeTimeZone } from "@/lib/utils";
import type { CardFull, CardPriority, Column, Swimlane } from "@/types/database";

export interface CardSessionChanges {
  addedAssigneeIds?: string[];
  removedAssigneeIds?: string[];
  assignedAgentName?: string | null;
  movedBoard?: { toBoardName: string; toColumnName?: string };
  columnChange?: { fromName: string; toName: string; toIsDone?: boolean };
  swimlaneChange?: { toName: string | null };
  completedChange?: boolean;
  archivedChange?: boolean;
  titleChange?: { from: string; to: string };
  descriptionChanged?: boolean;
  priorityChange?: { from: CardPriority; to: CardPriority };
  scheduleChange?: {
    scheduledAt: string | null;
    hasSpecificTime: boolean;
    timeZone?: string | null;
  };
  addedLabelNames?: string[];
  removedLabelNames?: string[];
  addedCategoryNames?: string[];
  removedCategoryNames?: string[];
  updatedCopyFieldLabels?: string[];
  removedCopyFieldLabels?: string[];
  addedChecklistTitles?: string[];
  removedChecklistTitles?: string[];
  completedChecklistItems?: string[];
  uncheckedChecklistItems?: string[];
  addedChecklistItems?: string[];
  removedChecklistItems?: string[];
  addedLinkLabels?: string[];
  removedLinkLabels?: string[];
  addedAttachmentNames?: string[];
  removedAttachmentNames?: string[];
  coverChanged?: boolean;
  addedComments?: string[];
}

export interface CardSessionSnapshot {
  cardId: string;
  boardId: string;
  columnId: string;
  columnName: string;
  columnIsDone: boolean;
  swimlaneId: string | null;
  swimlaneName: string | null;
  title: string;
  description: string;
  priority: CardPriority;
  scheduledAt: string | null;
  hasSpecificTime: boolean;
  completedAt: string | null;
  isArchived: boolean;
  coverAttachmentId: string | null;
  coverImageUrl: string | null;
  showCoverPreview: boolean;
  assigneeIds: string[];
  assignedAgentId: string | null;
  labels: Map<string, string>;
  categories: Map<string, string>;
  copyFields: Map<string, { label: string; content: string }>;
  checklists: Map<string, string>;
  checklistItems: Map<string, { checklistId: string; text: string; isCompleted: boolean }>;
  links: Map<string, string>;
  attachments: Map<string, string>;
  commentIds: Set<string>;
}

export function createCardSessionSnapshot(
  card: CardFull,
  columns: Column[],
  swimlanes: Swimlane[]
): CardSessionSnapshot {
  const initialCol = columns.find((c) => c.id === card.column_id);
  const initialLane = card.swimlane_id
    ? swimlanes.find((s) => s.id === card.swimlane_id) ?? null
    : null;

  const checklistItems = new Map<
    string,
    { checklistId: string; text: string; isCompleted: boolean }
  >();
  for (const cl of card.checklists) {
    for (const item of cl.items) {
      checklistItems.set(item.id, {
        checklistId: cl.id,
        text: item.text,
        isCompleted: item.is_completed,
      });
    }
  }

  return {
    cardId: card.id,
    boardId: card.board_id,
    columnId: card.column_id,
    columnName: initialCol?.name ?? "",
    columnIsDone: Boolean(initialCol?.is_done_column),
    swimlaneId: card.swimlane_id,
    swimlaneName: initialLane?.name ?? null,
    title: card.title,
    description: card.description,
    priority: card.priority,
    scheduledAt: card.scheduled_at,
    hasSpecificTime: card.has_specific_time,
    completedAt: card.completed_at,
    isArchived: card.is_archived,
    coverAttachmentId: card.cover_attachment_id,
    coverImageUrl: card.cover_image_url ?? null,
    showCoverPreview: card.show_cover_preview ?? true,
    assigneeIds: card.assignees.map((a) => a.id),
    assignedAgentId: card.assigned_agent_id,
    labels: new Map(card.labels.map((l) => [l.id, l.name])),
    categories: new Map(card.categories.map((c) => [c.id, c.name])),
    copyFields: new Map(
      card.copy_fields.map((cf) => [cf.field_key, { label: cf.label, content: cf.content }])
    ),
    checklists: new Map(card.checklists.map((cl) => [cl.id, cl.title])),
    checklistItems,
    links: new Map(card.links.map((lk) => [lk.id, lk.label])),
    attachments: new Map(card.attachments.map((att) => [att.id, att.file_name])),
    commentIds: new Set(card.comments.map((cm) => cm.id)),
  };
}

/**
 * Seeds sub-collection baselines after lazy card hydration (e.g. Group Calendar)
 * without touching top-level fields or any items the user may already have added.
 */
export function rebaseHydratedCollectionsInSnapshot(
  snapshot: CardSessionSnapshot,
  hydratedCard: CardFull,
  localAddedIds?: {
    copyFieldKeys?: Set<string>;
    checklistIds?: Set<string>;
    checklistItemIds?: Set<string>;
    linkIds?: Set<string>;
    attachmentIds?: Set<string>;
    commentIds?: Set<string>;
  }
): void {
  for (const cf of hydratedCard.copy_fields) {
    if (!localAddedIds?.copyFieldKeys?.has(cf.field_key) && !snapshot.copyFields.has(cf.field_key)) {
      snapshot.copyFields.set(cf.field_key, { label: cf.label, content: cf.content });
    }
  }
  for (const cl of hydratedCard.checklists) {
    if (!localAddedIds?.checklistIds?.has(cl.id) && !snapshot.checklists.has(cl.id)) {
      snapshot.checklists.set(cl.id, cl.title);
    }
    for (const item of cl.items) {
      if (!localAddedIds?.checklistItemIds?.has(item.id) && !snapshot.checklistItems.has(item.id)) {
        snapshot.checklistItems.set(item.id, {
          checklistId: cl.id,
          text: item.text,
          isCompleted: item.is_completed,
        });
      }
    }
  }
  for (const lk of hydratedCard.links) {
    if (!localAddedIds?.linkIds?.has(lk.id) && !snapshot.links.has(lk.id)) {
      snapshot.links.set(lk.id, lk.label);
    }
  }
  for (const att of hydratedCard.attachments) {
    if (!localAddedIds?.attachmentIds?.has(att.id) && !snapshot.attachments.has(att.id)) {
      snapshot.attachments.set(att.id, att.file_name);
    }
  }
  for (const cm of hydratedCard.comments) {
    if (!localAddedIds?.commentIds?.has(cm.id)) {
      snapshot.commentIds.add(cm.id);
    }
  }
}

function isSameTimestamp(a: string | null, b: string | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return a === b;
  return ta === tb;
}

export function computeCardSessionChanges(
  initial: CardSessionSnapshot,
  current: CardFull,
  context: {
    columns: Column[];
    swimlanes: Swimlane[];
    movedBoard?: { toBoardName: string; toColumnName?: string } | null;
    timeZone?: string | null;
  }
): CardSessionChanges {
  const changes: CardSessionChanges = {};

  const initialAssigneeSet = new Set(initial.assigneeIds);
  const currentAssigneeIds = current.assignees.map((a) => a.id);
  const currentAssigneeSet = new Set(currentAssigneeIds);

  const addedAssigneeIds = [...new Set(currentAssigneeIds.filter((id) => !initialAssigneeSet.has(id)))];
  const removedAssigneeIds = [
    ...new Set(initial.assigneeIds.filter((id) => !currentAssigneeSet.has(id))),
  ];
  if (addedAssigneeIds.length > 0) changes.addedAssigneeIds = addedAssigneeIds;
  if (removedAssigneeIds.length > 0) changes.removedAssigneeIds = removedAssigneeIds;

  if (initial.assignedAgentId !== current.assigned_agent_id) {
    changes.assignedAgentName = current.assigned_agent?.name ?? null;
  }

  if (context.movedBoard) {
    changes.movedBoard = context.movedBoard;
  } else if (current.column_id !== initial.columnId) {
    const nextCol = context.columns.find((c) => c.id === current.column_id);
    changes.columnChange = {
      fromName: initial.columnName || "Previous",
      toName: nextCol?.name ?? "Column",
      toIsDone: Boolean(nextCol?.is_done_column),
    };
  }

  if (!context.movedBoard && current.swimlane_id !== initial.swimlaneId) {
    const nextLane = current.swimlane_id
      ? context.swimlanes.find((s) => s.id === current.swimlane_id) ?? null
      : null;
    changes.swimlaneChange = { toName: nextLane?.name ?? null };
  }

  const currentCol = context.columns.find((c) => c.id === current.column_id);
  const initialFinished = Boolean(initial.completedAt) || initial.columnIsDone;
  const currentFinished =
    Boolean(current.completed_at) ||
    (!context.movedBoard && Boolean(currentCol?.is_done_column));
  if (initialFinished !== currentFinished) {
    changes.completedChange = currentFinished;
  }

  if (initial.isArchived !== current.is_archived) {
    changes.archivedChange = current.is_archived;
  }

  if (initial.title !== current.title) {
    changes.titleChange = { from: initial.title, to: current.title };
  }

  if (initial.description !== current.description) {
    changes.descriptionChanged = true;
  }

  if (initial.priority !== current.priority) {
    changes.priorityChange = { from: initial.priority, to: current.priority };
  }

  if (
    !isSameTimestamp(initial.scheduledAt, current.scheduled_at) ||
    initial.hasSpecificTime !== current.has_specific_time
  ) {
    const validTz = normalizeTimeZone(context.timeZone);
    changes.scheduleChange = {
      scheduledAt: current.scheduled_at,
      hasSpecificTime: current.has_specific_time,
      ...(validTz ? { timeZone: validTz } : {}),
    };
  }

  const addedLabels = current.labels.filter((l) => !initial.labels.has(l.id)).map((l) => l.name);
  const currentLabelIds = new Set(current.labels.map((l) => l.id));
  const removedLabels: string[] = [];
  for (const [id, name] of initial.labels) {
    if (!currentLabelIds.has(id)) removedLabels.push(name);
  }
  if (addedLabels.length > 0) changes.addedLabelNames = addedLabels;
  if (removedLabels.length > 0) changes.removedLabelNames = removedLabels;

  const addedCategories = current.categories
    .filter((c) => !initial.categories.has(c.id))
    .map((c) => c.name);
  const currentCategoryIds = new Set(current.categories.map((c) => c.id));
  const removedCategories: string[] = [];
  for (const [id, name] of initial.categories) {
    if (!currentCategoryIds.has(id)) removedCategories.push(name);
  }
  if (addedCategories.length > 0) changes.addedCategoryNames = addedCategories;
  if (removedCategories.length > 0) changes.removedCategoryNames = removedCategories;

  const updatedCopy: string[] = [];
  const currentCopyKeys = new Set<string>();
  for (const cf of current.copy_fields) {
    currentCopyKeys.add(cf.field_key);
    const prev = initial.copyFields.get(cf.field_key);
    if (!prev || prev.content !== cf.content || prev.label !== cf.label) {
      updatedCopy.push(cf.label);
    }
  }
  const removedCopy: string[] = [];
  for (const [key, prev] of initial.copyFields) {
    if (!currentCopyKeys.has(key)) removedCopy.push(prev.label);
  }
  if (updatedCopy.length > 0) changes.updatedCopyFieldLabels = updatedCopy;
  if (removedCopy.length > 0) changes.removedCopyFieldLabels = removedCopy;

  const addedChecklistTitles: string[] = [];
  const currentChecklistIds = new Set<string>();
  const completedChecklistItems: string[] = [];
  const uncheckedChecklistItems: string[] = [];
  const addedChecklistItems: string[] = [];
  const currentItemIds = new Set<string>();

  for (const cl of current.checklists) {
    currentChecklistIds.add(cl.id);
    if (!initial.checklists.has(cl.id)) {
      addedChecklistTitles.push(cl.title);
    }
    for (const item of cl.items) {
      currentItemIds.add(item.id);
      const prevItem = initial.checklistItems.get(item.id);
      if (!prevItem) {
        addedChecklistItems.push(item.text);
      } else if (!prevItem.isCompleted && item.is_completed) {
        completedChecklistItems.push(item.text);
      } else if (prevItem.isCompleted && !item.is_completed) {
        uncheckedChecklistItems.push(item.text);
      }
    }
  }

  const removedChecklistIds = new Set<string>();
  const removedChecklistTitles: string[] = [];
  for (const [id, title] of initial.checklists) {
    if (!currentChecklistIds.has(id)) {
      removedChecklistIds.add(id);
      removedChecklistTitles.push(title);
    }
  }

  const removedChecklistItems: string[] = [];
  for (const [id, prevItem] of initial.checklistItems) {
    if (!currentItemIds.has(id) && !removedChecklistIds.has(prevItem.checklistId)) {
      removedChecklistItems.push(prevItem.text);
    }
  }

  if (addedChecklistTitles.length > 0) changes.addedChecklistTitles = addedChecklistTitles;
  if (removedChecklistTitles.length > 0) changes.removedChecklistTitles = removedChecklistTitles;
  if (completedChecklistItems.length > 0) changes.completedChecklistItems = completedChecklistItems;
  if (uncheckedChecklistItems.length > 0) changes.uncheckedChecklistItems = uncheckedChecklistItems;
  if (addedChecklistItems.length > 0) changes.addedChecklistItems = addedChecklistItems;
  if (removedChecklistItems.length > 0) changes.removedChecklistItems = removedChecklistItems;

  const addedLinks = current.links.filter((lk) => !initial.links.has(lk.id)).map((lk) => lk.label);
  const currentLinkIds = new Set(current.links.map((lk) => lk.id));
  const removedLinks: string[] = [];
  for (const [id, label] of initial.links) {
    if (!currentLinkIds.has(id)) removedLinks.push(label);
  }
  if (addedLinks.length > 0) changes.addedLinkLabels = addedLinks;
  if (removedLinks.length > 0) changes.removedLinkLabels = removedLinks;

  const addedAttachments = current.attachments
    .filter((att) => !initial.attachments.has(att.id))
    .map((att) => att.file_name);
  const currentAttIds = new Set(current.attachments.map((att) => att.id));
  const removedAttachments: string[] = [];
  const removedAttIds = new Set<string>();
  for (const [id, fileName] of initial.attachments) {
    if (!currentAttIds.has(id)) {
      removedAttachments.push(fileName);
      removedAttIds.add(id);
    }
  }
  if (addedAttachments.length > 0) changes.addedAttachmentNames = addedAttachments;
  if (removedAttachments.length > 0) changes.removedAttachmentNames = removedAttachments;

  if (
    (initial.coverAttachmentId !== current.cover_attachment_id &&
      !(initial.coverAttachmentId && removedAttIds.has(initial.coverAttachmentId) && !current.cover_attachment_id)) ||
    initial.coverImageUrl !== (current.cover_image_url ?? null) ||
    initial.showCoverPreview !== (current.show_cover_preview ?? true)
  ) {
    changes.coverChanged = true;
  }

  const addedComments = current.comments
    .filter((cm) => !initial.commentIds.has(cm.id))
    .map((cm) => cm.body);
  if (addedComments.length > 0) changes.addedComments = addedComments;

  return changes;
}

export function hasCardSessionChanges(changes: CardSessionChanges): boolean {
  return Boolean(
    changes.addedAssigneeIds?.length ||
      changes.removedAssigneeIds?.length ||
      changes.assignedAgentName !== undefined ||
      changes.movedBoard ||
      changes.columnChange ||
      changes.swimlaneChange ||
      changes.completedChange !== undefined ||
      changes.archivedChange !== undefined ||
      changes.titleChange ||
      changes.descriptionChanged ||
      changes.priorityChange ||
      changes.scheduleChange ||
      changes.addedLabelNames?.length ||
      changes.removedLabelNames?.length ||
      changes.addedCategoryNames?.length ||
      changes.removedCategoryNames?.length ||
      changes.updatedCopyFieldLabels?.length ||
      changes.removedCopyFieldLabels?.length ||
      changes.addedChecklistTitles?.length ||
      changes.removedChecklistTitles?.length ||
      changes.completedChecklistItems?.length ||
      changes.uncheckedChecklistItems?.length ||
      changes.addedChecklistItems?.length ||
      changes.removedChecklistItems?.length ||
      changes.addedLinkLabels?.length ||
      changes.removedLinkLabels?.length ||
      changes.addedAttachmentNames?.length ||
      changes.removedAttachmentNames?.length ||
      changes.coverChanged ||
      changes.addedComments?.length
  );
}
