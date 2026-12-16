"use client";

import React, { useRef, useState } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Archive,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  GripVertical,
  Loader2,
  Plus,
  Trash2,
} from "lucide-react";
import { isCardFinished } from "@/lib/finished-tickets";
import { CardSummary } from "./card-summary";
import type {
  AgentIdentity,
  CardFull,
  Category,
  Column,
  GroupMember,
  Swimlane,
} from "@/types/database";

export type GroupByMode = "columns" | "swimlanes" | "assignee" | "category";

interface DesktopKanbanProps {
  columns: Column[];
  swimlanes: Swimlane[];
  categories?: Category[];
  cards: CardFull[];
  members: GroupMember[];
  agents: AgentIdentity[];
  groupBy: GroupByMode;
  onOpenCard: (cardId: string) => void;
  onMoveCard: (
    cardId: string,
    target: { columnId?: string; swimlaneId?: string | null; position?: number }
  ) => Promise<void>;
  onQuickAddCard: (columnId: string, swimlaneId: string | null, title: string) => Promise<void>;
  onAddColumn: (name: string, color: string, isDoneColumn: boolean) => Promise<void>;
  onUpdateColumn: (
    columnId: string,
    patch: { name?: string; color?: string; isDoneColumn?: boolean }
  ) => Promise<void>;
  onDeleteColumn: (columnId: string) => Promise<void>;
  onReorderColumns?: (orderedColumnIds: string[]) => Promise<void>;
  onAddSwimlane: (name: string, color: string) => Promise<void>;
  onDeleteSwimlane: (swimlaneId: string) => Promise<void>;
  onToggleCardFinished?: (card: CardFull, nextFinished: boolean) => Promise<void>;
  onArchiveFinishedColumn?: (columnId: string) => Promise<void>;
  showCardPreviews?: boolean;
}

const COLUMN_COLORS = ["slate", "indigo", "amber", "emerald", "rose", "cyan"];

const COLOR_DOT: Record<string, string> = {
  slate: "bg-slate-400",
  indigo: "bg-indigo-500",
  amber: "bg-amber-400",
  emerald: "bg-emerald-400",
  rose: "bg-rose-400",
  cyan: "bg-cyan-400",
};

function SortableCardItem({
  card,
  column,
  swimlane,
  isFinished,
  showImagePreview = true,
  onOpenCard,
  onToggleFinished,
}: {
  card: CardFull;
  column?: Column;
  swimlane?: Swimlane | null;
  isFinished?: boolean;
  showImagePreview?: boolean;
  onOpenCard: (id: string) => void;
  onToggleFinished?: (card: CardFull, nextFinished: boolean) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: card.id,
    data: { type: "card", card },
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.35 : 1,
  };

  return (
    <div ref={setNodeRef} style={style} {...attributes} {...listeners}>
      <CardSummary
        card={card}
        column={column}
        swimlane={swimlane}
        isFinished={isFinished}
        showImagePreview={showImagePreview}
        onOpenCard={onOpenCard}
        onToggleFinished={onToggleFinished}
      />
    </div>
  );
}

export function getColumnDragId(columnId: string, laneKey: string): string {
  return `col::${columnId}::${laneKey}`;
}

export function parseColumnDragId(dragId: string): string | null {
  if (!dragId.startsWith("col::")) return null;
  const parts = dragId.split("::");
  return parts[1] || null;
}

export function computeReorderedColumnIds(
  columns: Pick<Column, "id">[],
  activeDragId: string,
  overDragId: string
): string[] | null {
  const draggedColId = parseColumnDragId(activeDragId);
  const targetColId = parseColumnDragId(overDragId);
  if (!draggedColId || !targetColId || draggedColId === targetColId) return null;

  const oldIndex = columns.findIndex((c) => c.id === draggedColId);
  const newIndex = columns.findIndex((c) => c.id === targetColId);
  if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) return null;

  return arrayMove(columns, oldIndex, newIndex).map((c) => c.id);
}

const columnAndCardCollisionDetection: CollisionDetection = (args) => {
  const activeType = args.active.data.current?.type;
  if (activeType === "column") {
    const activeLaneKey = args.active.data.current?.laneKey;
    const columnContainers = args.droppableContainers.filter(
      (container) =>
        container.data.current?.type === "column" &&
        container.data.current?.laneKey === activeLaneKey
    );
    return closestCenter({
      ...args,
      droppableContainers: columnContainers,
    });
  }

  const cardAndZoneContainers = args.droppableContainers.filter(
    (container) => container.data.current?.type !== "column"
  );
  return closestCorners({
    ...args,
    droppableContainers: cardAndZoneContainers,
  });
};

function DroppableZone({
  id,
  children,
  className = "",
}: {
  id: string;
  children: React.ReactNode;
  className?: string;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div
      ref={setNodeRef}
      className={`${className} ${
        isOver ? "ring-4 ring-[var(--primary)] bg-[var(--primary-soft)]" : ""
      }`}
    >
      {children}
    </div>
  );
}

function SortableSwimlaneColumn({
  col,
  laneKey,
  zoneId,
  cellCount,
  disabled,
  children,
}: {
  col: Column;
  laneKey: string;
  zoneId: string;
  cellCount: number;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: getColumnDragId(col.id, laneKey),
    data: { type: "column", column: col, laneKey },
    disabled,
  });

  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition,
    opacity: isDragging ? 0.35 : 1,
  };

  return (
    <div ref={setNodeRef} style={style} className="w-76 shrink-0">
      <DroppableZone id={zoneId} className="w-full nb-well p-2.5 space-y-2.5">
        <div
          {...(disabled ? {} : attributes)}
          {...(disabled ? {} : listeners)}
          title={disabled ? undefined : "Drag to reorder column"}
          className={`flex items-center justify-between text-xs font-extrabold px-1 pb-1.5 border-b-2 border-[var(--border-subtle)] select-none ${
            disabled ? "" : "cursor-grab active:cursor-grabbing"
          }`}
        >
          <span className="inline-flex items-center gap-1.5 min-w-0">
            {!disabled && (
              <GripVertical className="h-3.5 w-3.5 text-[var(--muted)] shrink-0" />
            )}
            <span
              className={`h-2.5 w-2.5 rounded-[2px] border border-black shrink-0 ${
                COLOR_DOT[col.color] || "bg-slate-400"
              }`}
            />
            <span className="uppercase tracking-wide truncate">{col.name}</span>
            {col.is_done_column && (
              <span className="inline-flex items-center gap-0.5 rounded-[4px] border border-[var(--border)] bg-[var(--success)] text-black px-1.5 py-0.5 text-[10px] font-extrabold shrink-0">
                <CheckCircle2 className="h-2.5 w-2.5" />
                Done
              </span>
            )}
          </span>
          <span className="font-mono text-[var(--muted)] shrink-0">{cellCount}</span>
        </div>
        {children}
      </DroppableZone>
    </div>
  );
}

function SortableClassicColumn({
  col,
  zoneId,
  isSavingCol,
  disabled,
  renderHeader,
  children,
}: {
  col: Column;
  zoneId: string;
  isSavingCol: boolean;
  disabled?: boolean;
  renderHeader: (dragHandle: {
    attributes: ReturnType<typeof useSortable>["attributes"];
    listeners: ReturnType<typeof useSortable>["listeners"];
    canDrag: boolean;
  }) => React.ReactNode;
  children: React.ReactNode;
}) {
  const canDrag = !disabled && !isSavingCol;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: getColumnDragId(col.id, "none"),
    data: { type: "column", column: col, laneKey: "none" },
    disabled: !canDrag,
  });

  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition,
    opacity: isDragging ? 0.35 : 1,
  };

  return (
    <div ref={setNodeRef} style={style} className="w-80 shrink-0">
      <DroppableZone
        id={zoneId}
        className={`w-full rounded-[var(--radius-base)] border-2 border-[var(--border)] bg-[var(--surface-2)] shadow-[var(--shadow)] overflow-hidden ${
          isSavingCol ? "opacity-80" : ""
        }`}
      >
        {renderHeader({ attributes, listeners, canDrag })}
        {children}
      </DroppableZone>
    </div>
  );
}

export function DesktopKanban({
  columns,
  swimlanes,
  categories = [],
  cards,
  members,
  agents,
  groupBy,
  onOpenCard,
  onMoveCard,
  onQuickAddCard,
  onAddColumn,
  onUpdateColumn,
  onDeleteColumn,
  onReorderColumns,
  onAddSwimlane,
  onDeleteSwimlane,
  onToggleCardFinished,
  onArchiveFinishedColumn,
  showCardPreviews = true,
}: DesktopKanbanProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    })
  );

  const [activeCard, setActiveCard] = useState<CardFull | null>(null);
  const [activeColumn, setActiveColumn] = useState<Column | null>(null);
  const didDragRef = useRef(false);
  const [addingCardKey, setAddingCardKey] = useState<string | null>(null);
  const [newCardTitle, setNewCardTitle] = useState("");
  const [addingCol, setAddingCol] = useState(false);
  const [newColName, setNewColName] = useState("");
  const [newColColor, setNewColColor] = useState("indigo");
  const [newColDone, setNewColDone] = useState(false);
  const [newColDoneTouched, setNewColDoneTouched] = useState(false);
  const [editingColId, setEditingColId] = useState<string | null>(null);
  const [editColName, setEditColName] = useState("");
  const [addingLane, setAddingLane] = useState(false);
  const [newLaneName, setNewLaneName] = useState("");
  const [collapsedLanes, setCollapsedLanes] = useState<Record<string, boolean>>({});
  const [foldedFinishedSections, setFoldedFinishedSections] = useState<Record<string, boolean>>({});
  const [busyAction, setBusyAction] = useState(false);
  const actionLockRef = useRef(false);

  const DONE_NAME_RE = /^(published|done|completed|finished|posted)$/i;

  function toggleFinishedSection(sectionKey: string) {
    setFoldedFinishedSections((prev) => ({ ...prev, [sectionKey]: !prev[sectionKey] }));
  }

  function renderZoneCardList(
    sectionKey: string,
    zoneCards: CardFull[],
    col: Column,
    swimlane: Swimlane | null
  ) {
    const activeCards = zoneCards.filter((c) => !isCardFinished(c, col));
    const finishedCards = zoneCards.filter((c) => isCardFinished(c, col));
    const isFolded = Boolean(foldedFinishedSections[sectionKey]);
    const visibleSortableItems = isFolded
      ? activeCards.map((c) => c.id)
      : [...activeCards, ...finishedCards].map((c) => c.id);

    return (
      <SortableContext items={visibleSortableItems} strategy={verticalListSortingStrategy}>
        <div className="space-y-2.5 min-h-[24px]">
          {activeCards.map((card) => (
            <SortableCardItem
              key={card.id}
              card={card}
              column={col}
              swimlane={swimlane}
              isFinished={false}
              showImagePreview={showCardPreviews}
              onOpenCard={onOpenCard}
              onToggleFinished={
                onToggleCardFinished
                  ? (c, next) => void onToggleCardFinished(c, next)
                  : undefined
              }
            />
          ))}

          {finishedCards.length > 0 && (
            <div className={activeCards.length > 0 ? "pt-1.5 space-y-2" : "space-y-2"}>
              {(!col.is_done_column || isFolded) && (
                <button
                  type="button"
                  onClick={() => toggleFinishedSection(sectionKey)}
                  className="w-full flex items-center justify-between gap-1.5 rounded-[var(--radius-base)] border-2 border-dashed border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px] font-bold text-[var(--fg)] hover:bg-[var(--primary-soft)] transition"
                >
                  <span className="inline-flex items-center gap-1.5">
                    {isFolded ? (
                      <ChevronRight className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                    <CheckCircle2 className="h-3.5 w-3.5 text-[var(--success)]" />
                    <span>
                      {finishedCards.length} finished ticket
                      {finishedCards.length === 1 ? "" : "s"}
                    </span>
                  </span>
                  <span className="font-mono text-[10px] uppercase">{isFolded ? "Show" : "Hide"}</span>
                </button>
              )}

              {!isFolded &&
                finishedCards.map((card) => (
                  <SortableCardItem
                    key={card.id}
                    card={card}
                    column={col}
                    swimlane={swimlane}
                    isFinished
                    showImagePreview={showCardPreviews}
                    onOpenCard={onOpenCard}
                    onToggleFinished={
                      onToggleCardFinished
                        ? (c, next) => void onToggleCardFinished(c, next)
                        : undefined
                    }
                  />
                ))}
            </div>
          )}
        </div>
      </SortableContext>
    );
  }

  const swimlaneMap = new Map(swimlanes.map((s) => [s.id, s]));
  const columnMap = new Map(columns.map((c) => [c.id, c]));

  const hasPendingColumn = columns.some((c) => c.id.startsWith("temp-col-"));
  const canReorderColumns = Boolean(onReorderColumns) && !hasPendingColumn;

  function renderColumnDragOverlay(col: Column) {
    return (
      <div className="w-76 rotate-[1deg] opacity-95 rounded-[var(--radius-base)] border-2 border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 shadow-[var(--shadow)]">
        <div className="flex items-center justify-between gap-2 text-xs font-extrabold">
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <GripVertical className="h-3.5 w-3.5 text-[var(--muted)] shrink-0" />
            <span
              className={`h-2.5 w-2.5 rounded-[2px] border border-black shrink-0 ${
                COLOR_DOT[col.color] || "bg-slate-400"
              }`}
            />
            <span className="uppercase tracking-wide truncate">{col.name}</span>
            {col.is_done_column && (
              <span className="inline-flex items-center gap-0.5 rounded-[4px] border border-[var(--border)] bg-[var(--success)] text-black px-1.5 py-0.5 text-[10px] font-extrabold shrink-0">
                <CheckCircle2 className="h-2.5 w-2.5" />
                Done
              </span>
            )}
          </span>
        </div>
      </div>
    );
  }

  function handleDragStart(event: DragStartEvent) {
    didDragRef.current = true;
    const dragType = event.active.data.current?.type;
    if (dragType === "column") {
      const draggedCol = event.active.data.current?.column as Column | undefined;
      setActiveCard(null);
      setActiveColumn(draggedCol ?? null);
      return;
    }
    const found = cards.find((c) => c.id === String(event.active.id));
    setActiveColumn(null);
    if (found) setActiveCard(found);
  }

  function handleDragCancel() {
    setActiveCard(null);
    setActiveColumn(null);
    setTimeout(() => {
      didDragRef.current = false;
    }, 0);
  }

  async function handleDragEnd(event: DragEndEvent) {
    setActiveCard(null);
    setActiveColumn(null);
    setTimeout(() => {
      didDragRef.current = false;
    }, 0);

    const { active, over } = event;
    if (!over) return;

    const activeId = String(active.id);
    const overId = String(over.id);
    if (activeId === overId) return;

    if (active.data.current?.type === "column") {
      if (!onReorderColumns) return;
      const nextOrder = computeReorderedColumnIds(columns, activeId, overId);
      if (nextOrder) {
        await onReorderColumns(nextOrder);
      }
      return;
    }

    const cardId = activeId;

    // Zone format: "zone::<columnId>::<swimlaneId|none>"
    if (overId.startsWith("zone::")) {
      const [, colId, lanePart] = overId.split("::");
      const swimlaneId = lanePart === "none" ? undefined : lanePart === "null" ? null : lanePart;
      const targetCards = cards.filter(
        (c) =>
          c.column_id === colId &&
          (swimlaneId === undefined || (c.swimlane_id ?? null) === swimlaneId) &&
          c.id !== cardId
      );
      const nextPos =
        targetCards.length > 0
          ? Math.max(...targetCards.map((c) => c.position)) + 1000
          : 1000;
      await onMoveCard(cardId, {
        columnId: colId,
        ...(swimlaneId !== undefined ? { swimlaneId } : {}),
        position: nextPos,
      });
      return;
    }

    // Dropped onto another card
    const targetCard = cards.find((c) => c.id === overId);
    if (!targetCard) return;

    const siblings = cards
      .filter((c) => c.column_id === targetCard.column_id && c.id !== cardId)
      .sort((a, b) => a.position - b.position);

    const idx = siblings.findIndex((c) => c.id === targetCard.id);
    const prevPos = idx > 0 ? siblings[idx - 1].position : 0;
    const newPos = idx === 0 ? targetCard.position / 2 : (prevPos + targetCard.position) / 2;

    await onMoveCard(cardId, {
      columnId: targetCard.column_id,
      ...(groupBy === "swimlanes" ? { swimlaneId: targetCard.swimlane_id } : {}),
      position: newPos,
    });
  }

  async function submitInlineCard(colId: string, laneId: string | null) {
    const title = newCardTitle.trim();
    if (!title || actionLockRef.current) return;
    actionLockRef.current = true;
    setBusyAction(true);
    setNewCardTitle("");
    setAddingCardKey(null);
    try {
      await onQuickAddCard(colId, laneId, title);
    } finally {
      actionLockRef.current = false;
      setBusyAction(false);
    }
  }

  async function submitNewColumn(e: React.FormEvent) {
    e.preventDefault();
    const name = newColName.trim();
    if (!name || actionLockRef.current) return;
    actionLockRef.current = true;
    setBusyAction(true);
    setNewColName("");
    setNewColDone(false);
    setNewColDoneTouched(false);
    setAddingCol(false);
    try {
      await onAddColumn(name, newColColor, newColDone);
    } finally {
      actionLockRef.current = false;
      setBusyAction(false);
    }
  }

  async function submitNewSwimlane(e: React.FormEvent) {
    e.preventDefault();
    const name = newLaneName.trim();
    if (!name || actionLockRef.current) return;
    actionLockRef.current = true;
    setBusyAction(true);
    setNewLaneName("");
    setAddingLane(false);
    try {
      await onAddSwimlane(name, "indigo");
    } finally {
      actionLockRef.current = false;
      setBusyAction(false);
    }
  }

  function renderInlineAdder(zoneKey: string, colId: string, laneId: string | null) {
    if (addingCardKey === zoneKey) {
      return (
        <div className="nb-card-sm p-2.5 space-y-2">
          <input
            type="text"
            autoFocus
            value={newCardTitle}
            onChange={(e) => setNewCardTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submitInlineCard(colId, laneId);
              } else if (e.key === "Escape") {
                setAddingCardKey(null);
              }
            }}
            placeholder="Ticket title..."
            className="nb-input w-full px-2.5 py-1.5 text-xs"
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setAddingCardKey(null)}
              className="nb-btn-sm px-2.5 py-1 bg-[var(--surface-2)] text-xs"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void submitInlineCard(colId, laneId)}
              className="nb-btn-sm px-3 py-1 bg-[var(--primary)] text-[var(--primary-fg)] text-xs disabled:opacity-50"
            >
              Add
            </button>
          </div>
        </div>
      );
    }

    return (
      <button
        type="button"
        onClick={() => {
          setAddingCardKey(zoneKey);
          setNewCardTitle("");
        }}
        className="w-full flex items-center justify-center gap-1.5 rounded-[var(--radius-base)] border-2 border-dashed border-[var(--border)] bg-[var(--surface)]/70 px-2.5 py-2 text-xs font-bold text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface)] transition"
      >
        <Plus className="h-3.5 w-3.5" /> Add Ticket
      </button>
    );
  }

  function renderHorizontalLanes(
    lanes: Array<{ key: string; title: string; color?: string; cards: CardFull[] }>,
    emptyText: string
  ) {
    return (
      <div className="space-y-4">
        {lanes.map((lane) => (
          <section key={lane.key} className="nb-card overflow-hidden">
            <div className="px-4 py-2.5 border-b-2 border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-between">
              <h3 className="font-display text-sm font-extrabold inline-flex items-center gap-2">
                {lane.color && (
                  <span
                    className="h-3 w-3 rounded-[3px] border-2 border-[var(--border)]"
                    style={{ backgroundColor: lane.color }}
                  />
                )}
                <span>{lane.title}</span>
                <span className="nb-badge bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[11px]">
                  {lane.cards.length}
                </span>
              </h3>
            </div>
            <div className="p-3.5">
              {lane.cards.length === 0 ? (
                <div className="text-xs font-medium text-[var(--muted)] py-2">{emptyText}</div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-4 gap-3.5">
                  {[...lane.cards]
                    .sort((a, b) => {
                      const aFin = isCardFinished(a, columnMap.get(a.column_id)) ? 1 : 0;
                      const bFin = isCardFinished(b, columnMap.get(b.column_id)) ? 1 : 0;
                      return aFin - bFin;
                    })
                    .map((card) => {
                      const col = columnMap.get(card.column_id);
                      const finished = isCardFinished(card, col);
                      return (
                        <div key={card.id} className="space-y-1.5">
                          {col && (
                            <div className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[var(--muted)]">
                              <span
                                className={`h-2 w-2 rounded-[2px] border border-black ${
                                  COLOR_DOT[col.color] || "bg-slate-400"
                                }`}
                              />
                              {col.name}
                            </div>
                          )}
                          <CardSummary
                            card={card}
                            column={col}
                            swimlane={card.swimlane_id ? swimlaneMap.get(card.swimlane_id) : null}
                            isFinished={finished}
                            showImagePreview={showCardPreviews}
                            onOpenCard={onOpenCard}
                            onToggleFinished={
                              onToggleCardFinished
                                ? (c, next) => void onToggleCardFinished(c, next)
                                : undefined
                            }
                          />
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          </section>
        ))}
      </div>
    );
  }

  // Group-by Assignee Swimlane Mode
  if (groupBy === "assignee") {
    const lanes = [
      ...members.map((m) => ({
        key: `user:${m.user_id}`,
        title: m.profile?.display_name || m.profile?.email || "Member",
        cards: cards.filter((c) => c.assignees.some((a) => a.id === m.user_id)),
      })),
      ...agents.map((ag) => ({
        key: `agent:${ag.id}`,
        title: `AI Queue: ${ag.name}`,
        cards: cards.filter((c) => c.assigned_agent_id === ag.id),
      })),
      {
        key: "unassigned",
        title: "Unassigned",
        cards: cards.filter((c) => c.assignees.length === 0 && !c.assigned_agent_id),
      },
    ];

    return renderHorizontalLanes(lanes, "No tickets assigned");
  }

  // Group-by Category Mode
  if (groupBy === "category") {
    const lanes = [
      ...categories.map((cat) => ({
        key: `cat:${cat.id}`,
        title: cat.name,
        color: cat.color,
        cards: cards.filter((c) => c.categories.some((item) => item.id === cat.id)),
      })),
      {
        key: "uncategorized",
        title: "Uncategorized",
        cards: cards.filter((c) => c.categories.length === 0),
      },
    ];

    return renderHorizontalLanes(lanes, "No tickets in this category");
  }

  // Group-by Custom Swimlanes (2D Matrix: Swimlanes x Columns)
  if (groupBy === "swimlanes") {
    const laneRows: Array<{ id: string | null; name: string }> = [
      ...swimlanes.map((s) => ({ id: s.id, name: s.name })),
      ...(cards.some((c) => !c.swimlane_id) || swimlanes.length === 0
        ? [{ id: null, name: swimlanes.length > 0 ? "General / No Swimlane" : "All Tickets" }]
        : []),
    ];

    return (
      <DndContext
        sensors={sensors}
        collisionDetection={columnAndCardCollisionDetection}
        onDragStart={handleDragStart}
        onDragCancel={handleDragCancel}
        onDragEnd={(e) => void handleDragEnd(e)}
      >
        <div className="space-y-4 overflow-x-auto pb-4">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
              2D Swimlane Grid — drag tickets between columns or swimlanes, or drag column headers to reorder
            </div>
            {addingLane ? (
              <form onSubmit={submitNewSwimlane} className="flex items-center gap-1.5">
                <input
                  type="text"
                  autoFocus
                  value={newLaneName}
                  onChange={(e) => setNewLaneName(e.target.value)}
                  placeholder="Swimlane name (e.g., IG Reels)"
                  className="nb-input px-2.5 py-1 text-xs"
                />
                <button
                  type="submit"
                  className="nb-btn-sm px-2.5 py-1 bg-[var(--primary)] text-[var(--primary-fg)] text-xs"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setAddingLane(false)}
                  className="nb-btn-sm px-2.5 py-1 bg-[var(--surface)] text-xs"
                >
                  Cancel
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setAddingLane(true)}
                className="nb-btn-sm inline-flex items-center gap-1 bg-[var(--surface)] px-3 py-1.5 text-xs"
              >
                <Plus className="h-3.5 w-3.5" /> Add Swimlane
              </button>
            )}
          </div>

          {laneRows.map((lane) => {
            const laneKey = lane.id ?? "null";
            const isCollapsed = collapsedLanes[laneKey];
            const laneCount = cards.filter((c) => (c.swimlane_id ?? null) === lane.id).length;

            return (
              <div key={laneKey} className="nb-card p-3 space-y-3 min-w-max">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedLanes((prev) => ({ ...prev, [laneKey]: !prev[laneKey] }))
                    }
                    className="flex items-center gap-2 font-display text-sm font-extrabold"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                    <span>{lane.name}</span>
                    <span className="nb-badge bg-[var(--surface-2)] px-1.5 py-0.5 font-mono text-[11px]">
                      {laneCount}
                    </span>
                  </button>
                  {lane.id && (
                    <button
                      type="button"
                      onClick={() => void onDeleteSwimlane(lane.id!)}
                      className="p-1 rounded-[4px] border border-transparent hover:border-[var(--border)] text-[var(--muted)] hover:text-[var(--danger)]"
                      title="Delete Swimlane"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {!isCollapsed && (
                  <SortableContext
                    items={columns.map((c) => getColumnDragId(c.id, laneKey))}
                    strategy={horizontalListSortingStrategy}
                  >
                    <div className="flex gap-3.5 items-start">
                      {columns.map((col) => {
                        const cellCards = cards.filter(
                          (c) => c.column_id === col.id && (c.swimlane_id ?? null) === lane.id
                        );
                        const zoneId = `zone::${col.id}::${lane.id ?? "null"}`;
                        return (
                          <SortableSwimlaneColumn
                            key={zoneId}
                            col={col}
                            laneKey={laneKey}
                            zoneId={zoneId}
                            cellCount={cellCards.length}
                            disabled={!canReorderColumns}
                          >
                            {renderZoneCardList(
                              zoneId,
                              cellCards,
                              col,
                              lane.id ? swimlaneMap.get(lane.id) ?? null : null
                            )}
                            {renderInlineAdder(zoneId, col.id, lane.id)}
                          </SortableSwimlaneColumn>
                        );
                      })}
                    </div>
                  </SortableContext>
                )}
              </div>
            );
          })}
        </div>

        <DragOverlay>
          {activeCard ? (
            <div className="w-76 rotate-[1.5deg] opacity-95">
              <CardSummary
                card={activeCard}
                showImagePreview={showCardPreviews}
                onOpenCard={() => {}}
              />
            </div>
          ) : activeColumn ? (
            renderColumnDragOverlay(activeColumn)
          ) : null}
        </DragOverlay>
      </DndContext>
    );
  }

  // Default: Classic Horizontal Columns Kanban
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={columnAndCardCollisionDetection}
      onDragStart={handleDragStart}
      onDragCancel={handleDragCancel}
      onDragEnd={(e) => void handleDragEnd(e)}
    >
      <div className="flex gap-4 overflow-x-auto pb-4 items-start">
        <SortableContext
          items={columns.map((c) => getColumnDragId(c.id, "none"))}
          strategy={horizontalListSortingStrategy}
        >
          {columns.map((col) => {
            const colCards = cards.filter((c) => c.column_id === col.id);
            const zoneId = `zone::${col.id}::none`;
            const overWip = col.wip_limit ? colCards.length > col.wip_limit : false;
            const isSavingCol = col.id.startsWith("temp-col-");

            return (
              <SortableClassicColumn
                key={col.id}
                col={col}
                zoneId={zoneId}
                isSavingCol={isSavingCol}
                disabled={!canReorderColumns || editingColId === col.id}
                renderHeader={({ attributes, listeners, canDrag }) => (
                  <div className="px-3 py-2.5 border-b-2 border-[var(--border)] bg-[var(--surface)] flex items-center justify-between gap-2">
                    {editingColId === col.id ? (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (editColName.trim()) {
                            await onUpdateColumn(col.id, { name: editColName.trim() });
                          }
                          setEditingColId(null);
                        }}
                        className="flex items-center gap-1.5 flex-1"
                      >
                        <input
                          type="text"
                          autoFocus
                          value={editColName}
                          onChange={(e) => setEditColName(e.target.value)}
                          className="nb-input w-full px-2 py-1 text-xs"
                        />
                        <button
                          type="submit"
                          className="nb-btn-sm p-1 bg-[var(--primary)] text-[var(--primary-fg)]"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                      </form>
                    ) : (
                      <div
                        {...(canDrag ? listeners : {})}
                        title={canDrag ? "Drag to reorder or click name to rename" : undefined}
                        className={`flex items-center gap-1.5 min-w-0 flex-1 select-none ${
                          canDrag ? "cursor-grab active:cursor-grabbing" : ""
                        }`}
                      >
                        {canDrag && (
                          <span
                            {...attributes}
                            aria-label={`Reorder column ${col.name}`}
                            className="inline-flex items-center text-[var(--muted)] shrink-0"
                          >
                            <GripVertical className="h-3.5 w-3.5" />
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (didDragRef.current) return;
                            setEditingColId(col.id);
                            setEditColName(col.name);
                          }}
                          className="flex items-center gap-2 min-w-0 text-left group"
                          title="Click to rename column"
                        >
                          <span
                            className={`h-3 w-3 rounded-[3px] border-2 border-[var(--border)] shrink-0 ${
                              COLOR_DOT[col.color] || "bg-slate-400"
                            }`}
                          />
                          <span className="font-display text-xs font-extrabold uppercase tracking-wide truncate group-hover:underline">
                            {col.name}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded-[4px] border border-[var(--border)] font-mono text-[11px] font-extrabold ${
                              overWip
                                ? "bg-[var(--danger)] text-black"
                                : "bg-[var(--surface-2)] text-[var(--fg)]"
                            }`}
                          >
                            {colCards.length}
                            {col.wip_limit ? `/${col.wip_limit}` : ""}
                          </span>
                        </button>
                      </div>
                    )}

                    <div className="flex items-center gap-1 shrink-0">
                      {col.is_done_column && colCards.length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => toggleFinishedSection(zoneId)}
                            title={
                              foldedFinishedSections[zoneId]
                                ? "Show finished tickets"
                                : "Collapse all finished tickets in this column"
                            }
                            className="p-1 rounded-[4px] border border-transparent hover:border-[var(--border)] hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--fg)]"
                          >
                            {foldedFinishedSections[zoneId] ? (
                              <ChevronsUpDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronsDownUp className="h-3.5 w-3.5" />
                            )}
                          </button>
                          {onArchiveFinishedColumn && (
                            <button
                              type="button"
                              onClick={() => void onArchiveFinishedColumn(col.id)}
                              title="Archive all finished tickets in this column now"
                              className="p-1 rounded-[4px] border border-transparent hover:border-[var(--border)] hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--primary)]"
                            >
                              <Archive className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateColumn(col.id, { isDoneColumn: !col.is_done_column })
                        }
                        title={
                          col.is_done_column
                            ? "Finished/Done column (auto-collapses cards & archives in 7d) — click to unmark"
                            : "Mark as Finished/Done column (collapses cards & auto-archives in 7 days)"
                        }
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] border text-[10px] font-extrabold transition ${
                          col.is_done_column
                            ? "border-[var(--border)] bg-[var(--success)] text-black"
                            : "border-transparent text-[var(--muted)] hover:text-[var(--fg)] hover:border-[var(--border)] hover:bg-[var(--surface-2)]"
                        }`}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {col.is_done_column && <span>Done</span>}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteColumn(col.id)}
                        title="Delete column"
                        className="p-1 rounded-[4px] border border-transparent hover:border-[var(--border)] text-[var(--muted)] hover:text-[var(--danger)] hover:bg-[var(--surface-2)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              >
                {/* Column Cards Body */}
                <div className="p-3 space-y-2.5">
                  {isSavingCol ? (
                    <div className="rounded-[var(--radius-base)] border-2 border-dashed border-[var(--border)] bg-[var(--surface)] p-3 space-y-2 animate-pulse">
                      <div className="flex items-center gap-1.5 text-[11px] text-[var(--primary)] font-bold">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        Saving column...
                      </div>
                      <div className="h-10 rounded-[var(--radius-base)] bg-[var(--surface-2)]" />
                    </div>
                  ) : (
                    <>
                      {renderZoneCardList(zoneId, colCards, col, null)}
                      {renderInlineAdder(zoneId, col.id, null)}
                    </>
                  )}
                </div>
              </SortableClassicColumn>
            );
          })}
        </SortableContext>

        {/* Add Column Card */}
        <div className="w-76 shrink-0">
          {addingCol ? (
            <form onSubmit={submitNewColumn} className="nb-card p-3 space-y-3">
              <input
                type="text"
                autoFocus
                required
                value={newColName}
                onChange={(e) => {
                  const val = e.target.value;
                  setNewColName(val);
                  if (!newColDoneTouched) {
                    setNewColDone(DONE_NAME_RE.test(val.trim()));
                  }
                }}
                placeholder="Column name (e.g., Insta Reels)"
                className="nb-input w-full px-3 py-2 text-xs"
              />
              <div className="flex items-center gap-2">
                {COLUMN_COLORS.map((clr) => (
                  <button
                    key={clr}
                    type="button"
                    onClick={() => setNewColColor(clr)}
                    aria-label={`Color ${clr}`}
                    className={`h-5 w-5 rounded-[4px] border-2 border-[var(--border)] ${
                      COLOR_DOT[clr]
                    } ${
                      newColColor === clr
                        ? "ring-2 ring-[var(--fg)] ring-offset-2 ring-offset-[var(--surface)]"
                        : "opacity-80 hover:opacity-100"
                    }`}
                  />
                ))}
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-[var(--fg)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={newColDone}
                  onChange={(e) => {
                    setNewColDoneTouched(true);
                    setNewColDone(e.target.checked);
                  }}
                  className="h-4 w-4 accent-[var(--primary)]"
                />
                Mark as completed/published column
              </label>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAddingCol(false)}
                  className="nb-btn-sm px-2.5 py-1 bg-[var(--surface-2)] text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="nb-btn-sm px-3 py-1 bg-[var(--primary)] text-[var(--primary-fg)] text-xs"
                >
                  Add Column
                </button>
              </div>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setAddingCol(true)}
              className="nb-btn-lift w-full border-2 border-dashed border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 text-xs font-extrabold uppercase tracking-wider text-[var(--muted)] hover:text-[var(--fg)] flex items-center justify-center gap-1.5"
            >
              <Plus className="h-4 w-4" /> Add Column
            </button>
          )}
        </div>
      </div>

      <DragOverlay>
        {activeCard ? (
          <div className="w-80 rotate-[1.5deg] opacity-95">
            <CardSummary
              card={activeCard}
              showImagePreview={showCardPreviews}
              onOpenCard={() => {}}
            />
          </div>
        ) : activeColumn ? (
          renderColumnDragOverlay(activeColumn)
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
