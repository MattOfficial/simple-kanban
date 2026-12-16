"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Archive,
  Bot,
  Calendar,
  CheckCircle2,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Kanban,
  LayoutTemplate,
  List as ListIcon,
  Loader2,
  Plus,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  archiveFinishedCardsAction,
  createCardAction,
  createCategoryAction,
  createColumnAction,
  createSwimlaneAction,
  deleteColumnAction,
  deleteSwimlaneAction,
  getCardDetailsAction,
  moveCardAction,
  reorderColumnsAction,
  updateCardAction,
  updateColumnAction,
} from "@/app/actions/board-actions";
import { AppShell } from "@/components/navigation/app-shell";
import { DesktopKanban, type GroupByMode } from "@/components/board/desktop-kanban";
import { MobileKanban } from "@/components/board/mobile-kanban";
import { TemplatesModal } from "@/components/board/templates-modal";
import { CalendarView } from "@/components/calendar/calendar-view";
import { CardDetailModal } from "@/components/card/card-detail-modal";
import { useToast } from "@/components/ui/toast";
import { getAutoArchiveInfo, isCardFinished } from "@/lib/finished-tickets";
import { buildEmptyWorkflowCardFields } from "@/lib/publishing";
import {
  detectImageOrientation,
  parseHostedImageInput,
  resolveCardCover,
} from "@/lib/hosted-image";
import { getContrastTextColor } from "@/lib/member-colors";
import { formatScheduledBadge } from "@/lib/utils";
import type {
  BoardWorkspaceData,
  CardFull,
  CardTemplate,
  Category,
  Column,
  NotificationItem,
  Profile,
  Swimlane,
} from "@/types/database";

type ViewMode = "board" | "calendar" | "list";
type SortMode = "manual" | "assignee_az" | "me_first" | "scheduled" | "updated";

const BOARD_PREVIEWS_STORAGE_KEY = "sk-board-show-previews";
const BOARD_PREVIEWS_EVENT = "sk-board-previews-change";

function subscribeBoardPreviews(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(BOARD_PREVIEWS_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(BOARD_PREVIEWS_EVENT, callback);
  };
}

function getBoardPreviewsSnapshot(): boolean {
  try {
    return window.localStorage.getItem(BOARD_PREVIEWS_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

function getBoardPreviewsServerSnapshot(): boolean {
  return true;
}

interface BoardWorkspaceProps {
  profile: Profile;
  initialData: BoardWorkspaceData;
  notifications: NotificationItem[];
}

export function BoardWorkspace({
  profile,
  initialData,
  notifications,
}: BoardWorkspaceProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { showToast } = useToast();

  const [data, setData] = useState<BoardWorkspaceData>(initialData);
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    const v = searchParams.get("view");
    return v === "calendar" || v === "list" ? v : "board";
  });
  const [groupBy, setGroupBy] = useState<GroupByMode>(() =>
    initialData.swimlanes.length > 0 ? "swimlanes" : "columns"
  );
  const [sortBy, setSortBy] = useState<SortMode>("manual");
  const [assigneeFilter, setAssigneeFilter] = useState<string>("all");
  const [labelFilter, setLabelFilter] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [openCardId, setOpenCardId] = useState<string | null>(() => searchParams.get("card"));
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [hideFinished, setHideFinished] = useState(false);
  const showCardPreviews = useSyncExternalStore(
    subscribeBoardPreviews,
    getBoardPreviewsSnapshot,
    getBoardPreviewsServerSnapshot
  );
  const [autoArchiveNoticeCount, setAutoArchiveNoticeCount] = useState(
    initialData.autoArchivedCount ?? 0
  );

  // Empty board onboarding & New Card modal states
  const [newColName, setNewColName] = useState("");
  const [newLaneName, setNewLaneName] = useState("");
  const [onboardingBusy, setOnboardingBusy] = useState(false);
  const [createCardOpen, setCreateCardOpen] = useState(false);
  const [creatingCard, setCreatingCard] = useState(false);
  const [newCardTitle, setNewCardTitle] = useState("");
  const [newCardDescription, setNewCardDescription] = useState("");
  const [newCardCoverInput, setNewCardCoverInput] = useState("");
  const [newCardShowPreview, setNewCardShowPreview] = useState(true);
  const [detectedNewCoverDims, setDetectedNewCoverDims] = useState<{
    url: string;
    width: number;
    height: number;
  } | null>(null);
  const [newCardColId, setNewCardColId] = useState(initialData.columns[0]?.id ?? "");
  const [newCardLaneId, setNewCardLaneId] = useState<string>("");
  const [newCardTemplateId, setNewCardTemplateId] = useState<string>("");
  const [newCardCategoryIds, setNewCardCategoryIds] = useState<string[]>([]);
  const [newCardAssignees, setNewCardAssignees] = useState<string[]>([]);
  const [newCardDate, setNewCardDate] = useState("");
  const [quickCatName, setQuickCatName] = useState("");
  const [quickCatColor, setQuickCatColor] = useState("#10b981");
  const [creatingQuickCat, setCreatingQuickCat] = useState(false);

  const [pendingOps, setPendingOps] = useState(0);
  const [pendingCardOps, setPendingCardOps] = useState<Record<string, number>>({});
  const lastLocalMutationRef = useRef<number>(0);
  const createCardLockRef = useRef(false);
  const onboardingLockRef = useRef(false);
  const openCardIdRef = useRef<string | null>(openCardId);
  const totalPendingOpsRef = useRef(0);
  const deferredRefreshRef = useRef(false);
  const columnReorderSeqRef = useRef(0);
  const columnReorderChainRef = useRef<Promise<void>>(Promise.resolve());

  const totalCardPendingOps = useMemo(
    () => Object.values(pendingCardOps).reduce((sum, n) => sum + n, 0),
    [pendingCardOps]
  );
  const totalPendingOps = pendingOps + totalCardPendingOps;

  useEffect(() => {
    openCardIdRef.current = openCardId;
  }, [openCardId]);

  useEffect(() => {
    totalPendingOpsRef.current = totalPendingOps;
  }, [totalPendingOps]);

  const markLocalMutation = useCallback(() => {
    lastLocalMutationRef.current = Date.now();
  }, []);

  async function withSync<T>(fn: () => Promise<T>): Promise<T> {
    setPendingOps((n) => n + 1);
    try {
      return await fn();
    } finally {
      setPendingOps((n) => Math.max(0, n - 1));
    }
  }

  const [prevInitialData, setPrevInitialData] = useState(initialData);
  if (initialData !== prevInitialData) {
    setPrevInitialData(initialData);
    setData((prev) => {
      const preservedById = new Map<string, CardFull>();
      for (const c of prev.cards) {
        if (
          c.id.startsWith("temp-") ||
          c.id === openCardId ||
          (pendingCardOps[c.id] ?? 0) > 0
        ) {
          preservedById.set(c.id, c);
        }
      }
      const mergedCards = initialData.cards.map(
        (serverCard) => preservedById.get(serverCard.id) ?? serverCard
      );
      for (const tempCard of prev.cards) {
        if (tempCard.id.startsWith("temp-") && !mergedCards.some((c) => c.id === tempCard.id)) {
          mergedCards.push(tempCard);
        }
      }
      const mergedCategories = [...initialData.categories];
      for (const cat of prev.categories) {
        if (!mergedCategories.some((c) => c.id === cat.id)) {
          mergedCategories.push(cat);
        }
      }
      mergedCategories.sort((a, b) => a.name.localeCompare(b.name));
      return {
        ...initialData,
        cards: mergedCards,
        categories: mergedCategories,
      };
    });
    if ((initialData.autoArchivedCount ?? 0) > 0) {
      setAutoArchiveNoticeCount(initialData.autoArchivedCount ?? 0);
    }
    if (!newCardColId && initialData.columns[0]) {
      setNewCardColId(initialData.columns[0].id);
    }
  }

  const refreshBoard = useCallback(() => {
    router.refresh();
  }, [router]);

  // Flush any deferred Realtime refresh once the ticket modal is closed and all mutations settle
  useEffect(() => {
    if (openCardId === null && totalPendingOps === 0 && deferredRefreshRef.current) {
      deferredRefreshRef.current = false;
      const t = setTimeout(() => {
        router.refresh();
      }, 300);
      return () => clearTimeout(t);
    }
  }, [openCardId, totalPendingOps, router]);

  // Supabase Realtime sync (debounced & skips echoing our own recent local mutations)
  useEffect(() => {
    const supabase = createClient();
    let timer: ReturnType<typeof setTimeout> | null = null;

    const scheduleRefresh = () => {
      if (Date.now() - lastLocalMutationRef.current < 3500) {
        return;
      }
      if (openCardIdRef.current !== null || totalPendingOpsRef.current > 0) {
        deferredRefreshRef.current = true;
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (openCardIdRef.current !== null || totalPendingOpsRef.current > 0) {
          deferredRefreshRef.current = true;
          return;
        }
        router.refresh();
      }, 600);
    };

    const channel = supabase
      .channel(`board-sync-${data.board.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "cards", filter: `board_id=eq.${data.board.id}` },
        scheduleRefresh
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "columns", filter: `board_id=eq.${data.board.id}` },
        scheduleRefresh
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "swimlanes", filter: `board_id=eq.${data.board.id}` },
        scheduleRefresh
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "card_copy_fields" },
        scheduleRefresh
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "card_categories" },
        scheduleRefresh
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "categories", filter: `group_id=eq.${data.group.id}` },
        scheduleRefresh
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "card_templates", filter: `board_id=eq.${data.board.id}` },
        scheduleRefresh
      )
      .subscribe();

    return () => {
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [data.board.id, data.group.id, router]);

  const filteredAndSortedCards = useMemo(() => {
    let list = [...data.cards];

    if (assigneeFilter === "me") {
      list = list.filter((c) => c.assignees.some((a) => a.id === profile.id));
    } else if (assigneeFilter === "unassigned") {
      list = list.filter((c) => c.assignees.length === 0 && !c.assigned_agent_id);
    } else if (assigneeFilter.startsWith("agent:")) {
      const agId = assigneeFilter.slice("agent:".length);
      list = list.filter((c) => c.assigned_agent_id === agId);
    } else if (assigneeFilter !== "all") {
      list = list.filter((c) => c.assignees.some((a) => a.id === assigneeFilter));
    }

    if (labelFilter !== "all") {
      list = list.filter((c) => c.labels.some((l) => l.id === labelFilter));
    }

    if (categoryFilter !== "all") {
      list = list.filter((c) => c.categories.some((cat) => cat.id === categoryFilter));
    }

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter(
        (c) =>
          c.title.toLowerCase().includes(q) ||
          c.description.toLowerCase().includes(q) ||
          c.categories.some((cat) => cat.name.toLowerCase().includes(q)) ||
          c.copy_fields.some(
            (cf) => cf.content.toLowerCase().includes(q) || cf.label.toLowerCase().includes(q)
          )
      );
    }

    if (sortBy === "assignee_az") {
      list.sort((a, b) => {
        const nameA =
          a.assignees[0]?.display_name || a.assigned_agent?.name || "zzzz_unassigned";
        const nameB =
          b.assignees[0]?.display_name || b.assigned_agent?.name || "zzzz_unassigned";
        return nameA.localeCompare(nameB);
      });
    } else if (sortBy === "me_first") {
      list.sort((a, b) => {
        const aMe = a.assignees.some((u) => u.id === profile.id) ? 0 : 1;
        const bMe = b.assignees.some((u) => u.id === profile.id) ? 0 : 1;
        if (aMe !== bMe) return aMe - bMe;
        const nameA = a.assignees[0]?.display_name || "zzzz";
        const nameB = b.assignees[0]?.display_name || "zzzz";
        return nameA.localeCompare(nameB);
      });
    } else if (sortBy === "scheduled") {
      list.sort((a, b) => {
        if (!a.scheduled_at && !b.scheduled_at) return 0;
        if (!a.scheduled_at) return 1;
        if (!b.scheduled_at) return -1;
        return a.scheduled_at.localeCompare(b.scheduled_at);
      });
    } else if (sortBy === "updated") {
      list.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    }

    return list;
  }, [data.cards, assigneeFilter, labelFilter, categoryFilter, searchQuery, sortBy, profile.id]);

  const handleCategoryCreated = useCallback((cat: Category) => {
    setData((prev) => ({
      ...prev,
      categories: prev.categories.some((c) => c.id === cat.id)
        ? prev.categories
        : [...prev.categories, cat].sort((a, b) => a.name.localeCompare(b.name)),
    }));
  }, []);

  const handleTemplateCreated = useCallback((tpl: CardTemplate) => {
    setData((prev) => ({
      ...prev,
      templates: [...prev.templates, tpl].sort((a, b) => a.name.localeCompare(b.name)),
    }));
  }, []);

  const handleTemplateUpdated = useCallback((tpl: CardTemplate) => {
    setData((prev) => ({
      ...prev,
      templates: prev.templates
        .map((t) => (t.id === tpl.id ? tpl : t))
        .sort((a, b) => a.name.localeCompare(b.name)),
    }));
  }, []);

  const handleTemplateDeleted = useCallback((templateId: string) => {
    setData((prev) => ({
      ...prev,
      templates: prev.templates.filter((t) => t.id !== templateId),
    }));
  }, []);

  function applyTemplateSelection(templateId: string) {
    setNewCardTemplateId(templateId);
    if (!templateId) return;
    const tpl = data.templates.find((t) => t.id === templateId);
    if (!tpl) return;
    if (tpl.default_category_ids?.length) {
      setNewCardCategoryIds((prev) => [
        ...new Set([...prev, ...tpl.default_category_ids]),
      ]);
    }
    if (!newCardDescription.trim() && tpl.default_description) {
      setNewCardDescription(tpl.default_description);
    }
  }

  function openNewCardModal(templateId = "") {
    setNewCardColId(data.columns[0]?.id ?? "");
    setNewCardLaneId("");
    setNewCardDescription("");
    setNewCardCoverInput("");
    setNewCardShowPreview(true);
    setDetectedNewCoverDims(null);
    setNewCardCategoryIds([]);
    setNewCardAssignees([]);
    setNewCardDate("");
    setNewCardTemplateId("");
    if (templateId) {
      const tpl = data.templates.find((t) => t.id === templateId);
      if (tpl) {
        setNewCardTemplateId(tpl.id);
        setNewCardDescription(tpl.default_description ?? "");
        setNewCardCategoryIds([...(tpl.default_category_ids ?? [])]);
      }
    }
    setCreateCardOpen(true);
  }

  async function handleQuickAddCategory(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = quickCatName.trim();
    if (!trimmed || creatingQuickCat) return;
    setCreatingQuickCat(true);
    try {
      const cat = await withSync(() =>
        createCategoryAction(data.group.id, trimmed, quickCatColor)
      );
      handleCategoryCreated(cat);
      setNewCardCategoryIds((prev) => [...new Set([...prev, cat.id])]);
      setQuickCatName("");
      showToast(`Created category "${cat.name}"`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to create category", "error");
    } finally {
      setCreatingQuickCat(false);
    }
  }

  const activeCard = useMemo(
    () => (openCardId ? data.cards.find((c) => c.id === openCardId) ?? null : null),
    [data.cards, openCardId]
  );

  const columnMap = useMemo(
    () => new Map(data.columns.map((c) => [c.id, c])),
    [data.columns]
  );

  const finishedCardsCount = useMemo(
    () => data.cards.filter((c) => isCardFinished(c, columnMap.get(c.column_id))).length,
    [data.cards, columnMap]
  );

  const visibleCards = useMemo(() => {
    if (!hideFinished) return filteredAndSortedCards;
    return filteredAndSortedCards.filter((c) => !isCardFinished(c, columnMap.get(c.column_id)));
  }, [filteredAndSortedCards, hideFinished, columnMap]);

  async function handleMoveCard(
    cardId: string,
    target: { boardId?: string; columnId?: string; swimlaneId?: string | null; position?: number }
  ) {
    markLocalMutation();
    const snapshot = data.cards;
    const movingToOtherBoard = Boolean(target.boardId && target.boardId !== data.board.id);

    setData((prev) => ({
      ...prev,
      cards: movingToOtherBoard
        ? prev.cards.filter((c) => c.id !== cardId)
        : prev.cards.map((c) => {
            if (c.id !== cardId) return c;
            const oldCol = columnMap.get(c.column_id);
            const nextCol = target.columnId ? columnMap.get(target.columnId) : oldCol;
            let nextCompletedAt = c.completed_at;
            if (target.columnId && target.columnId !== c.column_id) {
              if (nextCol?.is_done_column) {
                nextCompletedAt = c.completed_at ?? new Date().toISOString();
              } else if (oldCol?.is_done_column) {
                nextCompletedAt = null;
              }
            }
            return {
              ...c,
              ...(target.columnId ? { column_id: target.columnId } : {}),
              ...(target.swimlaneId !== undefined ? { swimlane_id: target.swimlaneId } : {}),
              ...(target.position !== undefined ? { position: target.position } : {}),
              completed_at: nextCompletedAt,
            };
          }),
    }));

    try {
      const updated = await withSync(() =>
        moveCardAction(data.group.id, data.board.id, cardId, target)
      );
      markLocalMutation();
      if (movingToOtherBoard) {
        const destName = data.boards.find((b) => b.id === target.boardId)?.name ?? "board";
        showToast(`Moved ticket to ${destName}`);
      } else {
        setData((prev) => ({
          ...prev,
          cards: prev.cards.map((c) => (c.id === cardId ? updated : c)),
        }));
      }
    } catch (err) {
      setData((prev) => ({ ...prev, cards: snapshot }));
      showToast(err instanceof Error ? err.message : "Failed to move ticket", "error");
    }
  }

  async function handleQuickAddCard(
    columnId: string,
    swimlaneId: string | null,
    title: string
  ) {
    if (columnId.startsWith("temp-col-")) {
      showToast("Wait a moment while the column finishes saving.", "info");
      return;
    }
    markLocalMutation();
    const tempId = `temp-${crypto.randomUUID()}`;
    const maxPos = data.cards
      .filter((c) => c.column_id === columnId)
      .reduce((m, c) => Math.max(m, c.position), 0);

    const optimisticCard: CardFull = {
      ...buildEmptyWorkflowCardFields(),
      id: tempId,
      board_id: data.board.id,
      column_id: columnId,
      swimlane_id: swimlaneId,
      position: maxPos + 1000,
      title,
      description: "",
      priority: "medium",
      scheduled_at: null,
      has_specific_time: false,
      cover_attachment_id: null,
      cover_image_url: null,
      cover_image_width: null,
      cover_image_height: null,
      show_cover_preview: true,
      is_archived: false,
      completed_at: columnMap.get(columnId)?.is_done_column ? new Date().toISOString() : null,
      archived_at: null,
      created_by_user_id: profile.id,
      created_by_agent_id: null,
      assigned_agent_id: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      assignees: [],
      assigned_agent: null,
      created_by_agent: null,
      labels: [],
      categories: [],
      copy_fields: [],
      checklists: [],
      links: [],
      attachments: [],
      comments: [],
      cover_url: null,
    };

    setData((prev) => ({ ...prev, cards: [...prev.cards, optimisticCard] }));

    try {
      const created = await withSync(() =>
        createCardAction(data.group.id, {
          boardId: data.board.id,
          columnId,
          swimlaneId,
          title,
        })
      );
      markLocalMutation();
      setData((prev) => ({
        ...prev,
        cards: prev.cards.map((c) => (c.id === tempId ? created : c)),
      }));
      showToast("Ticket created");
    } catch (err) {
      setData((prev) => ({
        ...prev,
        cards: prev.cards.filter((c) => c.id !== tempId),
      }));
      showToast(err instanceof Error ? err.message : "Failed to create ticket", "error");
    }
  }

  const parsedNewCardCover = useMemo(
    () => parseHostedImageInput(newCardCoverInput),
    [newCardCoverInput]
  );

  function handleToggleBoardPreviews() {
    const next = !showCardPreviews;
    try {
      window.localStorage.setItem(BOARD_PREVIEWS_STORAGE_KEY, next ? "true" : "false");
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new Event(BOARD_PREVIEWS_EVENT));
  }

  async function handleCreateCardModal(e: React.FormEvent) {
    e.preventDefault();
    const targetCol = newCardColId || data.columns[0]?.id;
    const trimmed = newCardTitle.trim();
    if (!targetCol || !trimmed || createCardLockRef.current) return;
    if (targetCol.startsWith("temp-col-")) {
      showToast("Wait a moment while the column finishes saving.", "info");
      return;
    }

    const rawCoverTrimmed = newCardCoverInput.trim();
    if (rawCoverTrimmed && !parsedNewCardCover) {
      showToast(
        "Invalid hosted image URL — paste an http(s) URL or Markdown image link.",
        "error"
      );
      return;
    }

    createCardLockRef.current = true;
    setCreatingCard(true);
    markLocalMutation();

    const capturedCoverUrl = parsedNewCardCover?.url ?? null;
    const capturedCoverWidth =
      parsedNewCardCover?.width ??
      (capturedCoverUrl && detectedNewCoverDims?.url === capturedCoverUrl
        ? detectedNewCoverDims.width
        : null);
    const capturedCoverHeight =
      parsedNewCardCover?.height ??
      (capturedCoverUrl && detectedNewCoverDims?.url === capturedCoverUrl
        ? detectedNewCoverDims.height
        : null);
    const capturedShowPreview = newCardShowPreview;
    setCreatingCard(true);
    markLocalMutation();

    const tempId = `temp-${crypto.randomUUID()}`;
    const maxPos = data.cards
      .filter((c) => c.column_id === targetCol)
      .reduce((m, c) => Math.max(m, c.position), 0);
    const chosenAssignees = data.members
      .filter((m) => newCardAssignees.includes(m.user_id) && m.profile)
      .map((m) => m.profile!);
    const capturedLane = newCardLaneId || null;
    const capturedTemplate = newCardTemplateId || null;
    const tplObj = capturedTemplate
      ? data.templates.find((t) => t.id === capturedTemplate) ?? null
      : null;
    const capturedDescription = newCardDescription;
    const capturedCategoryIds = [...newCardCategoryIds];
    const effectiveCategoryIds = [
      ...new Set([...capturedCategoryIds, ...(tplObj?.default_category_ids ?? [])]),
    ];
    const chosenCategories = data.categories.filter((c) => effectiveCategoryIds.includes(c.id));
    const chosenLabels = tplObj
      ? data.labels.filter((l) => tplObj.default_label_ids?.includes(l.id))
      : [];
    const capturedAssignees = [...newCardAssignees];
    const scheduledIso = newCardDate ? new Date(`${newCardDate}T12:00:00`).toISOString() : null;

    const optimisticCard: CardFull = {
      ...buildEmptyWorkflowCardFields(),
      id: tempId,
      board_id: data.board.id,
      column_id: targetCol,
      swimlane_id: capturedLane,
      position: maxPos + 1000,
      title: trimmed,
      description: capturedDescription || tplObj?.default_description || "",
      priority: "medium",
      scheduled_at: scheduledIso,
      has_specific_time: false,
      cover_attachment_id: null,
      cover_image_url: capturedCoverUrl,
      cover_image_width: capturedCoverWidth,
      cover_image_height: capturedCoverHeight,
      show_cover_preview: capturedShowPreview,
      is_archived: false,
      completed_at: columnMap.get(targetCol)?.is_done_column ? new Date().toISOString() : null,
      archived_at: null,
      created_by_user_id: profile.id,
      created_by_agent_id: null,
      assigned_agent_id: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      assignees: chosenAssignees,
      assigned_agent: null,
      created_by_agent: null,
      labels: chosenLabels,
      categories: chosenCategories,
      copy_fields: [],
      checklists: [],
      links: [],
      attachments: [],
      comments: [],
      cover_url: capturedCoverUrl,
    };

    setData((prev) => ({ ...prev, cards: [...prev.cards, optimisticCard] }));
    setCreateCardOpen(false);
    setNewCardTitle("");
    setNewCardDescription("");
    setNewCardCoverInput("");
    setNewCardShowPreview(true);
    setDetectedNewCoverDims(null);
    setNewCardTemplateId("");
    setNewCardCategoryIds([]);
    setNewCardAssignees([]);
    setNewCardDate("");

    try {
      const created = await withSync(() =>
        createCardAction(data.group.id, {
          boardId: data.board.id,
          columnId: targetCol,
          swimlaneId: capturedLane,
          title: trimmed,
          description: capturedDescription,
          templateId: capturedTemplate,
          categoryIds: capturedCategoryIds,
          assigneeIds: capturedAssignees,
          scheduledAt: scheduledIso,
          coverImageUrl: capturedCoverUrl,
          coverImageWidth: capturedCoverWidth,
          coverImageHeight: capturedCoverHeight,
          showCoverPreview: capturedShowPreview,
        })
      );
      markLocalMutation();
      setData((prev) => ({
        ...prev,
        cards: prev.cards.map((c) => (c.id === tempId ? created : c)),
      }));
      showToast("Ticket created");
    } catch (err) {
      setData((prev) => ({
        ...prev,
        cards: prev.cards.filter((c) => c.id !== tempId),
      }));
      showToast(err instanceof Error ? err.message : "Failed to create ticket", "error");
    } finally {
      createCardLockRef.current = false;
      setCreatingCard(false);
    }
  }

  async function handleAddColumn(
    name: string,
    color = "slate",
    isDone = false
  ): Promise<Column | void> {
    const trimmed = name.trim();
    if (!trimmed) return;
    const duplicate = data.columns.some(
      (c) => c.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicate) {
      showToast(`A column named "${trimmed}" already exists on this board.`, "error");
      return;
    }

    markLocalMutation();
    const tempId = `temp-col-${crypto.randomUUID()}`;
    const maxPos = data.columns.reduce((m, c) => Math.max(m, c.position), 0);
    const optimisticCol: Column = {
      id: tempId,
      board_id: data.board.id,
      name: trimmed,
      color,
      position: maxPos + 1000,
      wip_limit: null,
      is_done_column: isDone,
      created_at: new Date().toISOString(),
    };
    setData((prev) => ({ ...prev, columns: [...prev.columns, optimisticCol] }));
    try {
      const created = await withSync(() =>
        createColumnAction(data.group.id, data.board.id, trimmed, color, null, isDone)
      );
      markLocalMutation();
      setData((prev) => ({
        ...prev,
        columns: prev.columns.map((c) => (c.id === tempId ? created : c)),
      }));
      return created;
    } catch (err) {
      setData((prev) => ({
        ...prev,
        columns: prev.columns.filter((c) => c.id !== tempId),
      }));
      showToast(err instanceof Error ? err.message : "Failed to create column", "error");
    }
  }

  async function handleUpdateColumn(
    colId: string,
    patch: { name?: string; color?: string; isDoneColumn?: boolean }
  ) {
    if (patch.name !== undefined) {
      const trimmed = patch.name.trim();
      if (!trimmed) return;
      const duplicate = data.columns.some(
        (c) => c.id !== colId && c.name.trim().toLowerCase() === trimmed.toLowerCase()
      );
      if (duplicate) {
        showToast(`A column named "${trimmed}" already exists on this board.`, "error");
        return;
      }
      patch = { ...patch, name: trimmed };
    }

    markLocalMutation();
    const snapshotCols = data.columns;
    const snapshotCards = data.cards;
    const nowIso = new Date().toISOString();
    setData((prev) => ({
      ...prev,
      columns: prev.columns.map((c) =>
        c.id === colId
          ? {
              ...c,
              ...(patch.name !== undefined ? { name: patch.name } : {}),
              ...(patch.color !== undefined ? { color: patch.color } : {}),
              ...(patch.isDoneColumn !== undefined ? { is_done_column: patch.isDoneColumn } : {}),
            }
          : c
      ),
      cards:
        patch.isDoneColumn === undefined
          ? prev.cards
          : prev.cards.map((card) => {
              if (card.column_id !== colId) return card;
              if (patch.isDoneColumn) {
                return { ...card, completed_at: card.completed_at ?? nowIso };
              }
              return { ...card, completed_at: null };
            }),
    }));
    try {
      await withSync(() => updateColumnAction(data.group.id, data.board.id, colId, patch));
      markLocalMutation();
    } catch (err) {
      setData((prev) => ({ ...prev, columns: snapshotCols, cards: snapshotCards }));
      showToast(err instanceof Error ? err.message : "Failed to update column", "error");
    }
  }

  async function handleToggleCardFinished(card: CardFull, nextFinished: boolean) {
    markLocalMutation();
    const snapshot = data.cards;
    const nextCompletedAt = nextFinished ? card.completed_at ?? new Date().toISOString() : null;
    setData((prev) => ({
      ...prev,
      cards: prev.cards.map((c) =>
        c.id === card.id ? { ...c, completed_at: nextCompletedAt } : c
      ),
    }));
    try {
      const updated = await withSync(() =>
        updateCardAction(data.group.id, data.board.id, card.id, { isCompleted: nextFinished })
      );
      markLocalMutation();
      setData((prev) => ({
        ...prev,
        cards: prev.cards.map((c) => (c.id === card.id ? updated : c)),
      }));
      showToast(
        nextFinished
          ? "Ticket finished (collapsed & auto-archives in 7 days)"
          : "Ticket reopened"
      );
    } catch (err) {
      setData((prev) => ({ ...prev, cards: snapshot }));
      showToast(err instanceof Error ? err.message : "Failed to update ticket", "error");
    }
  }

  async function handleArchiveFinishedColumn(columnId: string) {
    markLocalMutation();
    const snapshot = data.cards;
    const col = columnMap.get(columnId);
    setData((prev) => ({
      ...prev,
      cards: prev.cards.filter(
        (c) => !(c.column_id === columnId && isCardFinished(c, col))
      ),
    }));
    try {
      const res = await withSync(() =>
        archiveFinishedCardsAction(data.group.id, data.board.id, columnId)
      );
      markLocalMutation();
      showToast(
        res.archivedCount > 0
          ? `Archived ${res.archivedCount} finished ticket${res.archivedCount === 1 ? "" : "s"}`
          : "No finished tickets to archive"
      );
    } catch (err) {
      setData((prev) => ({ ...prev, cards: snapshot }));
      showToast(err instanceof Error ? err.message : "Failed to archive tickets", "error");
    }
  }

  async function handleDeleteColumn(colId: string) {
    if (colId.startsWith("temp-col-")) return;
    markLocalMutation();
    const prevCols = data.columns;
    const prevCards = data.cards;
    setData((prev) => ({
      ...prev,
      columns: prev.columns.filter((c) => c.id !== colId),
      cards: prev.cards.filter((c) => c.column_id !== colId),
    }));
    try {
      await withSync(() => deleteColumnAction(data.group.id, data.board.id, colId));
      markLocalMutation();
    } catch (err) {
      setData((prev) => ({ ...prev, columns: prevCols, cards: prevCards }));
      showToast(err instanceof Error ? err.message : "Failed to delete column", "error");
    }
  }

  async function handleReorderColumns(orderedColumnIds: string[]) {
    if (orderedColumnIds.length === 0) return;
    if (data.columns.some((c) => c.id.startsWith("temp-col-"))) {
      showToast("Wait a moment while the column finishes saving.", "info");
      return;
    }

    const currentIds = data.columns.map((c) => c.id);
    const isSameOrder =
      orderedColumnIds.length === currentIds.length &&
      orderedColumnIds.every((id, idx) => id === currentIds[idx]);
    if (isSameOrder) return;

    const seq = ++columnReorderSeqRef.current;
    markLocalMutation();
    const snapshotCols = data.columns;
    const colById = new Map(data.columns.map((c) => [c.id, c]));
    const reorderedCols: Column[] = [];
    for (const id of orderedColumnIds) {
      const found = colById.get(id);
      if (found) reorderedCols.push(found);
    }
    for (const col of data.columns) {
      if (!orderedColumnIds.includes(col.id)) reorderedCols.push(col);
    }
    const optimisticCols = reorderedCols.map((col, idx) => ({
      ...col,
      position: (idx + 1) * 1000,
    }));

    setData((prev) => ({ ...prev, columns: optimisticCols }));

    const run = columnReorderChainRef.current.then(async () => {
      const updatedCols = await withSync(() =>
        reorderColumnsAction(data.group.id, data.board.id, orderedColumnIds)
      );
      markLocalMutation();
      if (columnReorderSeqRef.current === seq) {
        setData((prev) => ({ ...prev, columns: updatedCols }));
      }
    });
    columnReorderChainRef.current = run.catch(() => {});

    try {
      await run;
    } catch (err) {
      if (columnReorderSeqRef.current === seq) {
        setData((prev) => ({ ...prev, columns: snapshotCols }));
      }
      showToast(err instanceof Error ? err.message : "Failed to reorder columns", "error");
    }
  }

  async function handleAddSwimlane(name: string, color = "indigo"): Promise<Swimlane | void> {
    const trimmed = name.trim();
    if (!trimmed) return;
    const duplicate = data.swimlanes.some(
      (s) => s.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicate) {
      showToast(`A swimlane named "${trimmed}" already exists on this board.`, "error");
      return;
    }

    markLocalMutation();
    const tempId = `temp-lane-${crypto.randomUUID()}`;
    const maxPos = data.swimlanes.reduce((m, s) => Math.max(m, s.position), 0);
    const optimisticLane: Swimlane = {
      id: tempId,
      board_id: data.board.id,
      name: trimmed,
      color,
      position: maxPos + 1000,
      is_collapsed: false,
      created_at: new Date().toISOString(),
    };
    setData((prev) => ({ ...prev, swimlanes: [...prev.swimlanes, optimisticLane] }));
    try {
      const created = await withSync(() =>
        createSwimlaneAction(data.group.id, data.board.id, trimmed, color)
      );
      markLocalMutation();
      setData((prev) => ({
        ...prev,
        swimlanes: prev.swimlanes.map((s) => (s.id === tempId ? created : s)),
      }));
      return created;
    } catch (err) {
      setData((prev) => ({
        ...prev,
        swimlanes: prev.swimlanes.filter((s) => s.id !== tempId),
      }));
      showToast(err instanceof Error ? err.message : "Failed to create swimlane", "error");
    }
  }

  async function handleDeleteSwimlane(laneId: string) {
    if (laneId.startsWith("temp-lane-")) return;
    markLocalMutation();
    const prevLanes = data.swimlanes;
    const prevCards = data.cards;
    setData((prev) => ({
      ...prev,
      swimlanes: prev.swimlanes.filter((s) => s.id !== laneId),
      cards: prev.cards.map((c) =>
        c.swimlane_id === laneId ? { ...c, swimlane_id: null } : c
      ),
    }));
    try {
      await withSync(() => deleteSwimlaneAction(data.group.id, data.board.id, laneId));
      markLocalMutation();
    } catch (err) {
      setData((prev) => ({ ...prev, swimlanes: prevLanes, cards: prevCards }));
      showToast(err instanceof Error ? err.message : "Failed to delete swimlane", "error");
    }
  }

  function handleCardUpdated(updated: CardFull) {
    markLocalMutation();
    setData((prev) => ({
      ...prev,
      cards:
        updated.is_archived || updated.board_id !== prev.board.id
          ? prev.cards.filter((c) => c.id !== updated.id)
          : prev.cards.map((c) => (c.id === updated.id ? updated : c)),
    }));
  }

  const handlePatchCard = useCallback(
    (cardId: string, updater: (current: CardFull) => CardFull) => {
      markLocalMutation();
      setData((prev) => ({
        ...prev,
        cards: prev.cards.flatMap((c) => {
          if (c.id !== cardId) return [c];
          const next = updater(c);
          if (next.is_archived || next.board_id !== prev.board.id) {
            return [];
          }
          return [next];
        }),
      }));
    },
    [markLocalMutation]
  );

  const handleCardPendingChange = useCallback(
    (cardId: string, count: number) => {
      markLocalMutation();
      setPendingCardOps((prev) => {
        if (count <= 0) {
          if (!(cardId in prev)) return prev;
          const next = { ...prev };
          delete next[cardId];
          return next;
        }
        if (prev[cardId] === count) return prev;
        return { ...prev, [cardId]: count };
      });
    },
    [markLocalMutation]
  );

  function handleOpenCard(id: string) {
    if (id.startsWith("temp-")) {
      showToast("Still saving this ticket — open in a second.", "info");
      return;
    }
    setOpenCardId(id);
    const target = data.cards.find((c) => c.id === id);
    if (target && target.attachments.some((a) => !a.signed_url)) {
      void getCardDetailsAction(data.group.id, id)
        .then((fullCard) => {
          const signedById = new Map(
            fullCard.attachments.map((a) => [a.id, a.signed_url ?? null])
          );
          setData((prev) => ({
            ...prev,
            cards: prev.cards.map((c) => {
              if (c.id !== id) return c;
              const nextAttachments = c.attachments.map((att) => ({
                ...att,
                signed_url: signedById.get(att.id) ?? att.signed_url ?? null,
              }));
              const resolvedCover = resolveCardCover({
                attachments: nextAttachments,
                coverAttachmentId: c.cover_attachment_id,
                coverImageUrl: c.cover_image_url,
                coverImageWidth: c.cover_image_width,
                coverImageHeight: c.cover_image_height,
              });
              return {
                ...c,
                attachments: nextAttachments,
                cover_url: c.cover_url ?? resolvedCover.url,
              };
            }),
          }));
        })
        .catch(() => {
          // Non-fatal if background attachment URL signing fails
        });
    }
  }

  return (
    <AppShell
      profile={profile}
      groups={data.groups}
      activeGroup={data.group}
      boards={data.boards}
      activeBoardId={data.board.id}
      notifications={notifications}
      onQuickCreateCard={
        data.columns.length > 0 ? () => setCreateCardOpen(true) : undefined
      }
    >
      <div className="p-3 sm:p-5 space-y-4">
        {/* View Switcher + Primary Action Row */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="nb-card-sm flex items-center gap-1 p-1">
            <button
              type="button"
              onClick={() => setViewMode("board")}
              className={`inline-flex items-center gap-1.5 rounded-[4px] border-2 px-3 py-1.5 text-xs font-extrabold transition ${
                viewMode === "board"
                  ? "border-[var(--border)] bg-[var(--primary)] text-[var(--primary-fg)] shadow-[var(--shadow-sm)]"
                  : "border-transparent text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-2)]"
              }`}
            >
              <Kanban className="h-3.5 w-3.5" /> Board
            </button>
            <button
              type="button"
              onClick={() => setViewMode("calendar")}
              className={`inline-flex items-center gap-1.5 rounded-[4px] border-2 px-3 py-1.5 text-xs font-extrabold transition ${
                viewMode === "calendar"
                  ? "border-[var(--border)] bg-[var(--primary)] text-[var(--primary-fg)] shadow-[var(--shadow-sm)]"
                  : "border-transparent text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-2)]"
              }`}
            >
              <Calendar className="h-3.5 w-3.5" /> Calendar
            </button>
            <button
              type="button"
              onClick={() => setViewMode("list")}
              className={`inline-flex items-center gap-1.5 rounded-[4px] border-2 px-3 py-1.5 text-xs font-extrabold transition ${
                viewMode === "list"
                  ? "border-[var(--border)] bg-[var(--primary)] text-[var(--primary-fg)] shadow-[var(--shadow-sm)]"
                  : "border-transparent text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-2)]"
              }`}
            >
              <ListIcon className="h-3.5 w-3.5" /> List
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {totalPendingOps > 0 && (
              <span className="nb-badge inline-flex items-center gap-1.5 bg-[var(--surface)] px-2.5 py-1 text-[11px] text-[var(--fg)]">
                <Loader2 className="h-3 w-3 animate-spin text-[var(--primary)]" />
                Syncing...
              </span>
            )}
            <button
              type="button"
              onClick={() => setTemplatesOpen(true)}
              className="nb-btn-sm inline-flex items-center gap-1.5 bg-[var(--surface)] px-3 py-2 text-xs text-[var(--fg)]"
            >
              <LayoutTemplate className="h-3.5 w-3.5 text-[var(--primary)]" />
              <span>Templates</span>
              <span className="rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 font-mono text-[10px]">
                {data.templates.length}
              </span>
            </button>
            <Link
              href={`/archive?group=${data.group.id}&board=${data.board.id}`}
              className="nb-btn-sm inline-flex items-center gap-1.5 bg-[var(--surface)] px-3 py-2 text-xs text-[var(--fg)]"
              title="View archived tickets"
            >
              <Archive className="h-3.5 w-3.5 text-[var(--muted)]" />
              <span className="hidden sm:inline">Archive</span>
            </Link>
            {data.columns.length > 0 && (
              <button
                type="button"
                onClick={() => openNewCardModal()}
                className="nb-btn inline-flex items-center gap-1.5 bg-[var(--primary)] text-[var(--primary-fg)] px-3.5 py-2 text-xs"
              >
                <Plus className="h-3.5 w-3.5 stroke-[2.5]" /> New Ticket
              </button>
            )}
          </div>
        </div>

        {autoArchiveNoticeCount > 0 && (
          <div className="nb-card-sm bg-[var(--primary-soft)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-bold">
              <Archive className="h-4 w-4 shrink-0" />
              <span>
                Auto-archived <strong className="font-mono">{autoArchiveNoticeCount}</strong> finished ticket
                {autoArchiveNoticeCount === 1 ? "" : "s"} completed more than 7 days ago.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Link
                href={`/archive?group=${data.group.id}&board=${data.board.id}`}
                className="nb-btn-sm bg-[var(--surface)] px-2.5 py-1 text-[11px]"
              >
                View Archive →
              </Link>
              <button
                type="button"
                onClick={() => setAutoArchiveNoticeCount(0)}
                className="p-1 rounded-[4px] border border-transparent hover:border-[var(--border)] text-[var(--fg)]"
                aria-label="Dismiss notice"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Compact Search, Assignee Filter & Sort Bar */}
        {data.columns.length > 0 && (
          <div className="nb-card p-3 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="h-3.5 w-3.5 text-[var(--muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search titles, captions, hashtags..."
                  className="nb-input w-full pl-8 pr-8 py-1.5 text-xs"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded-[3px] text-[var(--muted)] hover:text-[var(--fg)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <select
                aria-label="Sort tickets"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortMode)}
                className="nb-input px-2.5 py-1.5 text-xs font-bold"
              >
                <option value="manual">Sort: Manual</option>
                <option value="assignee_az">Sort: Assignee (A–Z)</option>
                <option value="me_first">Sort: Me First</option>
                <option value="scheduled">Sort: Scheduled Date</option>
                <option value="updated">Sort: Recently Updated</option>
              </select>

              {data.categories.length > 0 && (
                <select
                  aria-label="Filter by category"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="nb-input px-2.5 py-1.5 text-xs font-bold"
                >
                  <option value="all">All Categories</option>
                  {data.categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              )}

              {data.labels.length > 0 && (
                <select
                  aria-label="Filter by label"
                  value={labelFilter}
                  onChange={(e) => setLabelFilter(e.target.value)}
                  className="nb-input px-2.5 py-1.5 text-xs font-bold"
                >
                  <option value="all">All Labels</option>
                  {data.labels.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              )}

              {viewMode === "board" && (
                <div className="hidden md:flex rounded-[var(--radius-base)] border-2 border-[var(--border)] overflow-hidden text-xs divide-x-2 divide-[var(--border)] shadow-[var(--shadow-sm)]">
                  <button
                    type="button"
                    onClick={() => setGroupBy("columns")}
                    className={`px-2.5 py-1.5 font-bold transition ${
                      groupBy === "columns"
                        ? "bg-[var(--primary)] text-[var(--primary-fg)]"
                        : "bg-[var(--surface-2)] hover:bg-[var(--surface)]"
                    }`}
                  >
                    Columns
                  </button>
                  <button
                    type="button"
                    onClick={() => setGroupBy("swimlanes")}
                    className={`px-2.5 py-1.5 font-bold transition ${
                      groupBy === "swimlanes"
                        ? "bg-[var(--primary)] text-[var(--primary-fg)]"
                        : "bg-[var(--surface-2)] hover:bg-[var(--surface)]"
                    }`}
                  >
                    Swimlanes
                  </button>
                  <button
                    type="button"
                    onClick={() => setGroupBy("assignee")}
                    className={`px-2.5 py-1.5 font-bold transition ${
                      groupBy === "assignee"
                        ? "bg-[var(--primary)] text-[var(--primary-fg)]"
                        : "bg-[var(--surface-2)] hover:bg-[var(--surface)]"
                    }`}
                  >
                    By Assignee
                  </button>
                  <button
                    type="button"
                    onClick={() => setGroupBy("category")}
                    className={`px-2.5 py-1.5 font-bold transition ${
                      groupBy === "category"
                        ? "bg-[var(--primary)] text-[var(--primary-fg)]"
                        : "bg-[var(--surface-2)] hover:bg-[var(--surface)]"
                    }`}
                  >
                    By Category
                  </button>
                </div>
              )}

              {viewMode === "board" && (
                <button
                  type="button"
                  onClick={handleToggleBoardPreviews}
                  title={
                    showCardPreviews
                      ? "Hide image previews on board cards"
                      : "Show image previews on board cards"
                  }
                  className={`inline-flex items-center gap-1.5 rounded-[var(--radius-base)] border-2 border-[var(--border)] px-2.5 py-1.5 text-xs font-extrabold transition ${
                    showCardPreviews
                      ? "bg-[var(--primary)] text-[var(--primary-fg)] shadow-[var(--shadow-sm)]"
                      : "bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--fg)]"
                  }`}
                >
                  {showCardPreviews ? (
                    <ImageIcon className="h-3.5 w-3.5" />
                  ) : (
                    <EyeOff className="h-3.5 w-3.5" />
                  )}
                  <span>{showCardPreviews ? "Previews On" : "Previews Off"}</span>
                </button>
              )}
            </div>

            {/* Assignee Filter Chips */}
            <div className="flex items-center gap-1.5 overflow-x-auto hide-scrollbar pb-0.5">
              <button
                type="button"
                onClick={() => setAssigneeFilter("all")}
                className={`px-2.5 py-1 rounded-[var(--radius-base)] text-xs border-2 border-[var(--border)] whitespace-nowrap font-bold transition ${
                  assigneeFilter === "all"
                    ? "bg-[var(--primary)] text-[var(--primary-fg)] shadow-[var(--shadow-sm)]"
                    : "bg-[var(--surface-2)] text-[var(--fg)] hover:bg-[var(--surface)]"
                }`}
              >
                All ({data.cards.length})
              </button>
              <button
                type="button"
                onClick={() => setAssigneeFilter("me")}
                className={`px-2.5 py-1 rounded-[var(--radius-base)] text-xs border-2 border-[var(--border)] whitespace-nowrap font-bold transition ${
                  assigneeFilter === "me"
                    ? "bg-[var(--primary)] text-[var(--primary-fg)] shadow-[var(--shadow-sm)]"
                    : "bg-[var(--surface-2)] text-[var(--fg)] hover:bg-[var(--surface)]"
                }`}
              >
                My Queue
              </button>
              {data.members.map((m) => (
                <button
                  key={m.user_id}
                  type="button"
                  onClick={() => setAssigneeFilter(m.user_id)}
                  className={`px-2.5 py-1 rounded-[var(--radius-base)] text-xs border-2 border-[var(--border)] whitespace-nowrap font-bold transition ${
                    assigneeFilter === m.user_id
                      ? "bg-[var(--primary)] text-[var(--primary-fg)] shadow-[var(--shadow-sm)]"
                      : "bg-[var(--surface-2)] text-[var(--fg)] hover:bg-[var(--surface)]"
                  }`}
                >
                  {m.profile?.display_name || m.profile?.email}
                </button>
              ))}
              {data.agents.map((ag) => (
                <button
                  key={ag.id}
                  type="button"
                  onClick={() => setAssigneeFilter(`agent:${ag.id}`)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[var(--radius-base)] text-xs border-2 border-[var(--border)] whitespace-nowrap font-bold transition ${
                    assigneeFilter === `agent:${ag.id}`
                      ? "bg-[var(--primary)] text-[var(--primary-fg)] shadow-[var(--shadow-sm)]"
                      : "bg-[var(--surface-2)] text-[var(--fg)] hover:bg-[var(--surface)]"
                  }`}
                >
                  <Bot className="h-3 w-3" /> {ag.name}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setAssigneeFilter("unassigned")}
                className={`px-2.5 py-1 rounded-[var(--radius-base)] text-xs border-2 border-[var(--border)] whitespace-nowrap font-bold transition ${
                  assigneeFilter === "unassigned"
                    ? "bg-[var(--primary)] text-[var(--primary-fg)] shadow-[var(--shadow-sm)]"
                    : "bg-[var(--surface-2)] text-[var(--fg)] hover:bg-[var(--surface)]"
                }`}
              >
                Unassigned
              </button>

              {(searchQuery.trim() ||
                assigneeFilter !== "all" ||
                categoryFilter !== "all" ||
                labelFilter !== "all") && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setAssigneeFilter("all");
                    setCategoryFilter("all");
                    setLabelFilter("all");
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[var(--radius-base)] text-xs border-2 border-[var(--border)] bg-[var(--warning)] text-black font-extrabold whitespace-nowrap"
                >
                  <X className="h-3 w-3" /> Clear ({visibleCards.length}/{data.cards.length})
                </button>
              )}

              {finishedCardsCount > 0 && (
                <button
                  type="button"
                  onClick={() => setHideFinished((v) => !v)}
                  className={`ml-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[var(--radius-base)] text-xs border-2 border-[var(--border)] whitespace-nowrap font-bold transition ${
                    hideFinished
                      ? "bg-[var(--primary)] text-[var(--primary-fg)] shadow-[var(--shadow-sm)]"
                      : "bg-[var(--surface-2)] text-[var(--fg)] hover:bg-[var(--surface)]"
                  }`}
                >
                  {hideFinished ? (
                    <Eye className="h-3 w-3" />
                  ) : (
                    <EyeOff className="h-3 w-3" />
                  )}
                  {hideFinished
                    ? `Show Finished (${finishedCardsCount})`
                    : `Hide Finished (${finishedCardsCount})`}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Empty-Board Onboarding (Zero Default Columns) */}
        {data.columns.length === 0 ? (
          <div className="nb-panel p-6 sm:p-8 max-w-2xl mx-auto space-y-6">
            <div className="space-y-1.5 pb-4 border-b-2 border-[var(--border)]">
              <div className="nb-badge inline-block bg-[var(--primary)] text-[var(--primary-fg)] px-2 py-0.5 text-[10px] uppercase tracking-wider">
                Board Setup
              </div>
              <h2 className="font-display text-xl font-extrabold tracking-tight">
                Configure Your Board
              </h2>
              <p className="text-xs font-medium text-[var(--muted)] leading-relaxed">
                This board starts completely clean with zero default columns. Add your own columns and custom swimlanes below—or connect your AI agent (GPT 6.2) via MCP and ask it to build the board structure for you.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const trimmed = newColName.trim();
                  if (!trimmed || onboardingLockRef.current) return;
                  onboardingLockRef.current = true;
                  setOnboardingBusy(true);
                  setNewColName("");
                  try {
                    await handleAddColumn(trimmed);
                    showToast("Created first column!");
                  } finally {
                    onboardingLockRef.current = false;
                    setOnboardingBusy(false);
                  }
                }}
                className="nb-well p-4 space-y-3"
              >
                <div className="flex items-center gap-2">
                  <span className="nb-badge bg-[var(--primary)] text-[var(--primary-fg)] px-1.5 py-0.5 font-mono text-[10px]">
                    01
                  </span>
                  <span className="font-display text-xs font-extrabold uppercase tracking-wider">
                    Add a Column
                  </span>
                </div>
                <input
                  type="text"
                  required
                  value={newColName}
                  onChange={(e) => setNewColName(e.target.value)}
                  placeholder="e.g., Ideas, Ready to Post, YT Shorts..."
                  className="nb-input w-full px-3 py-2 text-xs"
                />
                <button
                  type="submit"
                  disabled={onboardingBusy}
                  className="nb-btn-sm w-full bg-[var(--primary)] text-[var(--primary-fg)] py-2 text-xs disabled:opacity-60"
                >
                  {onboardingBusy ? "Creating..." : "+ Create Column"}
                </button>
              </form>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const trimmed = newLaneName.trim();
                  if (!trimmed || onboardingLockRef.current) return;
                  onboardingLockRef.current = true;
                  setOnboardingBusy(true);
                  setNewLaneName("");
                  setGroupBy("swimlanes");
                  try {
                    await handleAddSwimlane(trimmed);
                    showToast("Created swimlane!");
                  } finally {
                    onboardingLockRef.current = false;
                    setOnboardingBusy(false);
                  }
                }}
                className="nb-well p-4 space-y-3"
              >
                <div className="flex items-center gap-2">
                  <span className="nb-badge bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[10px]">
                    02
                  </span>
                  <span className="font-display text-xs font-extrabold uppercase tracking-wider">
                    Custom Swimlane (Optional)
                  </span>
                </div>
                <input
                  type="text"
                  required
                  value={newLaneName}
                  onChange={(e) => setNewLaneName(e.target.value)}
                  placeholder="e.g., Instagram Reels, YouTube Long..."
                  className="nb-input w-full px-3 py-2 text-xs"
                />
                <button
                  type="submit"
                  disabled={onboardingBusy}
                  className="nb-btn-sm w-full bg-[var(--surface)] py-2 text-xs disabled:opacity-60"
                >
                  {onboardingBusy ? "Creating..." : "+ Create Swimlane"}
                </button>
              </form>
            </div>

            <div className="nb-well p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs font-bold">
                <Sparkles className="h-4 w-4 text-[var(--primary)] shrink-0" />
                <span>
                  Want GPT 6.2 to set up columns &amp; swimlanes automatically?
                </span>
              </div>
              <Link
                href={`/settings?group=${data.group.id}`}
                className="nb-btn-sm px-3 py-1.5 bg-[var(--surface)] text-xs"
              >
                Open AI / MCP Keys
              </Link>
            </div>
          </div>
        ) : viewMode === "board" ? (
          <>
            {/* Desktop Kanban */}
            <div className="hidden md:block">
              <DesktopKanban
                columns={data.columns}
                swimlanes={data.swimlanes}
                categories={data.categories}
                cards={visibleCards}
                members={data.members}
                agents={data.agents}
                groupBy={groupBy}
                showCardPreviews={showCardPreviews}
                onOpenCard={handleOpenCard}
                onMoveCard={handleMoveCard}
                onQuickAddCard={handleQuickAddCard}
                onAddColumn={async (name, color, isDone) => {
                  await handleAddColumn(name, color, isDone);
                }}
                onUpdateColumn={handleUpdateColumn}
                onDeleteColumn={handleDeleteColumn}
                onReorderColumns={handleReorderColumns}
                onAddSwimlane={async (name, color) => {
                  await handleAddSwimlane(name, color);
                }}
                onDeleteSwimlane={handleDeleteSwimlane}
                onToggleCardFinished={handleToggleCardFinished}
                onArchiveFinishedColumn={handleArchiveFinishedColumn}
              />
            </div>

            {/* Mobile Phone Zero-Horizontal-Scroll Kanban */}
            <div className="md:hidden">
              <MobileKanban
                groupId={data.group.id}
                boardId={data.board.id}
                boards={data.boards}
                columns={data.columns}
                swimlanes={data.swimlanes}
                cards={visibleCards}
                templateCount={data.templates.length}
                showCardPreviews={showCardPreviews}
                onOpenCard={handleOpenCard}
                onMoveCard={handleMoveCard}
                onQuickAddCard={handleQuickAddCard}
                onOpenTemplates={() => setTemplatesOpen(true)}
                onToggleColumnDone={async (colId, nextDone) => {
                  await handleUpdateColumn(colId, { isDoneColumn: nextDone });
                }}
                onToggleCardFinished={handleToggleCardFinished}
                onArchiveFinishedColumn={handleArchiveFinishedColumn}
              />
            </div>
          </>
        ) : viewMode === "calendar" ? (
          <CalendarView
            groupId={data.group.id}
            boardId={data.board.id}
            icsToken={data.board.calendar_ics_token}
            cards={visibleCards}
            columns={data.columns}
            onOpenCard={handleOpenCard}
            onRefresh={refreshBoard}
            onCardUpdated={handleCardUpdated}
          />
        ) : (
          /* Neobrutalist Table/List View */
          <div className="nb-card overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b-2 border-[var(--border)] bg-[var(--surface-2)] text-[var(--fg)] uppercase tracking-wider text-[11px]">
                <tr>
                  <th className="p-3 font-extrabold">Ticket</th>
                  <th className="p-3 font-extrabold">Column</th>
                  <th className="p-3 font-extrabold">Status</th>
                  <th className="p-3 font-extrabold">Assigned To</th>
                  <th className="p-3 font-extrabold">Scheduled</th>
                  <th className="p-3 font-extrabold">Copy Blocks</th>
                </tr>
              </thead>
              <tbody className="divide-y-2 divide-[var(--border-subtle)]">
                {visibleCards.map((c) => {
                  const col = columnMap.get(c.column_id);
                  const finished = isCardFinished(c, col);
                  const archiveInfo = finished ? getAutoArchiveInfo(c.completed_at) : null;
                  return (
                    <tr
                      key={c.id}
                      onClick={() => handleOpenCard(c.id)}
                      className={`hover:bg-[var(--primary-soft)] cursor-pointer transition-colors ${
                        finished ? "opacity-75" : ""
                      }`}
                    >
                      <td className="p-3 font-display font-bold">{c.title}</td>
                      <td className="p-3 font-semibold">{col?.name}</td>
                      <td className="p-3">
                        {finished ? (
                          <span className="inline-flex items-center gap-1 rounded-[4px] border-2 border-[var(--border)] bg-[var(--success)] text-black px-2 py-0.5 text-[10px] font-extrabold">
                            <CheckCircle2 className="h-3 w-3" />
                            Finished
                            {archiveInfo ? ` · ${archiveInfo.shortLabel}` : ""}
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] px-2 py-0.5 text-[10px] font-bold text-[var(--muted)]">
                            Active
                          </span>
                        )}
                      </td>
                      <td className="p-3 font-medium">
                        {c.assignees.map((a) => a.display_name).join(", ") ||
                          (c.assigned_agent ? `AI: ${c.assigned_agent.name}` : "Unassigned")}
                      </td>
                      <td className="p-3 font-mono font-bold">
                        {c.scheduled_at
                          ? formatScheduledBadge(c.scheduled_at, c.has_specific_time)
                          : "—"}
                      </td>
                      <td className="p-3 font-mono font-bold">{c.copy_fields.length}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Card Detail Modal / Sheet */}
      {activeCard && (
        <CardDetailModal
          key={activeCard.id}
          groupId={data.group.id}
          boardId={data.board.id}
          boards={data.boards}
          card={activeCard}
          columns={data.columns}
          swimlanes={data.swimlanes}
          members={data.members}
          agents={data.agents}
          labels={data.labels}
          categories={data.categories}
          detailsLoaded={true}
          onClose={() => setOpenCardId(null)}
          onRefresh={refreshBoard}
          onCardUpdated={handleCardUpdated}
          onPatchCard={handlePatchCard}
          onPendingChange={handleCardPendingChange}
          onCardMovedToBoard={(moved) => {
            handleCardUpdated(moved);
            setOpenCardId(null);
          }}
          onCategoryCreated={handleCategoryCreated}
          onTemplateCreated={handleTemplateCreated}
        />
      )}

      {templatesOpen && (
        <TemplatesModal
          groupId={data.group.id}
          boardId={data.board.id}
          boardName={data.board.name}
          templates={data.templates}
          categories={data.categories}
          labels={data.labels}
          onClose={() => setTemplatesOpen(false)}
          onUseTemplate={(tplId) => {
            setTemplatesOpen(false);
            openNewCardModal(tplId);
          }}
          onTemplateCreated={handleTemplateCreated}
          onTemplateUpdated={handleTemplateUpdated}
          onTemplateDeleted={handleTemplateDeleted}
          onCategoryCreated={handleCategoryCreated}
        />
      )}

      {/* New Ticket Modal */}
      {createCardOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/65 flex items-end sm:items-center justify-center sm:p-4"
          onClick={() => setCreateCardOpen(false)}
        >
          <form
            onSubmit={handleCreateCardModal}
            onClick={(e) => e.stopPropagation()}
            className="nb-panel w-full sm:max-w-md max-h-[92vh] overflow-y-auto rounded-t-xl sm:rounded-[var(--radius-base)]"
          >
            <div className="px-5 py-3.5 border-b-2 border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-between sticky top-0 z-10">
              <h2 className="font-display text-base font-extrabold">New Ticket</h2>
              <button
                type="button"
                onClick={() => setCreateCardOpen(false)}
                className="nb-btn-sm p-1.5 bg-[var(--surface)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-extrabold uppercase tracking-wider text-[10px] text-[var(--muted)]">
                    Card Template (Optional)
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setCreateCardOpen(false);
                      setTemplatesOpen(true);
                    }}
                    className="text-[11px] font-bold text-[var(--primary)] hover:underline"
                  >
                    Manage / New Template
                  </button>
                </div>
                <select
                  value={newCardTemplateId}
                  onChange={(e) => applyTemplateSelection(e.target.value)}
                  className="nb-input w-full px-2.5 py-2 font-semibold"
                >
                  <option value="">Blank Ticket</option>
                  {data.templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="font-extrabold uppercase tracking-wider text-[10px] text-[var(--muted)] block mb-1">
                  Title
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={newCardTitle}
                  onChange={(e) => setNewCardTitle(e.target.value)}
                  placeholder="e.g., AI Desk Setup Reel"
                  className="nb-input w-full px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="font-extrabold uppercase tracking-wider text-[10px] text-[var(--muted)] block mb-1">
                  Description / Notes (Optional)
                </label>
                <textarea
                  rows={2}
                  value={newCardDescription}
                  onChange={(e) => setNewCardDescription(e.target.value)}
                  placeholder="Optional brief notes or context..."
                  className="nb-input w-full px-3 py-2"
                />
              </div>

              <div className="nb-well p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="font-extrabold uppercase tracking-wider text-[10px] text-[var(--muted)] flex items-center gap-1.5">
                    <ImageIcon className="h-3.5 w-3.5" /> Hosted Image Preview Link (Optional)
                  </label>
                  {parsedNewCardCover && (
                    <span className="rounded-[4px] border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[10px] font-bold">
                      {(() => {
                        const w =
                          parsedNewCardCover.width ??
                          (detectedNewCoverDims?.url === parsedNewCardCover.url
                            ? detectedNewCoverDims.width
                            : null);
                        const h =
                          parsedNewCardCover.height ??
                          (detectedNewCoverDims?.url === parsedNewCardCover.url
                            ? detectedNewCoverDims.height
                            : null);
                        const orient = detectImageOrientation(w, h);
                        if (orient && w && h) return `${orient} · ${w}×${h}`;
                        if (orient) return orient;
                        return "detected on load";
                      })()}
                    </span>
                  )}
                </div>

                <input
                  type="text"
                  value={newCardCoverInput}
                  onChange={(e) => setNewCardCoverInput(e.target.value)}
                  placeholder="Paste URL or [cover.png (230×337)](https://...)"
                  className="nb-input w-full px-3 py-2 text-xs font-mono"
                />

                {newCardCoverInput.trim() && !parsedNewCardCover && (
                  <p className="text-[11px] font-bold text-[var(--danger)]">
                    Enter a valid http(s) image URL or Markdown link like{" "}
                    <span className="font-mono">[name (230×337)](https://...)</span>.
                  </p>
                )}

                {parsedNewCardCover && (
                  <div className="space-y-2 pt-1">
                    {(() => {
                      const previewW =
                        parsedNewCardCover.width ??
                        (detectedNewCoverDims?.url === parsedNewCardCover.url
                          ? detectedNewCoverDims.width
                          : null);
                      const previewH =
                        parsedNewCardCover.height ??
                        (detectedNewCoverDims?.url === parsedNewCardCover.url
                          ? detectedNewCoverDims.height
                          : null);
                      const previewOrient = detectImageOrientation(previewW, previewH);
                      return (
                        <div className="flex items-center justify-center rounded-[var(--radius-base)] border-2 border-[var(--border)] bg-[var(--surface)] p-2">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={parsedNewCardCover.url}
                            alt={parsedNewCardCover.label ?? "Image preview"}
                            onLoad={(e) => {
                              const { naturalWidth, naturalHeight } = e.currentTarget;
                              if (naturalWidth > 0 && naturalHeight > 0) {
                                setDetectedNewCoverDims({
                                  url: parsedNewCardCover.url,
                                  width: naturalWidth,
                                  height: naturalHeight,
                                });
                              }
                            }}
                            className={
                              previewOrient === "portrait"
                                ? "max-h-36 w-auto rounded-[3px] border border-[var(--border)] object-contain"
                                : previewOrient === "landscape"
                                ? "max-h-28 w-full rounded-[3px] object-cover"
                                : "max-h-32 w-auto max-w-full rounded-[3px] object-contain"
                            }
                          />
                        </div>
                      );
                    })()}
                    <label className="inline-flex items-center gap-2 text-xs font-bold cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={newCardShowPreview}
                        onChange={(e) => setNewCardShowPreview(e.target.checked)}
                        className="h-4 w-4 accent-[var(--primary)]"
                      />
                      <span>Show preview on board card</span>
                      <span className="text-[10px] font-medium text-[var(--muted)]">
                        (Board only · hidden on Calendar)
                      </span>
                    </label>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="font-extrabold uppercase tracking-wider text-[10px] text-[var(--muted)] block mb-1">
                    Column
                  </label>
                  <select
                    value={newCardColId || data.columns[0]?.id || ""}
                    onChange={(e) => setNewCardColId(e.target.value)}
                    className="nb-input w-full px-2.5 py-2 font-semibold"
                  >
                    {data.columns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                {data.swimlanes.length > 0 && (
                  <div>
                    <label className="font-extrabold uppercase tracking-wider text-[10px] text-[var(--muted)] block mb-1">
                      Swimlane
                    </label>
                    <select
                      value={newCardLaneId}
                      onChange={(e) => setNewCardLaneId(e.target.value)}
                      className="nb-input w-full px-2.5 py-2 font-semibold"
                    >
                      <option value="">None</option>
                      {data.swimlanes.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div>
                <label className="font-extrabold uppercase tracking-wider text-[10px] text-[var(--muted)] block mb-1.5">
                  Categories (Optional)
                </label>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {data.categories.length === 0 ? (
                    <span className="text-[11px] text-[var(--muted)]">
                      No categories yet — create one below.
                    </span>
                  ) : (
                    data.categories.map((cat) => {
                      const active = newCardCategoryIds.includes(cat.id);
                      const activeInk = getContrastTextColor(cat.color);
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() =>
                            setNewCardCategoryIds((prev) =>
                              active ? prev.filter((id) => id !== cat.id) : [...prev, cat.id]
                            )
                          }
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[var(--radius-base)] border-2 border-[var(--border)] transition font-bold ${
                            active
                              ? "shadow-[var(--shadow-sm)]"
                              : "bg-[var(--surface-2)] text-[var(--fg)] opacity-85 hover:opacity-100"
                          }`}
                          style={
                            active
                              ? { backgroundColor: cat.color, color: activeInk }
                              : {
                                  backgroundColor: `color-mix(in srgb, ${cat.color} 18%, var(--surface))`,
                                }
                          }
                        >
                          <span
                            className="h-2 w-2 rounded-[2px] border border-black"
                            style={{ backgroundColor: active ? activeInk : cat.color }}
                          />
                          {cat.name}
                        </button>
                      );
                    })
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={quickCatName}
                    onChange={(e) => setQuickCatName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleQuickAddCategory(e);
                      }
                    }}
                    placeholder="+ Quick new category..."
                    className="nb-input flex-1 min-w-0 px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="color"
                    value={quickCatColor}
                    onChange={(e) => setQuickCatColor(e.target.value)}
                    className="nb-input h-8 w-9 p-0.5 shrink-0 cursor-pointer"
                  />
                  <button
                    type="button"
                    disabled={creatingQuickCat || !quickCatName.trim()}
                    onClick={(e) => void handleQuickAddCategory(e)}
                    className="nb-btn-sm bg-[var(--surface-2)] px-2.5 py-1.5 text-xs disabled:opacity-50"
                  >
                    {creatingQuickCat ? "..." : "Add"}
                  </button>
                </div>
              </div>

              <div>
                <label className="font-extrabold uppercase tracking-wider text-[10px] text-[var(--muted)] block mb-1.5">
                  Assign To
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {data.members.map((m) => {
                    const active = newCardAssignees.includes(m.user_id);
                    return (
                      <button
                        key={m.user_id}
                        type="button"
                        onClick={() =>
                          setNewCardAssignees((prev) =>
                            active
                              ? prev.filter((id) => id !== m.user_id)
                              : [...prev, m.user_id]
                          )
                        }
                        className={`px-2.5 py-1 rounded-[var(--radius-base)] border-2 border-[var(--border)] font-bold transition ${
                          active
                            ? "bg-[var(--primary)] text-[var(--primary-fg)] shadow-[var(--shadow-sm)]"
                            : "bg-[var(--surface-2)] text-[var(--fg)]"
                        }`}
                      >
                        {m.profile?.display_name || m.profile?.email}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="font-extrabold uppercase tracking-wider text-[10px] text-[var(--muted)] block mb-1">
                  Scheduled Date (Optional)
                </label>
                <input
                  type="date"
                  value={newCardDate}
                  onChange={(e) => setNewCardDate(e.target.value)}
                  className="nb-input w-full px-3 py-2"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t-2 border-[var(--border)]">
                <button
                  type="button"
                  disabled={creatingCard}
                  onClick={() => setCreateCardOpen(false)}
                  className="nb-btn-sm px-3.5 py-2 bg-[var(--surface-2)] text-xs disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingCard}
                  className="nb-btn-sm px-4 py-2 bg-[var(--primary)] text-[var(--primary-fg)] text-xs disabled:opacity-60"
                >
                  {creatingCard ? "Creating..." : "Create Ticket"}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </AppShell>
  );
}
