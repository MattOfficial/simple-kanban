"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  ArrowRightLeft,
  Bot,
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  Copy,
  Download,
  ExternalLink,
  FolderKanban,
  Image as ImageIcon,
  LayoutTemplate,
  Link2,
  Loader2,
  Paperclip,
  Pencil,
  Plus,
  Send,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  addCardLinkAction,
  addChecklistAction,
  addChecklistItemAction,
  addCommentAction,
  createCategoryAction,
  deleteAttachmentAction,
  deleteCardLinkAction,
  deleteCardPermanentlyAction,
  deleteChecklistAction,
  deleteChecklistItemAction,
  deleteCopyFieldAction,
  getBoardMoveTargetsAction,
  moveCardAction,
  registerAttachmentAction,
  restoreCardAction,
  saveCardAsTemplateAction,
  toggleChecklistItemAction,
  updateCardAction,
  upsertCopyFieldsAction,
} from "@/app/actions/board-actions";
import { useToast } from "@/components/ui/toast";
import { enqueueCardMutation, waitForCardQueueIdle } from "@/lib/card-mutation-queue";
import {
  computeCardSessionChanges,
  createCardSessionSnapshot,
  hasCardSessionChanges,
  rebaseHydratedCollectionsInSnapshot,
  type CardSessionChanges,
  type CardSessionSnapshot,
} from "@/lib/card-session-batch";
import { getAutoArchiveInfo, isCardFinished } from "@/lib/finished-tickets";
import { getUserCardColor } from "@/lib/member-colors";
import { formatBytes, getInitials } from "@/lib/utils";
import type {
  AgentIdentity,
  Board,
  CardFull,
  CardPriority,
  CardTemplate,
  Category,
  Column,
  CopyFieldType,
  GroupMember,
  Label,
  Swimlane,
} from "@/types/database";

interface CardDetailModalProps {
  groupId: string;
  boardId: string;
  boards?: Board[];
  card: CardFull;
  columns: Column[];
  swimlanes: Swimlane[];
  members: GroupMember[];
  agents: AgentIdentity[];
  labels: Label[];
  categories?: Category[];
  detailsLoaded?: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onCardUpdated?: (updated: CardFull) => void;
  onPatchCard?: (cardId: string, updater: (current: CardFull) => CardFull) => void;
  onPendingChange?: (cardId: string, pendingCount: number) => void;
  onCardMovedToBoard?: (updated: CardFull, targetBoardName: string) => void;
  onCardRestored?: (restored: CardFull) => void;
  onCardDeleted?: (cardId: string) => void;
  onCategoryCreated?: (cat: Category) => void;
  onTemplateCreated?: (tpl: CardTemplate) => void;
}

function toLocalDateTimeInputs(iso: string | null, hasSpecificTime: boolean) {
  if (!iso) return { date: "", time: "" };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: "", time: "" };
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
  const time = hasSpecificTime
    ? `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
    : "";
  return { date, time };
}

async function dispatchBatchedSessionNotification(
  groupId: string,
  cardId: string,
  changes: CardSessionChanges
): Promise<void> {
  if (!hasCardSessionChanges(changes)) return;
  await fetch(`/api/cards/${encodeURIComponent(cardId)}/flush-notifications`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ groupId, changes }),
    keepalive: true,
  }).catch(() => {
    // Non-fatal if browser aborts during hard navigation
  });
}

const QUICK_COPY_PRESETS: Array<{
  field_key: string;
  label: string;
  field_type: CopyFieldType;
  char_limit: number | null;
}> = [
  { field_key: "hook", label: "On-Screen Hook", field_type: "short_text", char_limit: 90 },
  { field_key: "caption", label: "Caption", field_type: "multiline", char_limit: 2200 },
  { field_key: "hashtags", label: "Hashtags", field_type: "hashtags", char_limit: null },
  { field_key: "yt_title", label: "YouTube Title", field_type: "short_text", char_limit: 100 },
  { field_key: "yt_description", label: "YouTube Description", field_type: "multiline", char_limit: 5000 },
  { field_key: "pinned_comment", label: "Pinned Comment / CTA", field_type: "multiline", char_limit: null },
];

export function CardDetailModal({
  groupId,
  boardId,
  boards = [],
  card: cardProp,
  columns,
  swimlanes,
  members,
  agents,
  labels,
  categories = [],
  detailsLoaded = true,
  onClose,
  onRefresh,
  onCardUpdated,
  onPatchCard,
  onPendingChange,
  onCardMovedToBoard,
  onCardRestored,
  onCardDeleted,
  onCategoryCreated,
  onTemplateCreated,
}: CardDetailModalProps) {
  const { showToast } = useToast();

  const [card, setCard] = useState<CardFull>(cardProp);
  const [inFlightCount, setInFlightCount] = useState(0);
  const [uploading, setUploading] = useState(false);

  const latestCardRef = useRef<CardFull>(cardProp);
  const snapshotRef = useRef<CardSessionSnapshot>(
    createCardSessionSnapshot(cardProp, columns, swimlanes)
  );
  const prevDetailsLoadedRef = useRef(detailsLoaded);
  const localAddedIdsRef = useRef({
    copyFieldKeys: new Set<string>(),
    checklistIds: new Set<string>(),
    checklistItemIds: new Set<string>(),
    linkIds: new Set<string>(),
    attachmentIds: new Set<string>(),
    commentIds: new Set<string>(),
  });
  const localTouchedCollectionsRef = useRef({
    copyFields: false,
    checklists: false,
    links: false,
    attachments: false,
    comments: false,
    cover: false,
  });
  const movedBoardInfoRef = useRef<{ toBoardName: string; toColumnName?: string } | null>(null);
  const flushedRef = useRef(false);
  const skipFlushRef = useRef(false);
  const unmountedRef = useRef(false);
  const columnsRef = useRef(columns);
  const swimlanesRef = useRef(swimlanes);
  const fieldSeqRef = useRef({
    column: 0,
    completed: 0,
    swimlane: 0,
    title: 0,
    description: 0,
    assignees: 0,
    assignedAgent: 0,
    categories: 0,
    labels: 0,
    schedule: 0,
    priority: 0,
    cover: 0,
  });
  const itemSeqRef = useRef<Record<string, number>>({});
  const formLockRef = useRef<Record<string, boolean>>({});

  useEffect(() => {
    columnsRef.current = columns;
    swimlanesRef.current = swimlanes;
  }, [columns, swimlanes]);

  // Merge newly hydrated attachment signed URLs or lazy calendar details without overwriting local edits
  useEffect(() => {
    if (cardProp.id !== latestCardRef.current.id) {
      latestCardRef.current = cardProp;
      snapshotRef.current = createCardSessionSnapshot(cardProp, columnsRef.current, swimlanesRef.current);
      prevDetailsLoadedRef.current = detailsLoaded;
      movedBoardInfoRef.current = null;
      flushedRef.current = false;
      skipFlushRef.current = false;
      setCard(cardProp);
      return;
    }

    const justLoadedDetails = !prevDetailsLoadedRef.current && detailsLoaded;
    prevDetailsLoadedRef.current = detailsLoaded;

    const signedById = new Map(
      cardProp.attachments.map((a) => [a.id, a.signed_url ?? null])
    );

    let changed = false;
    const curr = latestCardRef.current;
    let next = curr;

    // 1. Merge signed_url onto matching attachments
    const nextAttachments = curr.attachments.map((att) => {
      const signed = signedById.get(att.id);
      if (signed && att.signed_url !== signed) {
        changed = true;
        return { ...att, signed_url: signed };
      }
      return att;
    });
    if (changed) {
      const coverAtt = curr.cover_attachment_id
        ? nextAttachments.find((a) => a.id === curr.cover_attachment_id)
        : nextAttachments.find((a) => a.mime_type.startsWith("image/"));
      next = {
        ...next,
        attachments: nextAttachments,
        cover_url: next.cover_url ?? coverAtt?.signed_url ?? null,
      };
    }

    // 2. If Group Calendar just finished hydrating sub-collections, seed them without clobbering local edits
    if (justLoadedDetails) {
      rebaseHydratedCollectionsInSnapshot(snapshotRef.current, cardProp, localAddedIdsRef.current);
      const touched = localTouchedCollectionsRef.current;
      next = {
        ...next,
        copy_fields: touched.copyFields ? next.copy_fields : cardProp.copy_fields,
        checklists: touched.checklists ? next.checklists : cardProp.checklists,
        links: touched.links ? next.links : cardProp.links,
        attachments: touched.attachments ? next.attachments : cardProp.attachments,
        comments: touched.comments ? next.comments : cardProp.comments,
        cover_url: touched.cover ? next.cover_url : next.cover_url ?? cardProp.cover_url ?? null,
      };
      changed = true;
    }

    if (changed) {
      latestCardRef.current = next;
      setCard(next);
    }
  }, [cardProp, detailsLoaded]);

  function patchCard(updater: (curr: CardFull) => CardFull): CardFull {
    const next = updater(latestCardRef.current);
    latestCardRef.current = next;
    if (!unmountedRef.current) {
      setCard(next);
    }
    if (onPatchCard) {
      onPatchCard(next.id, updater);
    } else if (onCardUpdated) {
      onCardUpdated(next);
    } else {
      onRefresh();
    }
    return next;
  }

  function runQueuedMutation<T>(task: () => Promise<T>): Promise<T> {
    const targetId = latestCardRef.current.id;
    return enqueueCardMutation(targetId, task, (count) => {
      onPendingChange?.(targetId, count);
      if (!unmountedRef.current) {
        setInFlightCount(count);
      }
    });
  }

  function finalizeAndClose(
    afterClose?: () => void,
    overrides?: {
      movedBoard?: { toBoardName: string; toColumnName?: string };
    }
  ) {
    if (flushedRef.current || skipFlushRef.current) {
      if (afterClose) afterClose();
      else onClose();
      return;
    }
    flushedRef.current = true;

    const capturedCardId = latestCardRef.current.id;
    const capturedSnapshot = snapshotRef.current;
    const capturedCols = columnsRef.current;
    const capturedLanes = swimlanesRef.current;
    const capturedMovedBoard = overrides?.movedBoard ?? movedBoardInfoRef.current;

    if (afterClose) {
      afterClose();
    } else {
      onClose();
    }

    void (async () => {
      await waitForCardQueueIdle(capturedCardId);
      const finalCard = latestCardRef.current;
      const changes = computeCardSessionChanges(capturedSnapshot, finalCard, {
        columns: capturedCols,
        swimlanes: capturedLanes,
        movedBoard: capturedMovedBoard,
      });
      if (hasCardSessionChanges(changes)) {
        await dispatchBatchedSessionNotification(groupId, capturedCardId, changes);
      }
    })();
  }

  useEffect(() => {
    unmountedRef.current = false;
    const flushOnExit = () => {
      if (flushedRef.current || skipFlushRef.current) return;
      const changes = computeCardSessionChanges(snapshotRef.current, latestCardRef.current, {
        columns: columnsRef.current,
        swimlanes: swimlanesRef.current,
        movedBoard: movedBoardInfoRef.current,
      });
      if (!hasCardSessionChanges(changes)) return;
      flushedRef.current = true;
      void dispatchBatchedSessionNotification(groupId, latestCardRef.current.id, changes);
    };

    window.addEventListener("pagehide", flushOnExit);
    return () => {
      unmountedRef.current = true;
      window.removeEventListener("pagehide", flushOnExit);
      flushOnExit();
    };
  }, [groupId]);

  const busy = inFlightCount > 0;
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newCategoryColor, setNewCategoryColor] = useState("#10b981");
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [showSaveTemplateForm, setShowSaveTemplateForm] = useState(false);
  const [saveTemplateName, setSaveTemplateName] = useState(card.title);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [restoreColumnId, setRestoreColumnId] = useState(card.column_id);
  const [confirmPermanentDelete, setConfirmPermanentDelete] = useState(false);

  const currentColumn = columns.find((c) => c.id === card.column_id);
  const isFinished = isCardFinished(card, currentColumn);
  const autoArchiveInfo =
    isFinished && !card.is_archived ? getAutoArchiveInfo(card.completed_at) : null;

  const otherBoards = boards.filter((b) => b.id !== boardId);
  const [showMoveBoardForm, setShowMoveBoardForm] = useState(false);
  const [targetBoardId, setTargetBoardId] = useState(otherBoards[0]?.id ?? "");
  const [targetColumns, setTargetColumns] = useState<Column[]>([]);
  const [targetSwimlanes, setTargetSwimlanes] = useState<Swimlane[]>([]);
  const [targetColId, setTargetColId] = useState("");
  const [targetLaneId, setTargetLaneId] = useState("");
  const [loadingTargets, setLoadingTargets] = useState(false);
  const [movingBoard, setMovingBoard] = useState(false);

  async function loadTargetBoardStructure(destBoardId: string) {
    if (!destBoardId) return;
    setTargetBoardId(destBoardId);
    setLoadingTargets(true);
    try {
      const res = await getBoardMoveTargetsAction(groupId, destBoardId);
      const cols = res.columns as Column[];
      const lanes = res.swimlanes as Swimlane[];
      setTargetColumns(cols);
      setTargetSwimlanes(lanes);
      setTargetColId(cols[0]?.id ?? "");
      setTargetLaneId("");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to load target board", "error");
    } finally {
      setLoadingTargets(false);
    }
  }

  async function handleMoveToBoard(e: React.FormEvent) {
    e.preventDefault();
    if (!targetBoardId || !targetColId || movingBoard) return;
    const destBoardName = boards.find((b) => b.id === targetBoardId)?.name ?? "board";
    const destColName = targetColumns.find((c) => c.id === targetColId)?.name;
    setMovingBoard(true);
    try {
      const moved = await runQueuedMutation(() =>
        moveCardAction(
          groupId,
          boardId,
          card.id,
          {
            boardId: targetBoardId,
            columnId: targetColId,
            swimlaneId: targetLaneId || null,
          },
          { notify: false }
        )
      );
      movedBoardInfoRef.current = { toBoardName: destBoardName, toColumnName: destColName };
      const finalCard = patchCard((curr) => ({
        ...curr,
        board_id: moved.board_id,
        column_id: moved.column_id,
        swimlane_id: moved.swimlane_id,
        position: moved.position,
        completed_at: moved.completed_at,
        updated_at: moved.updated_at,
      }));
      setShowMoveBoardForm(false);
      showToast(`Moved "${finalCard.title}" to ${destBoardName}`);
      finalizeAndClose(
        () => {
          if (onCardMovedToBoard) {
            onCardMovedToBoard(finalCard, destBoardName);
          } else {
            onClose();
          }
        },
        { movedBoard: movedBoardInfoRef.current }
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to move ticket", "error");
    } finally {
      setMovingBoard(false);
    }
  }

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(card.title);
  const [editingDesc, setEditingDesc] = useState(false);
  const [descDraft, setDescDraft] = useState(card.description);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [editingFieldKey, setEditingFieldKey] = useState<string | null>(null);
  const [fieldContentDraft, setFieldContentDraft] = useState("");
  const [fieldLabelDraft, setFieldLabelDraft] = useState("");
  const [showAddCopyField, setShowAddCopyField] = useState(false);
  const [newFieldKey, setNewFieldKey] = useState("");
  const [newFieldLabel, setNewFieldLabel] = useState("");
  const [newFieldType, setNewFieldType] = useState<CopyFieldType>("multiline");
  const [newFieldContent, setNewFieldContent] = useState("");

  const [newChecklistTitle, setNewChecklistTitle] = useState("");
  const [addingChecklist, setAddingChecklist] = useState(false);
  const [newItemTexts, setNewItemTexts] = useState<Record<string, string>>({});

  const [addingLink, setAddingLink] = useState(false);
  const [linkLabel, setLinkLabel] = useState("");
  const [linkUrl, setLinkUrl] = useState("");

  const [commentBody, setCommentBody] = useState("");

  const [scheduledDate, setScheduledDate] = useState(
    () => toLocalDateTimeInputs(card.scheduled_at, card.has_specific_time).date
  );
  const [scheduledTime, setScheduledTime] = useState(
    () => toLocalDateTimeInputs(card.scheduled_at, card.has_specific_time).time
  );

  const escapeStateRef = useRef({
    hasInlineOpen: false,
    closeInline: () => {},
    finalizeAndClose: () => {},
  });
  useEffect(() => {
    escapeStateRef.current = {
      hasInlineOpen: Boolean(
        editingTitle ||
          editingDesc ||
          editingFieldKey ||
          showAddCopyField ||
          addingChecklist ||
          addingLink ||
          showMoveBoardForm ||
          showSaveTemplateForm
      ),
      closeInline: () => {
        setEditingTitle(false);
        setEditingDesc(false);
        setEditingFieldKey(null);
        setShowAddCopyField(false);
        setAddingChecklist(false);
        setAddingLink(false);
        setShowMoveBoardForm(false);
        setShowSaveTemplateForm(false);
      },
      finalizeAndClose: () => finalizeAndClose(),
    };
  });

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (escapeStateRef.current.hasInlineOpen) {
        escapeStateRef.current.closeInline();
        return;
      }
      escapeStateRef.current.finalizeAndClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  async function copyText(key: string, label: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      showToast(`Copied ${label}!`);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      showToast("Could not access clipboard", "error");
    }
  }

  const captionField = card.copy_fields.find((f) => f.field_key === "caption");
  const hashtagsField = card.copy_fields.find((f) => f.field_key === "hashtags");
  const canCopyCombo = Boolean(captionField?.content || hashtagsField?.content);

  async function handleSaveTitle() {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    const prevTitle = latestCardRef.current.title;
    if (!trimmed || trimmed === prevTitle) return;
    const seq = ++fieldSeqRef.current.title;
    patchCard((curr) => ({ ...curr, title: trimmed }));
    try {
      const updated = await runQueuedMutation(() =>
        updateCardAction(groupId, boardId, card.id, { title: trimmed }, { notify: false })
      );
      patchCard((curr) => ({ ...curr, updated_at: updated.updated_at }));
    } catch (err) {
      if (fieldSeqRef.current.title === seq) {
        patchCard((curr) => ({ ...curr, title: prevTitle }));
      }
      showToast(err instanceof Error ? err.message : "Failed to save title", "error");
    }
  }

  async function handleSaveDesc() {
    setEditingDesc(false);
    const nextDesc = descDraft;
    const prevDesc = latestCardRef.current.description;
    if (nextDesc === prevDesc) return;
    const seq = ++fieldSeqRef.current.description;
    patchCard((curr) => ({ ...curr, description: nextDesc }));
    try {
      const updated = await runQueuedMutation(() =>
        updateCardAction(
          groupId,
          boardId,
          card.id,
          { description: nextDesc },
          { notify: false }
        )
      );
      patchCard((curr) => ({ ...curr, updated_at: updated.updated_at }));
    } catch (err) {
      if (fieldSeqRef.current.description === seq) {
        patchCard((curr) => ({ ...curr, description: prevDesc }));
      }
      showToast(err instanceof Error ? err.message : "Failed to save notes", "error");
    }
  }

  async function handleSaveCopyField(fieldKey: string) {
    const lockKey = `saveCopy:${fieldKey}`;
    if (formLockRef.current[lockKey]) return;
    formLockRef.current[lockKey] = true;
    const label = fieldLabelDraft.trim() || fieldKey;
    const content = fieldContentDraft;
    const prevField = latestCardRef.current.copy_fields.find((f) => f.field_key === fieldKey);
    const seqKey = `copy:${fieldKey}`;
    const seq = (itemSeqRef.current[seqKey] = (itemSeqRef.current[seqKey] ?? 0) + 1);
    localTouchedCollectionsRef.current.copyFields = true;
    setEditingFieldKey(null);
    patchCard((curr) => ({
      ...curr,
      copy_fields: curr.copy_fields.map((f) =>
        f.field_key === fieldKey ? { ...f, label, content } : f
      ),
    }));
    try {
      const updatedFields = await runQueuedMutation(() =>
        upsertCopyFieldsAction(groupId, boardId, card.id, [{ field_key: fieldKey, label, content }])
      );
      const saved = updatedFields.find((f) => f.field_key === fieldKey);
      if (saved && itemSeqRef.current[seqKey] === seq) {
        patchCard((curr) => ({
          ...curr,
          copy_fields: curr.copy_fields.map((f) => (f.field_key === fieldKey ? saved : f)),
        }));
      }
      showToast("Saved copy field");
    } catch (err) {
      if (prevField && itemSeqRef.current[seqKey] === seq) {
        patchCard((curr) => ({
          ...curr,
          copy_fields: curr.copy_fields.map((f) => (f.field_key === fieldKey ? prevField : f)),
        }));
      }
      showToast(err instanceof Error ? err.message : "Failed to save copy field", "error");
    } finally {
      formLockRef.current[lockKey] = false;
    }
  }

  async function handleAddCopyField(e: React.FormEvent) {
    e.preventDefault();
    const cleanKey = newFieldKey
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_");
    if (!cleanKey || !newFieldLabel.trim() || formLockRef.current.addCopyField) return;
    formLockRef.current.addCopyField = true;
    const label = newFieldLabel.trim();
    const content = newFieldContent;
    const ftype = newFieldType;
    const seqKey = `copy:${cleanKey}`;
    const seq = (itemSeqRef.current[seqKey] = (itemSeqRef.current[seqKey] ?? 0) + 1);
    localTouchedCollectionsRef.current.copyFields = true;
    localAddedIdsRef.current.copyFieldKeys.add(cleanKey);
    setNewFieldKey("");
    setNewFieldLabel("");
    setNewFieldContent("");
    setShowAddCopyField(false);
    try {
      const updatedFields = await runQueuedMutation(() =>
        upsertCopyFieldsAction(groupId, boardId, card.id, [
          { field_key: cleanKey, label, content, field_type: ftype },
        ])
      );
      const saved = updatedFields.find((f) => f.field_key === cleanKey);
      if (saved && itemSeqRef.current[seqKey] === seq) {
        patchCard((curr) => {
          const exists = curr.copy_fields.some((f) => f.field_key === cleanKey);
          return {
            ...curr,
            copy_fields: exists
              ? curr.copy_fields.map((f) => (f.field_key === cleanKey ? saved : f))
              : [...curr.copy_fields, saved],
          };
        });
      }
      showToast("Added copy field");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to add copy field", "error");
    } finally {
      formLockRef.current.addCopyField = false;
    }
  }

  async function handleQuickPreset(preset: (typeof QUICK_COPY_PRESETS)[number]) {
    if (formLockRef.current.quickPreset) return;
    formLockRef.current.quickPreset = true;
    const seqKey = `copy:${preset.field_key}`;
    const seq = (itemSeqRef.current[seqKey] = (itemSeqRef.current[seqKey] ?? 0) + 1);
    localTouchedCollectionsRef.current.copyFields = true;
    localAddedIdsRef.current.copyFieldKeys.add(preset.field_key);
    setShowAddCopyField(false);
    setEditingFieldKey(preset.field_key);
    setFieldLabelDraft(preset.label);
    setFieldContentDraft("");
    try {
      const updatedFields = await runQueuedMutation(() =>
        upsertCopyFieldsAction(groupId, boardId, card.id, [
          {
            field_key: preset.field_key,
            label: preset.label,
            content: "",
            field_type: preset.field_type,
            char_limit: preset.char_limit,
          },
        ])
      );
      const saved = updatedFields.find((f) => f.field_key === preset.field_key);
      if (saved && itemSeqRef.current[seqKey] === seq) {
        patchCard((curr) => {
          const exists = curr.copy_fields.some((f) => f.field_key === preset.field_key);
          return {
            ...curr,
            copy_fields: exists
              ? curr.copy_fields.map((f) => (f.field_key === preset.field_key ? saved : f))
              : [...curr.copy_fields, saved],
          };
        });
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to add preset", "error");
    } finally {
      formLockRef.current.quickPreset = false;
    }
  }

  async function handleToggleAssignee(userId: string) {
    const seq = ++fieldSeqRef.current.assignees;
    const prevAssignees = latestCardRef.current.assignees;
    const exists = prevAssignees.some((a) => a.id === userId);
    const nextIds = exists
      ? prevAssignees.filter((a) => a.id !== userId).map((a) => a.id)
      : [...prevAssignees.map((a) => a.id), userId];
    const nextAssignees = members
      .filter((m) => nextIds.includes(m.user_id) && m.profile)
      .map((m) => m.profile!);
    patchCard((curr) => ({ ...curr, assignees: nextAssignees }));
    try {
      const updated = await runQueuedMutation(() =>
        updateCardAction(
          groupId,
          boardId,
          card.id,
          { assigneeIds: nextIds },
          { notify: false }
        )
      );
      patchCard((curr) => ({ ...curr, updated_at: updated.updated_at }));
    } catch (err) {
      if (fieldSeqRef.current.assignees === seq) {
        patchCard((curr) => ({ ...curr, assignees: prevAssignees }));
      }
      showToast(err instanceof Error ? err.message : "Failed to update assignees", "error");
    }
  }

  async function handleToggleLabel(labelId: string) {
    const seq = ++fieldSeqRef.current.labels;
    const prevLabels = latestCardRef.current.labels;
    const exists = prevLabels.some((l) => l.id === labelId);
    const nextIds = exists
      ? prevLabels.filter((l) => l.id !== labelId).map((l) => l.id)
      : [...prevLabels.map((l) => l.id), labelId];
    const nextLabels = labels.filter((l) => nextIds.includes(l.id));
    patchCard((curr) => ({ ...curr, labels: nextLabels }));
    try {
      const updated = await runQueuedMutation(() =>
        updateCardAction(groupId, boardId, card.id, { labelIds: nextIds }, { notify: false })
      );
      patchCard((curr) => ({ ...curr, updated_at: updated.updated_at }));
    } catch (err) {
      if (fieldSeqRef.current.labels === seq) {
        patchCard((curr) => ({ ...curr, labels: prevLabels }));
      }
      showToast(err instanceof Error ? err.message : "Failed to update labels", "error");
    }
  }

  async function handleToggleCategory(categoryId: string) {
    const seq = ++fieldSeqRef.current.categories;
    const prevCategories = latestCardRef.current.categories;
    const exists = prevCategories.some((c) => c.id === categoryId);
    const nextIds = exists
      ? prevCategories.filter((c) => c.id !== categoryId).map((c) => c.id)
      : [...prevCategories.map((c) => c.id), categoryId];
    const allKnown = [...categories];
    for (const c of prevCategories) {
      if (!allKnown.some((x) => x.id === c.id)) allKnown.push(c);
    }
    const nextCategories = allKnown.filter((c) => nextIds.includes(c.id));
    patchCard((curr) => ({ ...curr, categories: nextCategories }));
    try {
      const updated = await runQueuedMutation(() =>
        updateCardAction(
          groupId,
          boardId,
          card.id,
          { categoryIds: nextIds },
          { notify: false }
        )
      );
      patchCard((curr) => ({ ...curr, updated_at: updated.updated_at }));
    } catch (err) {
      if (fieldSeqRef.current.categories === seq) {
        patchCard((curr) => ({ ...curr, categories: prevCategories }));
      }
      showToast(err instanceof Error ? err.message : "Failed to update categories", "error");
    }
  }

  async function handleCreateInlineCategory(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = newCategoryName.trim();
    if (!trimmed || creatingCategory) return;
    setCreatingCategory(true);
    try {
      const created = await createCategoryAction(groupId, trimmed, newCategoryColor);
      onCategoryCreated?.(created);
      setNewCategoryName("");
      const seq = ++fieldSeqRef.current.categories;
      const prevCategories = latestCardRef.current.categories;
      const nextCategories = prevCategories.some((c) => c.id === created.id)
        ? prevCategories
        : [...prevCategories, created];
      const nextIds = nextCategories.map((c) => c.id);
      patchCard((curr) => ({
        ...curr,
        categories: curr.categories.some((c) => c.id === created.id)
          ? curr.categories
          : [...curr.categories, created],
      }));
      try {
        const updated = await runQueuedMutation(() =>
          updateCardAction(
            groupId,
            boardId,
            card.id,
            { categoryIds: nextIds },
            { notify: false }
          )
        );
        patchCard((curr) => ({ ...curr, updated_at: updated.updated_at }));
      } catch (err) {
        if (fieldSeqRef.current.categories === seq) {
          patchCard((curr) => ({ ...curr, categories: prevCategories }));
        }
        throw err;
      }
      showToast(`Created category "${created.name}"`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to create category", "error");
    } finally {
      setCreatingCategory(false);
    }
  }

  async function handleSaveAsTemplate(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = saveTemplateName.trim();
    if (!trimmed || savingTemplate) return;
    setSavingTemplate(true);
    try {
      await waitForCardQueueIdle(card.id);
      const tpl = await saveCardAsTemplateAction(groupId, card.id, trimmed);
      onTemplateCreated?.(tpl);
      setShowSaveTemplateForm(false);
      showToast(`Saved template "${tpl.name}"`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to save template", "error");
    } finally {
      setSavingTemplate(false);
    }
  }

  async function handleSaveSchedule(dateVal: string, timeVal: string) {
    const seq = ++fieldSeqRef.current.schedule;
    const prevScheduledAt = latestCardRef.current.scheduled_at;
    const prevHasSpecificTime = latestCardRef.current.has_specific_time;
    setScheduledDate(dateVal);
    setScheduledTime(timeVal);
    if (!dateVal) {
      patchCard((curr) => ({ ...curr, scheduled_at: null, has_specific_time: false }));
      try {
        const updated = await runQueuedMutation(() =>
          updateCardAction(
            groupId,
            boardId,
            card.id,
            { scheduledAt: null, hasSpecificTime: false },
            { notify: false }
          )
        );
        patchCard((curr) => ({ ...curr, updated_at: updated.updated_at }));
        showToast("Removed scheduled date");
      } catch (err) {
        if (fieldSeqRef.current.schedule === seq) {
          patchCard((curr) => ({
            ...curr,
            scheduled_at: prevScheduledAt,
            has_specific_time: prevHasSpecificTime,
          }));
          const prevInputs = toLocalDateTimeInputs(prevScheduledAt, prevHasSpecificTime);
          setScheduledDate(prevInputs.date);
          setScheduledTime(prevInputs.time);
        }
        showToast(err instanceof Error ? err.message : "Failed to update schedule", "error");
      }
      return;
    }

    const hasTime = Boolean(timeVal);
    const iso = hasTime
      ? new Date(`${dateVal}T${timeVal}:00`).toISOString()
      : new Date(`${dateVal}T12:00:00`).toISOString();

    patchCard((curr) => ({ ...curr, scheduled_at: iso, has_specific_time: hasTime }));
    try {
      const updated = await runQueuedMutation(() =>
        updateCardAction(
          groupId,
          boardId,
          card.id,
          { scheduledAt: iso, hasSpecificTime: hasTime },
          { notify: false }
        )
      );
      patchCard((curr) => ({ ...curr, updated_at: updated.updated_at }));
      showToast("Updated schedule");
    } catch (err) {
      if (fieldSeqRef.current.schedule === seq) {
        patchCard((curr) => ({
          ...curr,
          scheduled_at: prevScheduledAt,
          has_specific_time: prevHasSpecificTime,
        }));
        const prevInputs = toLocalDateTimeInputs(prevScheduledAt, prevHasSpecificTime);
        setScheduledDate(prevInputs.date);
        setScheduledTime(prevInputs.time);
      }
      showToast(err instanceof Error ? err.message : "Failed to update schedule", "error");
    }
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 50 * 1024 * 1024) {
      showToast("Max single file upload is 50 MB (use External Links for raw 4K video)", "error");
      return;
    }

    setUploading(true);
    try {
      const supabase = createClient();
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const storagePath = `${groupId}/${card.id}/${crypto.randomUUID()}-${safeName}`;
      const { error } = await supabase.storage.from("card-assets").upload(storagePath, file, {
        upsert: false,
      });
      if (error) throw new Error(error.message);

      localTouchedCollectionsRef.current.attachments = true;
      const att = await runQueuedMutation(() =>
        registerAttachmentAction(groupId, boardId, card.id, {
          storagePath,
          fileName: file.name,
          mimeType: file.type || "application/octet-stream",
          sizeBytes: file.size,
        })
      );
      localAddedIdsRef.current.attachmentIds.add(att.id);
      patchCard((curr) => ({
        ...curr,
        attachments: [...curr.attachments, att],
        cover_url:
          curr.cover_url ??
          (att.mime_type.startsWith("image/") ? att.signed_url ?? null : null),
      }));
      showToast(`Uploaded ${file.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Upload failed", "error");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  }

  async function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    const text = commentBody.trim();
    if (!text || formLockRef.current.addComment) return;
    formLockRef.current.addComment = true;
    localTouchedCollectionsRef.current.comments = true;
    setCommentBody("");
    try {
      const cm = await runQueuedMutation(() =>
        addCommentAction(groupId, boardId, card.id, text, { notify: false })
      );
      localAddedIdsRef.current.commentIds.add(cm.id);
      patchCard((curr) => ({ ...curr, comments: [...curr.comments, cm] }));
    } catch (err) {
      setCommentBody(text);
      showToast(err instanceof Error ? err.message : "Failed to post comment", "error");
    } finally {
      formLockRef.current.addComment = false;
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-end md:items-center justify-center md:p-4"
      onClick={() => finalizeAndClose()}
    >
      <div
        className="w-full h-[94vh] md:h-auto md:max-h-[90vh] md:max-w-5xl rounded-t-3xl md:rounded-2xl border border-[var(--border)] bg-[var(--surface)] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div className="p-4 border-b border-[var(--border)] flex items-start justify-between gap-3">
          <div className="space-y-1.5 flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={card.column_id}
                disabled={card.is_archived}
                onChange={async (e) => {
                  const colId = e.target.value;
                  const seq = ++fieldSeqRef.current.column;
                  const prevColId = latestCardRef.current.column_id;
                  const prevCompletedAt = latestCardRef.current.completed_at;
                  const prevCol = columns.find((c) => c.id === prevColId);
                  const nextCol = columns.find((c) => c.id === colId);
                  const nextCompletedAt = nextCol?.is_done_column
                    ? prevCompletedAt ?? new Date().toISOString()
                    : prevCol?.is_done_column
                    ? null
                    : prevCompletedAt;
                  patchCard((curr) => ({
                    ...curr,
                    column_id: colId,
                    completed_at: nextCompletedAt,
                  }));
                  try {
                    const updated = await runQueuedMutation(() =>
                      updateCardAction(
                        groupId,
                        boardId,
                        card.id,
                        { columnId: colId },
                        { notify: false }
                      )
                    );
                    if (fieldSeqRef.current.column === seq) {
                      patchCard((curr) => ({
                        ...curr,
                        completed_at: updated.completed_at,
                        updated_at: updated.updated_at,
                      }));
                    }
                  } catch (err) {
                    if (fieldSeqRef.current.column === seq) {
                      patchCard((curr) => ({
                        ...curr,
                        column_id: prevColId,
                        completed_at: prevCompletedAt,
                      }));
                    }
                    showToast(
                      err instanceof Error ? err.message : "Failed to move column",
                      "error"
                    );
                  }
                }}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1 text-xs font-semibold disabled:opacity-60"
              >
                {columns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>

              {card.is_archived ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[var(--warning)]">
                  <Archive className="h-3 w-3" />
                  Archived
                  {card.archived_at &&
                    ` · ${new Date(card.archived_at).toLocaleDateString()}`}
                </span>
              ) : isFinished ? (
                <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--success)]/40 bg-[var(--success)]/12 px-2.5 py-0.5 text-[11px] font-semibold text-[var(--success)]">
                  <CheckCircle2 className="h-3 w-3" />
                  <span>Finished</span>
                  {autoArchiveInfo && (
                    <span className="font-normal text-[var(--muted)]" title={autoArchiveInfo.fullLabel}>
                      · {autoArchiveInfo.shortLabel}
                    </span>
                  )}
                  {!currentColumn?.is_done_column && (
                    <button
                      type="button"
                      onClick={async () => {
                        const seq = ++fieldSeqRef.current.completed;
                        const prevCompletedAt = latestCardRef.current.completed_at;
                        patchCard((curr) => ({ ...curr, completed_at: null }));
                        try {
                          const updated = await runQueuedMutation(() =>
                            updateCardAction(
                              groupId,
                              boardId,
                              card.id,
                              { isCompleted: false },
                              { notify: false }
                            )
                          );
                          if (fieldSeqRef.current.completed === seq) {
                            patchCard((curr) => ({
                              ...curr,
                              completed_at: updated.completed_at,
                              updated_at: updated.updated_at,
                            }));
                          }
                          showToast("Ticket reopened");
                        } catch (err) {
                          if (fieldSeqRef.current.completed === seq) {
                            patchCard((curr) => ({ ...curr, completed_at: prevCompletedAt }));
                          }
                          showToast(
                            err instanceof Error ? err.message : "Failed to reopen ticket",
                            "error"
                          );
                        }
                      }}
                      className="ml-1 underline hover:opacity-80"
                    >
                      Reopen
                    </button>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={async () => {
                    const seq = ++fieldSeqRef.current.completed;
                    const prevCompletedAt = latestCardRef.current.completed_at;
                    const nowIso = new Date().toISOString();
                    patchCard((curr) => ({ ...curr, completed_at: nowIso }));
                    try {
                      const updated = await runQueuedMutation(() =>
                        updateCardAction(
                          groupId,
                          boardId,
                          card.id,
                          { isCompleted: true },
                          { notify: false }
                        )
                      );
                      if (fieldSeqRef.current.completed === seq) {
                        patchCard((curr) => ({
                          ...curr,
                          completed_at: updated.completed_at,
                          updated_at: updated.updated_at,
                        }));
                      }
                      showToast("Marked finished (collapses on board & auto-archives in 7 days)");
                    } catch (err) {
                      if (fieldSeqRef.current.completed === seq) {
                        patchCard((curr) => ({ ...curr, completed_at: prevCompletedAt }));
                      }
                      showToast(
                        err instanceof Error ? err.message : "Failed to finish ticket",
                        "error"
                      );
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--muted)] hover:border-[var(--success)] hover:text-[var(--success)] transition"
                >
                  <CheckCircle2 className="h-3 w-3" /> Mark Finished
                </button>
              )}

              {swimlanes.length > 0 && (
                <select
                  value={card.swimlane_id ?? ""}
                  onChange={async (e) => {
                    const laneId = e.target.value || null;
                    const seq = ++fieldSeqRef.current.swimlane;
                    const prevLaneId = latestCardRef.current.swimlane_id;
                    patchCard((curr) => ({ ...curr, swimlane_id: laneId }));
                    try {
                      const updated = await runQueuedMutation(() =>
                        updateCardAction(
                          groupId,
                          boardId,
                          card.id,
                          { swimlaneId: laneId },
                          { notify: false }
                        )
                      );
                      patchCard((curr) => ({ ...curr, updated_at: updated.updated_at }));
                    } catch (err) {
                      if (fieldSeqRef.current.swimlane === seq) {
                        patchCard((curr) => ({ ...curr, swimlane_id: prevLaneId }));
                      }
                      showToast(
                        err instanceof Error ? err.message : "Failed to change swimlane",
                        "error"
                      );
                    }
                  }}
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1 text-xs"
                >
                  <option value="">No Swimlane</option>
                  {swimlanes.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              )}

              {card.created_by_agent && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--muted)]">
                  <Bot className="h-3 w-3 text-[var(--primary)]" />
                  Created by {card.created_by_agent.name}
                </span>
              )}
            </div>

            {editingTitle ? (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  autoFocus
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleSaveTitle();
                  }}
                  className="w-full rounded-xl border border-[var(--primary)] bg-[var(--surface-2)] px-3 py-1.5 text-base font-semibold"
                />
                <button
                  type="button"
                  onClick={() => void handleSaveTitle()}
                  className="px-3 py-1.5 rounded-xl bg-[var(--primary)] text-[var(--primary-fg)] text-xs font-semibold"
                >
                  Save
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-semibold truncate">{card.title}</h2>
                <button
                  type="button"
                  onClick={() => {
                    setTitleDraft(card.title);
                    setEditingTitle(true);
                  }}
                  className="p-1 rounded-lg text-[var(--muted)] hover:text-[var(--fg)]"
                  title="Edit title"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {(busy || uploading) && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1 text-[11px] text-[var(--muted)]">
                <Loader2 className="h-3 w-3 animate-spin text-[var(--primary)]" />
                {uploading ? "Uploading..." : "Saving..."}
              </span>
            )}
            {otherBoards.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const nextOpen = !showMoveBoardForm;
                  setShowMoveBoardForm(nextOpen);
                  if (nextOpen) {
                    const dest = targetBoardId && otherBoards.some((b) => b.id === targetBoardId)
                      ? targetBoardId
                      : otherBoards[0].id;
                    void loadTargetBoardStructure(dest);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 text-xs font-medium hover:border-[var(--primary)]"
                title="Move this ticket to another board"
              >
                <ArrowRightLeft className="h-3.5 w-3.5 text-[var(--primary)]" />
                <span className="hidden sm:inline">Move Board</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSaveTemplateName(card.title);
                setShowSaveTemplateForm((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 text-xs font-medium hover:border-[var(--primary)]"
              title="Save this card's brief, categories, copy fields & checklists as a template"
            >
              <LayoutTemplate className="h-3.5 w-3.5 text-[var(--primary)]" />
              <span className="hidden sm:inline">Save as Template</span>
            </button>
            {canCopyCombo && (
              <button
                type="button"
                onClick={() =>
                  void copyText(
                    "combo",
                    "Caption + Hashtags",
                    [captionField?.content, hashtagsField?.content].filter(Boolean).join("\n\n")
                  )
                }
                className="hidden sm:inline-flex items-center gap-1.5 rounded-xl bg-[var(--primary)] text-[var(--primary-fg)] px-3 py-1.5 text-xs font-semibold"
              >
                {copiedKey === "combo" ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                Copy Caption + Hashtags
              </button>
            )}
            <button
              type="button"
              onClick={() => finalizeAndClose()}
              className="p-2 rounded-xl bg-[var(--surface-2)] hover:border-[var(--primary)] border border-[var(--border)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {showMoveBoardForm && otherBoards.length > 0 && (
          <form
            onSubmit={handleMoveToBoard}
            className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-b border-[var(--border)] bg-[var(--surface-2)] text-xs"
          >
            <ArrowRightLeft className="h-3.5 w-3.5 text-[var(--primary)] shrink-0" />
            <span className="font-semibold">Move to board:</span>
            <select
              value={targetBoardId}
              onChange={(e) => void loadTargetBoardStructure(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium"
            >
              {otherBoards.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>

            {loadingTargets ? (
              <span className="inline-flex items-center gap-1 text-[var(--muted)]">
                <Loader2 className="h-3 w-3 animate-spin" /> Loading columns...
              </span>
            ) : targetColumns.length === 0 ? (
              <span className="text-[var(--warning)] font-medium">
                No columns on selected board yet.
              </span>
            ) : (
              <>
                <select
                  value={targetColId}
                  onChange={(e) => setTargetColId(e.target.value)}
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                >
                  {targetColumns.map((col) => (
                    <option key={col.id} value={col.id}>
                      {col.name}
                    </option>
                  ))}
                </select>
                {targetSwimlanes.length > 0 && (
                  <select
                    value={targetLaneId}
                    onChange={(e) => setTargetLaneId(e.target.value)}
                    className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                  >
                    <option value="">No Swimlane</option>
                    {targetSwimlanes.map((lane) => (
                      <option key={lane.id} value={lane.id}>
                        {lane.name}
                      </option>
                    ))}
                  </select>
                )}
              </>
            )}

            <button
              type="submit"
              disabled={movingBoard || loadingTargets || !targetColId}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--primary)] px-3 py-1.5 font-semibold text-[var(--primary-fg)] disabled:opacity-50"
            >
              {movingBoard && <Loader2 className="h-3 w-3 animate-spin" />}
              {movingBoard ? "Moving..." : "Move Ticket"}
            </button>
            <button
              type="button"
              onClick={() => setShowMoveBoardForm(false)}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5"
            >
              Cancel
            </button>
          </form>
        )}

        {showSaveTemplateForm && (
          <form
            onSubmit={handleSaveAsTemplate}
            className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-b border-[var(--border)] bg-[var(--primary-soft)]/30 text-xs"
          >
            <LayoutTemplate className="h-3.5 w-3.5 text-[var(--primary)] shrink-0" />
            <span className="font-semibold">Save card as template:</span>
            <input
              type="text"
              required
              autoFocus
              value={saveTemplateName}
              onChange={(e) => setSaveTemplateName(e.target.value)}
              placeholder="Template name (e.g., Instagram Reel)"
              className="flex-1 min-w-[180px] rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
            />
            <button
              type="submit"
              disabled={savingTemplate || !saveTemplateName.trim()}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--primary)] px-3 py-1.5 font-semibold text-[var(--primary-fg)] disabled:opacity-50"
            >
              {savingTemplate && <Loader2 className="h-3 w-3 animate-spin" />}
              {savingTemplate ? "Saving..." : "Save Template"}
            </button>
            <button
              type="button"
              onClick={() => setShowSaveTemplateForm(false)}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5"
            >
              Cancel
            </button>
          </form>
        )}

        {/* Scrollable 2-Column Body */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-[1fr_320px]">
          {/* Left Main Content */}
          <div className="p-4 sm:p-5 space-y-6 border-b lg:border-b-0 lg:border-r border-[var(--border)]">
            {/* Dedicated 1-Click Copy Fields */}
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                    Copy-Ready Fields
                  </h3>
                  <p className="text-[11px] text-[var(--muted)]">
                    Read-only copy mode by default — tap Copy without triggering the keyboard.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddCopyField((s) => !s)}
                  className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 text-xs font-medium hover:border-[var(--primary)]"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Copy Field
                </button>
              </div>

              {showAddCopyField && (
                <div className="rounded-xl border border-[var(--primary)]/50 bg-[var(--surface-2)] p-3 space-y-3">
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-[var(--muted)]">
                      Quick Presets:
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {QUICK_COPY_PRESETS.filter(
                        (p) => !card.copy_fields.some((f) => f.field_key === p.field_key)
                      ).map((preset) => (
                        <button
                          key={preset.field_key}
                          type="button"
                          onClick={() => void handleQuickPreset(preset)}
                          className="px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-xs font-medium hover:border-[var(--primary)]"
                        >
                          + {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <form onSubmit={handleAddCopyField} className="space-y-2 pt-2 border-t border-[var(--border)]">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        required
                        value={newFieldLabel}
                        onChange={(e) => {
                          setNewFieldLabel(e.target.value);
                          if (!newFieldKey) {
                            setNewFieldKey(
                              e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "_")
                            );
                          }
                        }}
                        placeholder="Label (e.g., Sponsor CTA)"
                        className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                      />
                      <input
                        type="text"
                        required
                        value={newFieldKey}
                        onChange={(e) => setNewFieldKey(e.target.value)}
                        placeholder="key (e.g., sponsor_cta)"
                        className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                      />
                      <select
                        value={newFieldType}
                        onChange={(e) => setNewFieldType(e.target.value as CopyFieldType)}
                        className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                      >
                        <option value="multiline">Multiline Text</option>
                        <option value="short_text">Short Title / Hook</option>
                        <option value="hashtags">Hashtags</option>
                        <option value="tags_csv">Comma Tags</option>
                      </select>
                    </div>
                    <textarea
                      rows={2}
                      value={newFieldContent}
                      onChange={(e) => setNewFieldContent(e.target.value)}
                      placeholder="Paste or draft content..."
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2 text-xs"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowAddCopyField(false)}
                        className="px-2.5 py-1 text-xs text-[var(--muted)]"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="px-3 py-1 rounded-lg bg-[var(--primary)] text-[var(--primary-fg)] text-xs font-semibold"
                      >
                        Add Block
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {card.copy_fields.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--border)] p-4 text-center text-xs text-[var(--muted)]">
                  No copy fields yet. Click <strong>+ Add Copy Field</strong> or ask your AI agent to populate Title, Caption, and Hashtags.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {card.copy_fields.map((cf) => {
                    const isEditing = editingFieldKey === cf.field_key;
                    const len = cf.content.length;
                    const overLimit = cf.char_limit ? len > cf.char_limit : false;

                    return (
                      <div
                        key={cf.id}
                        className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-xs font-semibold truncate">{cf.label}</span>
                            <span
                              className={`text-[11px] ${
                                overLimit ? "text-[var(--danger)] font-semibold" : "text-[var(--muted)]"
                              }`}
                            >
                              {cf.char_limit ? `${len}/${cf.char_limit}` : `${len} chars`}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {isEditing ? (
                              <button
                                type="button"
                                onClick={() => void handleSaveCopyField(cf.field_key)}
                                className="px-2.5 py-1 rounded-lg bg-[var(--success)] text-white text-xs font-semibold"
                              >
                                Save
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingFieldKey(cf.field_key);
                                  setFieldLabelDraft(cf.label);
                                  setFieldContentDraft(cf.content);
                                }}
                                className="px-2 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-xs"
                              >
                                Edit
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void copyText(cf.field_key, cf.label, cf.content)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--primary)] text-[var(--primary-fg)] text-xs font-semibold"
                            >
                              {copiedKey === cf.field_key ? (
                                <>
                                  <Check className="h-3 w-3" /> Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" /> Copy
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                const prevCopyFields = latestCardRef.current.copy_fields;
                                const seqKey = `copy:${cf.field_key}`;
                                const seq = (itemSeqRef.current[seqKey] =
                                  (itemSeqRef.current[seqKey] ?? 0) + 1);
                                localTouchedCollectionsRef.current.copyFields = true;
                                patchCard((curr) => ({
                                  ...curr,
                                  copy_fields: curr.copy_fields.filter(
                                    (x) => x.field_key !== cf.field_key
                                  ),
                                }));
                                try {
                                  await runQueuedMutation(() =>
                                    deleteCopyFieldAction(groupId, boardId, card.id, cf.field_key)
                                  );
                                } catch (err) {
                                  if (itemSeqRef.current[seqKey] === seq) {
                                    patchCard((curr) => ({
                                      ...curr,
                                      copy_fields: prevCopyFields,
                                    }));
                                  }
                                  showToast(
                                    err instanceof Error
                                      ? err.message
                                      : "Failed to delete copy field",
                                    "error"
                                  );
                                }
                              }}
                              className="p-1 text-[var(--muted)] hover:text-[var(--danger)]"
                              title="Remove field"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {isEditing ? (
                          <textarea
                            rows={4}
                            autoFocus
                            value={fieldContentDraft}
                            onChange={(e) => setFieldContentDraft(e.target.value)}
                            className="w-full rounded-lg border border-[var(--primary)] bg-[var(--surface)] p-2.5 text-xs leading-relaxed"
                          />
                        ) : (
                          <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed select-all text-[var(--fg)]">
                            {cf.content || (
                              <span className="text-[var(--muted)] italic">Empty — click Edit to fill</span>
                            )}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Production Notes / Description */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                  Production Notes
                </h3>
                {editingDesc ? (
                  <button
                    type="button"
                    onClick={() => void handleSaveDesc()}
                    className="px-2.5 py-1 rounded-lg bg-[var(--primary)] text-[var(--primary-fg)] text-xs font-semibold"
                  >
                    Save Notes
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setDescDraft(card.description);
                      setEditingDesc(true);
                    }}
                    className="text-xs text-[var(--primary)] hover:underline"
                  >
                    Edit
                  </button>
                )}
              </div>

              {editingDesc ? (
                <textarea
                  rows={4}
                  autoFocus
                  value={descDraft}
                  onChange={(e) => setDescDraft(e.target.value)}
                  placeholder="Filming notes, b-roll reminders, angle ideas..."
                  className="w-full rounded-xl border border-[var(--primary)] bg-[var(--surface-2)] p-3 text-xs"
                />
              ) : (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 text-xs whitespace-pre-wrap min-h-[52px]">
                  {card.description || (
                    <span className="text-[var(--muted)]">No notes added yet.</span>
                  )}
                </div>
              )}
            </section>

            {/* Checklists */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)] flex items-center gap-1.5">
                  <CheckSquare className="h-3.5 w-3.5" /> Checklists
                </h3>
                <button
                  type="button"
                  onClick={() => setAddingChecklist((s) => !s)}
                  className="text-xs text-[var(--primary)] font-medium hover:underline"
                >
                  + Add Checklist
                </button>
              </div>

              {addingChecklist && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const title = newChecklistTitle.trim();
                    if (!title || formLockRef.current.addChecklist) return;
                    formLockRef.current.addChecklist = true;
                    localTouchedCollectionsRef.current.checklists = true;
                    setNewChecklistTitle("");
                    setAddingChecklist(false);
                    try {
                      const cl = await runQueuedMutation(() =>
                        addChecklistAction(groupId, boardId, card.id, title)
                      );
                      localAddedIdsRef.current.checklistIds.add(cl.id);
                      patchCard((curr) => ({
                        ...curr,
                        checklists: [...curr.checklists, { ...cl, items: [] }],
                      }));
                    } catch (err) {
                      showToast(
                        err instanceof Error ? err.message : "Failed to add checklist",
                        "error"
                      );
                    } finally {
                      formLockRef.current.addChecklist = false;
                    }
                  }}
                  className="flex gap-2"
                >
                  <input
                    type="text"
                    autoFocus
                    value={newChecklistTitle}
                    onChange={(e) => setNewChecklistTitle(e.target.value)}
                    placeholder="Checklist title (e.g., Publish QA)"
                    className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-xs"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-xl bg-[var(--primary)] text-[var(--primary-fg)] text-xs font-semibold"
                  >
                    Add
                  </button>
                </form>
              )}

              {card.checklists.map((cl) => {
                const total = cl.items.length;
                const done = cl.items.filter((i) => i.is_completed).length;
                const pct = total > 0 ? Math.round((done / total) * 100) : 0;

                return (
                  <div
                    key={cl.id}
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">
                        {cl.title}{" "}
                        <span className="text-[var(--muted)] font-normal">
                          ({done}/{total} · {pct}%)
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          const removedChecklist = cl;
                          localTouchedCollectionsRef.current.checklists = true;
                          patchCard((curr) => ({
                            ...curr,
                            checklists: curr.checklists.filter((x) => x.id !== cl.id),
                          }));
                          try {
                            await runQueuedMutation(() =>
                              deleteChecklistAction(groupId, boardId, cl.id)
                            );
                          } catch (err) {
                            patchCard((curr) => ({
                              ...curr,
                              checklists: curr.checklists.some((x) => x.id === removedChecklist.id)
                                ? curr.checklists
                                : [...curr.checklists, removedChecklist].sort(
                                    (a, b) => a.position - b.position
                                  ),
                            }));
                            showToast(
                              err instanceof Error ? err.message : "Failed to delete checklist",
                              "error"
                            );
                          }
                        }}
                        className="text-[var(--muted)] hover:text-[var(--danger)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="h-1.5 rounded-full bg-[var(--surface)] overflow-hidden">
                      <div
                        className="h-full bg-[var(--success)] transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    <div className="space-y-1.5">
                      {cl.items.map((item) => (
                        <div key={item.id} className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-2 text-xs cursor-pointer flex-1">
                            <input
                              type="checkbox"
                              checked={item.is_completed}
                              onChange={async (e) => {
                                const checked = e.target.checked;
                                const prevCompleted = item.is_completed;
                                const seqKey = `item:${item.id}`;
                                const seq = (itemSeqRef.current[seqKey] =
                                  (itemSeqRef.current[seqKey] ?? 0) + 1);
                                localTouchedCollectionsRef.current.checklists = true;
                                patchCard((curr) => ({
                                  ...curr,
                                  checklists: curr.checklists.map((c) =>
                                    c.id === cl.id
                                      ? {
                                          ...c,
                                          items: c.items.map((it) =>
                                            it.id === item.id
                                              ? { ...it, is_completed: checked }
                                              : it
                                          ),
                                        }
                                      : c
                                  ),
                                }));
                                try {
                                  const savedItem = await runQueuedMutation(() =>
                                    toggleChecklistItemAction(
                                      groupId,
                                      boardId,
                                      item.id,
                                      checked
                                    )
                                  );
                                  if (itemSeqRef.current[seqKey] === seq) {
                                    patchCard((curr) => ({
                                      ...curr,
                                      checklists: curr.checklists.map((c) =>
                                        c.id === cl.id
                                          ? {
                                              ...c,
                                              items: c.items.map((it) =>
                                                it.id === item.id
                                                  ? {
                                                      ...it,
                                                      is_completed: savedItem.is_completed,
                                                      completed_by: savedItem.completed_by,
                                                      completed_at: savedItem.completed_at,
                                                    }
                                                  : it
                                              ),
                                            }
                                          : c
                                      ),
                                    }));
                                  }
                                } catch (err) {
                                  if (itemSeqRef.current[seqKey] === seq) {
                                    patchCard((curr) => ({
                                      ...curr,
                                      checklists: curr.checklists.map((c) =>
                                        c.id === cl.id
                                          ? {
                                              ...c,
                                              items: c.items.map((it) =>
                                                it.id === item.id
                                                  ? { ...it, is_completed: prevCompleted }
                                                  : it
                                              ),
                                            }
                                          : c
                                      ),
                                    }));
                                  }
                                  showToast(
                                    err instanceof Error
                                      ? err.message
                                      : "Failed to update checklist item",
                                    "error"
                                  );
                                }
                              }}
                              className="h-4 w-4 accent-[var(--primary)]"
                            />
                            <span
                              className={
                                item.is_completed ? "line-through text-[var(--muted)]" : ""
                              }
                            >
                              {item.text}
                            </span>
                          </label>
                          <button
                            type="button"
                            onClick={async () => {
                              const removedItem = item;
                              localTouchedCollectionsRef.current.checklists = true;
                              patchCard((curr) => ({
                                ...curr,
                                checklists: curr.checklists.map((c) =>
                                  c.id === cl.id
                                    ? { ...c, items: c.items.filter((it) => it.id !== item.id) }
                                    : c
                                ),
                              }));
                              try {
                                await runQueuedMutation(() =>
                                  deleteChecklistItemAction(groupId, boardId, item.id)
                                );
                              } catch (err) {
                                patchCard((curr) => ({
                                  ...curr,
                                  checklists: curr.checklists.map((c) =>
                                    c.id === cl.id
                                      ? {
                                          ...c,
                                          items: c.items.some((it) => it.id === removedItem.id)
                                            ? c.items
                                            : [...c.items, removedItem].sort(
                                                (a, b) => a.position - b.position
                                              ),
                                        }
                                      : c
                                  ),
                                }));
                                showToast(
                                  err instanceof Error
                                    ? err.message
                                    : "Failed to delete checklist item",
                                  "error"
                                );
                              }
                            }}
                            className="text-[var(--muted)] hover:text-[var(--danger)] p-0.5"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>

                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const text = newItemTexts[cl.id]?.trim();
                        const lockKey = `addItem:${cl.id}`;
                        if (!text || formLockRef.current[lockKey]) return;
                        formLockRef.current[lockKey] = true;
                        localTouchedCollectionsRef.current.checklists = true;
                        setNewItemTexts((prev) => ({ ...prev, [cl.id]: "" }));
                        try {
                          const newItem = await runQueuedMutation(() =>
                            addChecklistItemAction(groupId, boardId, cl.id, text)
                          );
                          localAddedIdsRef.current.checklistItemIds.add(newItem.id);
                          patchCard((curr) => ({
                            ...curr,
                            checklists: curr.checklists.map((c) =>
                              c.id === cl.id ? { ...c, items: [...c.items, newItem] } : c
                            ),
                          }));
                        } catch (err) {
                          setNewItemTexts((prev) => ({ ...prev, [cl.id]: text }));
                          showToast(
                            err instanceof Error ? err.message : "Failed to add checklist item",
                            "error"
                          );
                        } finally {
                          formLockRef.current[lockKey] = false;
                        }
                      }}
                      className="flex gap-1.5 pt-1"
                    >
                      <input
                        type="text"
                        value={newItemTexts[cl.id] ?? ""}
                        onChange={(e) =>
                          setNewItemTexts((prev) => ({ ...prev, [cl.id]: e.target.value }))
                        }
                        placeholder="Add checklist item..."
                        className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="submit"
                        className="px-2.5 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs font-medium"
                      >
                        Add
                      </button>
                    </form>
                  </div>
                );
              })}
            </section>

            {/* Attachments (Supabase Private Storage) */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)] flex items-center gap-1.5">
                  <Paperclip className="h-3.5 w-3.5" /> Files &amp; Assets (Supabase Storage)
                </h3>
                <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-xl bg-[var(--primary)] text-[var(--primary-fg)] px-3 py-1.5 text-xs font-semibold">
                  <Upload className="h-3.5 w-3.5" />
                  <span>{uploading ? "Uploading..." : "Upload File"}</span>
                  <input
                    type="file"
                    className="hidden"
                    disabled={uploading}
                    onChange={handleFileUpload}
                  />
                </label>
              </div>

              {card.attachments.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--border)] p-4 text-center text-xs text-[var(--muted)]">
                  Upload thumbnails, carousel PNGs, or scripts (&lt;50 MB). Put raw 4K footage in External Links.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {card.attachments.map((att) => {
                    const isImage = att.mime_type.startsWith("image/");
                    const isCover = card.cover_attachment_id === att.id;

                    return (
                      <div
                        key={att.id}
                        className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-2.5 space-y-2"
                      >
                        {isImage && att.signed_url && (
                          <div className="h-28 rounded-lg overflow-hidden bg-[var(--surface)]">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={att.signed_url}
                              alt={att.file_name}
                              className="h-full w-full object-cover"
                            />
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-medium truncate">{att.file_name}</div>
                            <div className="text-[11px] text-[var(--muted)]">
                              {formatBytes(att.size_bytes)}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {isImage && (
                              <button
                                type="button"
                                onClick={async () => {
                                  const nextCover = isCover ? null : att.id;
                                  const seq = ++fieldSeqRef.current.cover;
                                  const prevCoverId = latestCardRef.current.cover_attachment_id;
                                  const prevCoverUrl = latestCardRef.current.cover_url;
                                  localTouchedCollectionsRef.current.cover = true;
                                  patchCard((curr) => ({
                                    ...curr,
                                    cover_attachment_id: nextCover,
                                    cover_url: nextCover ? att.signed_url ?? null : null,
                                  }));
                                  try {
                                    const updated = await runQueuedMutation(() =>
                                      updateCardAction(
                                        groupId,
                                        boardId,
                                        card.id,
                                        { coverAttachmentId: nextCover },
                                        { notify: false }
                                      )
                                    );
                                    patchCard((curr) => ({
                                      ...curr,
                                      updated_at: updated.updated_at,
                                    }));
                                  } catch (err) {
                                    if (fieldSeqRef.current.cover === seq) {
                                      patchCard((curr) => ({
                                        ...curr,
                                        cover_attachment_id: prevCoverId,
                                        cover_url: prevCoverUrl,
                                      }));
                                    }
                                    showToast(
                                      err instanceof Error
                                        ? err.message
                                        : "Failed to update cover",
                                      "error"
                                    );
                                  }
                                }}
                                title="Set as Cover"
                                className={`p-1.5 rounded-lg border text-xs ${
                                  isCover
                                    ? "bg-[var(--primary)] text-[var(--primary-fg)] border-[var(--primary)]"
                                    : "border-[var(--border)] bg-[var(--surface)]"
                                }`}
                              >
                                <ImageIcon className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {att.signed_url && (
                              <a
                                href={att.signed_url}
                                download={att.file_name}
                                target="_blank"
                                rel="noreferrer"
                                className="p-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)]"
                                title="Download file"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={async () => {
                                const removedAtt = att;
                                const prevCoverId = latestCardRef.current.cover_attachment_id;
                                const prevCoverUrl = latestCardRef.current.cover_url;
                                localTouchedCollectionsRef.current.attachments = true;
                                patchCard((curr) => ({
                                  ...curr,
                                  attachments: curr.attachments.filter((x) => x.id !== att.id),
                                  ...(isCover
                                    ? { cover_attachment_id: null, cover_url: null }
                                    : {}),
                                }));
                                try {
                                  await runQueuedMutation(() =>
                                    deleteAttachmentAction(
                                      groupId,
                                      boardId,
                                      att.id,
                                      att.storage_path
                                    )
                                  );
                                } catch (err) {
                                  patchCard((curr) => ({
                                    ...curr,
                                    attachments: curr.attachments.some((x) => x.id === removedAtt.id)
                                      ? curr.attachments
                                      : [...curr.attachments, removedAtt].sort((a, b) =>
                                          a.created_at.localeCompare(b.created_at)
                                        ),
                                    ...(isCover
                                      ? {
                                          cover_attachment_id: prevCoverId,
                                          cover_url: prevCoverUrl,
                                        }
                                      : {}),
                                  }));
                                  showToast(
                                    err instanceof Error
                                      ? err.message
                                      : "Failed to delete attachment",
                                    "error"
                                  );
                                }
                              }}
                              className="p-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--danger)]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Right Metadata & Comments Column */}
          <aside className="p-4 sm:p-5 space-y-5 bg-[var(--surface-2)]/40">
            {/* Assignees (Humans + AI Queue) */}
            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                Assigned To
              </div>
              <div className="flex flex-wrap gap-1.5">
                {members.map((m) => {
                  const selected = card.assignees.some((a) => a.id === m.user_id);
                  const name = m.profile?.display_name || m.profile?.email || "Member";
                  const memberColor = m.profile ? getUserCardColor(m.profile) : "#6366f1";
                  return (
                    <button
                      key={m.user_id}
                      type="button"
                      onClick={() => void handleToggleAssignee(m.user_id)}
                      style={
                        selected
                          ? {
                              backgroundColor: memberColor,
                              borderColor: memberColor,
                              color: "#ffffff",
                            }
                          : {
                              borderColor: `color-mix(in srgb, ${memberColor} 45%, var(--border))`,
                            }
                      }
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs border transition ${
                        selected ? "font-semibold" : "bg-[var(--surface)]"
                      }`}
                    >
                      <span
                        style={
                          selected
                            ? { backgroundColor: "rgba(0,0,0,0.22)" }
                            : { backgroundColor: memberColor, color: "#ffffff" }
                        }
                        className="h-4 w-4 rounded-full flex items-center justify-center text-[10px] font-semibold"
                      >
                        {getInitials(name)}
                      </span>
                      {name}
                    </button>
                  );
                })}
              </div>

              {agents.length > 0 && (
                <div className="pt-1 space-y-1">
                  <div className="text-[11px] text-[var(--muted)]">AI Agent Task Queue:</div>
                  <select
                    value={card.assigned_agent_id ?? ""}
                    onChange={async (e) => {
                      const agId = e.target.value || null;
                      const agObj = agId ? agents.find((a) => a.id === agId) ?? null : null;
                      const seq = ++fieldSeqRef.current.assignedAgent;
                      const prevAgId = latestCardRef.current.assigned_agent_id;
                      const prevAgObj = latestCardRef.current.assigned_agent;
                      patchCard((curr) => ({
                        ...curr,
                        assigned_agent_id: agId,
                        assigned_agent: agObj,
                      }));
                      try {
                        const updated = await runQueuedMutation(() =>
                          updateCardAction(
                            groupId,
                            boardId,
                            card.id,
                            { assignedAgentId: agId },
                            { notify: false }
                          )
                        );
                        patchCard((curr) => ({ ...curr, updated_at: updated.updated_at }));
                      } catch (err) {
                        if (fieldSeqRef.current.assignedAgent === seq) {
                          patchCard((curr) => ({
                            ...curr,
                            assigned_agent_id: prevAgId,
                            assigned_agent: prevAgObj,
                          }));
                        }
                        showToast(
                          err instanceof Error ? err.message : "Failed to update AI agent",
                          "error"
                        );
                      }
                    }}
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                  >
                    <option value="">None (Human Queue)</option>
                    {agents.map((ag) => (
                      <option key={ag.id} value={ag.id}>
                        AI: {ag.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Categories */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                <FolderKanban className="h-3.5 w-3.5" />
                Categories
              </div>
              <div className="flex flex-wrap gap-1.5">
                {categories.length === 0 ? (
                  <span className="text-xs text-[var(--muted)]">
                    No categories yet — add one below.
                  </span>
                ) : (
                  categories.map((cat) => {
                    const active = card.categories.some((c) => c.id === cat.id);
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => void handleToggleCategory(cat.id)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border transition"
                        style={
                          active
                            ? { backgroundColor: cat.color, color: "#fff", borderColor: cat.color }
                            : {
                                backgroundColor: "transparent",
                                color: cat.color,
                                borderColor: `${cat.color}66`,
                              }
                        }
                      >
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: active ? "#fff" : cat.color }}
                        />
                        {cat.name}
                      </button>
                    );
                  })
                )}
              </div>
              <form onSubmit={handleCreateInlineCategory} className="flex items-center gap-1.5 pt-1">
                <input
                  type="text"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  placeholder="+ New category..."
                  className="flex-1 min-w-0 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1 text-xs"
                />
                <input
                  type="color"
                  value={newCategoryColor}
                  onChange={(e) => setNewCategoryColor(e.target.value)}
                  title="Category color"
                  className="h-7 w-8 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-0.5 shrink-0"
                />
                <button
                  type="submit"
                  disabled={creatingCategory || !newCategoryName.trim()}
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 text-xs font-medium hover:border-[var(--primary)] disabled:opacity-50"
                >
                  {creatingCategory ? "..." : "Add"}
                </button>
              </form>
            </div>

            {/* Labels */}
            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                Labels
              </div>
              <div className="flex flex-wrap gap-1.5">
                {labels.length === 0 ? (
                  <span className="text-xs text-[var(--muted)]">Create labels in Settings.</span>
                ) : (
                  labels.map((lb) => {
                    const active = card.labels.some((l) => l.id === lb.id);
                    return (
                      <button
                        key={lb.id}
                        type="button"
                        onClick={() => void handleToggleLabel(lb.id)}
                        className="px-2.5 py-1 rounded-lg text-xs font-semibold border transition"
                        style={
                          active
                            ? { backgroundColor: lb.color, color: "#fff", borderColor: lb.color }
                            : {
                                backgroundColor: "transparent",
                                color: lb.color,
                                borderColor: `${lb.color}66`,
                              }
                        }
                      >
                        {lb.name}
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Scheduled Publish Date & Time */}
            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)] flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5" /> Scheduled Date
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  value={scheduledDate}
                  onChange={(e) => void handleSaveSchedule(e.target.value, scheduledTime)}
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                />
                <input
                  type="time"
                  value={scheduledTime}
                  disabled={!scheduledDate}
                  onChange={(e) => void handleSaveSchedule(scheduledDate, e.target.value)}
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs disabled:opacity-50"
                />
              </div>
              {scheduledDate && (
                <button
                  type="button"
                  onClick={() => void handleSaveSchedule("", "")}
                  className="text-[11px] text-[var(--muted)] hover:text-[var(--danger)]"
                >
                  Clear scheduled date
                </button>
              )}
            </div>

            {/* Priority */}
            <div className="space-y-1.5">
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                Priority
              </div>
              <select
                value={card.priority}
                onChange={async (e) => {
                  const p = e.target.value as CardPriority;
                  const seq = ++fieldSeqRef.current.priority;
                  const prevPriority = latestCardRef.current.priority;
                  patchCard((curr) => ({ ...curr, priority: p }));
                  try {
                    const updated = await runQueuedMutation(() =>
                      updateCardAction(
                        groupId,
                        boardId,
                        card.id,
                        { priority: p },
                        { notify: false }
                      )
                    );
                    patchCard((curr) => ({ ...curr, updated_at: updated.updated_at }));
                  } catch (err) {
                    if (fieldSeqRef.current.priority === seq) {
                      patchCard((curr) => ({ ...curr, priority: prevPriority }));
                    }
                    showToast(
                      err instanceof Error ? err.message : "Failed to update priority",
                      "error"
                    );
                  }
                }}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>

            {/* External Media Links */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)] flex items-center gap-1.5">
                  <Link2 className="h-3.5 w-3.5" /> Links
                </span>
                <button
                  type="button"
                  onClick={() => setAddingLink((s) => !s)}
                  className="text-xs text-[var(--primary)] hover:underline"
                >
                  + Add Link
                </button>
              </div>

              {addingLink && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!linkLabel.trim() || !linkUrl.trim() || formLockRef.current.addLink) return;
                    formLockRef.current.addLink = true;
                    localTouchedCollectionsRef.current.links = true;
                    const lbl = linkLabel.trim();
                    const url = linkUrl.trim();
                    setLinkLabel("");
                    setLinkUrl("");
                    setAddingLink(false);
                    try {
                      const newLink = await runQueuedMutation(() =>
                        addCardLinkAction(groupId, boardId, card.id, lbl, url)
                      );
                      localAddedIdsRef.current.linkIds.add(newLink.id);
                      patchCard((curr) => ({ ...curr, links: [...curr.links, newLink] }));
                    } catch (err) {
                      setLinkLabel(lbl);
                      setLinkUrl(url);
                      setAddingLink(true);
                      showToast(
                        err instanceof Error ? err.message : "Failed to add link",
                        "error"
                      );
                    } finally {
                      formLockRef.current.addLink = false;
                    }
                  }}
                  className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2.5"
                >
                  <input
                    type="text"
                    required
                    value={linkLabel}
                    onChange={(e) => setLinkLabel(e.target.value)}
                    placeholder="Label (e.g., Raw 4K Drive)"
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="url"
                    required
                    value={linkUrl}
                    onChange={(e) => setLinkUrl(e.target.value)}
                    placeholder="https://..."
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 text-xs"
                  />
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setAddingLink(false)}
                      className="px-2 py-1 text-xs text-[var(--muted)]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-2.5 py-1 rounded-lg bg-[var(--primary)] text-[var(--primary-fg)] text-xs font-semibold"
                    >
                      Save
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-1.5">
                {card.links.map((lk) => (
                  <div
                    key={lk.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs"
                  >
                    <a
                      href={lk.url}
                      target="_blank"
                      rel="noreferrer"
                      className="truncate font-medium hover:text-[var(--primary)] flex items-center gap-1.5"
                    >
                      <ExternalLink className="h-3 w-3 shrink-0" />
                      <span className="truncate">{lk.label}</span>
                    </a>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => void copyText(`link:${lk.id}`, "URL", lk.url)}
                        className="p-1 text-[var(--muted)] hover:text-[var(--fg)]"
                        title="Copy URL"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const removedLink = lk;
                          localTouchedCollectionsRef.current.links = true;
                          patchCard((curr) => ({
                            ...curr,
                            links: curr.links.filter((x) => x.id !== lk.id),
                          }));
                          try {
                            await runQueuedMutation(() =>
                              deleteCardLinkAction(groupId, boardId, lk.id)
                            );
                          } catch (err) {
                            patchCard((curr) => ({
                              ...curr,
                              links: curr.links.some((x) => x.id === removedLink.id)
                                ? curr.links
                                : [...curr.links, removedLink].sort(
                                    (a, b) => a.position - b.position
                                  ),
                            }));
                            showToast(
                              err instanceof Error ? err.message : "Failed to delete link",
                              "error"
                            );
                          }
                        }}
                        className="p-1 text-[var(--muted)] hover:text-[var(--danger)]"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Comments */}
            <div className="space-y-2.5 pt-2 border-t border-[var(--border)]">
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                Comments ({card.comments.length})
              </div>
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {card.comments.map((cm) => (
                  <div
                    key={cm.id}
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2.5 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold flex items-center gap-1">
                        {cm.is_agent && <Bot className="h-3 w-3 text-[var(--primary)]" />}
                        {cm.author_name}
                      </span>
                      <span className="text-[10px] text-[var(--muted)]">
                        {new Date(cm.created_at).toLocaleDateString()}
                      </span>
                    </div>
                    <p className="whitespace-pre-wrap text-[var(--fg)]">{cm.body}</p>
                  </div>
                ))}
              </div>
              <form onSubmit={handleAddComment} className="flex gap-1.5">
                <input
                  type="text"
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                  placeholder="Write a comment (@Name)..."
                  className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  className="p-2 rounded-xl bg-[var(--primary)] text-[var(--primary-fg)]"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </form>
            </div>

            {/* Archive / Restore Card */}
            <div className="pt-2 border-t border-[var(--border)] space-y-2">
              {card.is_archived ? (
                <>
                  {columns.length > 0 && (
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-[var(--muted)] block">
                        Restore to column
                      </label>
                      <select
                        value={restoreColumnId}
                        onChange={(e) => setRestoreColumnId(e.target.value)}
                        className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                      >
                        {columns.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      if (formLockRef.current.restore) return;
                      formLockRef.current.restore = true;
                      try {
                        const restored = await runQueuedMutation(() =>
                          restoreCardAction(groupId, card.id, {
                            columnId: restoreColumnId || undefined,
                          })
                        );
                        const finalRestored = patchCard((curr) => ({
                          ...curr,
                          is_archived: false,
                          archived_at: null,
                          column_id: restored.column_id,
                          completed_at: restored.completed_at,
                          updated_at: restored.updated_at,
                        }));
                        showToast("Ticket restored to board");
                        finalizeAndClose(() => {
                          onCardRestored?.(finalRestored);
                          onClose();
                        });
                      } catch (err) {
                        showToast(
                          err instanceof Error ? err.message : "Failed to restore ticket",
                          "error"
                        );
                      } finally {
                        formLockRef.current.restore = false;
                      }
                    }}
                    className="w-full rounded-xl bg-[var(--primary)] text-[var(--primary-fg)] py-2 text-xs font-semibold hover:opacity-90 flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <ArchiveRestore className="h-3.5 w-3.5" /> Restore to Board
                  </button>

                  {confirmPermanentDelete ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          if (formLockRef.current.permanentDelete) return;
                          formLockRef.current.permanentDelete = true;
                          skipFlushRef.current = true;
                          try {
                            await runQueuedMutation(() =>
                              deleteCardPermanentlyAction(groupId, card.id)
                            );
                            showToast("Ticket permanently deleted");
                            onCardDeleted?.(card.id);
                            onClose();
                          } catch (err) {
                            skipFlushRef.current = false;
                            showToast(
                              err instanceof Error ? err.message : "Failed to delete ticket",
                              "error"
                            );
                          } finally {
                            formLockRef.current.permanentDelete = false;
                          }
                        }}
                        className="flex-1 rounded-xl bg-[var(--danger)] text-white py-2 text-xs font-semibold disabled:opacity-50"
                      >
                        Confirm Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmPermanentDelete(false)}
                        className="px-3 py-2 rounded-xl border border-[var(--border)] text-xs"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmPermanentDelete(true)}
                      className="w-full rounded-xl border border-[var(--danger)]/40 py-2 text-xs font-medium text-[var(--danger)] hover:bg-[var(--danger)]/10 flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete Permanently
                    </button>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (formLockRef.current.archive) return;
                    formLockRef.current.archive = true;
                    const nowIso = new Date().toISOString();
                    patchCard((curr) => ({
                      ...curr,
                      is_archived: true,
                      archived_at: nowIso,
                    }));
                    void runQueuedMutation(() =>
                      updateCardAction(
                        groupId,
                        boardId,
                        card.id,
                        { isArchived: true },
                        { notify: false }
                      )
                    )
                      .catch((err) => {
                        showToast(
                          err instanceof Error ? err.message : "Failed to archive ticket",
                          "error"
                        );
                        onRefresh();
                      })
                      .finally(() => {
                        formLockRef.current.archive = false;
                      });
                    showToast("Ticket archived");
                    finalizeAndClose();
                  }}
                  className="w-full rounded-xl border border-[var(--danger)]/40 py-2 text-xs font-medium text-[var(--danger)] hover:bg-[var(--danger)]/10 flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Archive className="h-3.5 w-3.5" /> Archive Ticket
                </button>
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
