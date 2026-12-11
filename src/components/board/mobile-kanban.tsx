"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import {
  Archive,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Layers,
  LayoutTemplate,
  Loader2,
  Plus,
  X,
} from "lucide-react";
import { getBoardMoveTargetsAction } from "@/app/actions/board-actions";
import { isCardFinished } from "@/lib/finished-tickets";
import { CardSummary } from "./card-summary";
import type { Board, CardFull, Column, Swimlane } from "@/types/database";

interface MobileKanbanProps {
  groupId: string;
  boardId: string;
  boards?: Board[];
  columns: Column[];
  swimlanes: Swimlane[];
  cards: CardFull[];
  templateCount?: number;
  showCardPreviews?: boolean;
  onOpenCard: (cardId: string) => void;
  onMoveCard: (
    cardId: string,
    target: { boardId?: string; columnId?: string; swimlaneId?: string | null }
  ) => Promise<void>;
  onQuickAddCard: (columnId: string, swimlaneId: string | null, title: string) => Promise<void>;
  onOpenTemplates?: () => void;
  onToggleColumnDone?: (columnId: string, nextDone: boolean) => Promise<void>;
  onToggleCardFinished?: (card: CardFull, nextFinished: boolean) => Promise<void>;
  onArchiveFinishedColumn?: (columnId: string) => Promise<void>;
}

export function MobileKanban({
  groupId,
  boardId,
  boards = [],
  columns,
  swimlanes,
  cards,
  templateCount = 0,
  showCardPreviews = true,
  onOpenCard,
  onMoveCard,
  onQuickAddCard,
  onOpenTemplates,
  onToggleColumnDone,
  onToggleCardFinished,
  onArchiveFinishedColumn,
}: MobileKanbanProps) {
  const [selectedColumnId, setSelectedColumnId] = useState<string>(columns[0]?.id ?? "");
  const [stackAll, setStackAll] = useState(false);
  const [foldedSections, setFoldedSections] = useState<Record<string, boolean>>({});
  const [movingCard, setMovingCard] = useState<CardFull | null>(null);
  const [targetBoardId, setTargetBoardId] = useState<string>(boardId);
  const [targetBoardCols, setTargetBoardCols] = useState<Column[]>(columns);
  const [targetBoardLanes, setTargetBoardLanes] = useState<Swimlane[]>(swimlanes);
  const [loadingTargets, setLoadingTargets] = useState(false);
  const [quickTitle, setQuickTitle] = useState("");
  const [addingHere, setAddingHere] = useState(false);
  const [busy, setBusy] = useState(false);
  const lockRef = useRef(false);

  function openMoveSheet(card: CardFull) {
    setTargetBoardId(boardId);
    setTargetBoardCols(columns);
    setTargetBoardLanes(swimlanes);
    setMovingCard(card);
  }

  async function handleSelectTargetBoard(nextBoardId: string) {
    setTargetBoardId(nextBoardId);
    if (nextBoardId === boardId) {
      setTargetBoardCols(columns);
      setTargetBoardLanes(swimlanes);
      return;
    }
    setLoadingTargets(true);
    try {
      const res = await getBoardMoveTargetsAction(groupId, nextBoardId);
      setTargetBoardCols(res.columns as Column[]);
      setTargetBoardLanes(res.swimlanes as Swimlane[]);
    } finally {
      setLoadingTargets(false);
    }
  }

  const activeColId =
    columns.find((c) => c.id === selectedColumnId)?.id ?? columns[0]?.id ?? "";

  const columnMap = new Map(columns.map((c) => [c.id, c]));
  const swimlaneMap = new Map(swimlanes.map((s) => [s.id, s]));
  const activeCol = columnMap.get(activeColId);

  const visibleCards = cards.filter((c) => c.column_id === activeColId);
  const activeVisibleCards = visibleCards.filter((c) => !isCardFinished(c, activeCol));
  const finishedVisibleCards = visibleCards.filter((c) => isCardFinished(c, activeCol));

  function toggleSection(key: string) {
    setFoldedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  async function handleQuickCreate(e: React.FormEvent) {
    e.preventDefault();
    const title = quickTitle.trim();
    if (!activeColId || !title || lockRef.current) return;
    lockRef.current = true;
    setBusy(true);
    setQuickTitle("");
    setAddingHere(false);
    try {
      await onQuickAddCard(activeColId, null, title);
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  }

  async function handleMobileMove(
    cardId: string,
    target: { boardId?: string; columnId?: string; swimlaneId?: string | null }
  ) {
    if (lockRef.current) return;
    lockRef.current = true;
    setMovingCard(null);
    try {
      await onMoveCard(cardId, target);
    } finally {
      lockRef.current = false;
    }
  }

  return (
    <div className="space-y-3">
      {/* Mode Toggle + Column Pill Bar (NO horizontal board scrolling!) */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto hide-scrollbar flex-1 py-1 px-0.5">
          {!stackAll &&
            columns.map((col) => {
              const count = cards.filter((c) => c.column_id === col.id).length;
              const active = col.id === activeColId;
              return (
                <button
                  key={col.id}
                  type="button"
                  onClick={() => setSelectedColumnId(col.id)}
                  className={`px-3 py-1.5 rounded-[var(--radius-base)] text-xs font-extrabold whitespace-nowrap border-2 border-[var(--border)] transition ${
                    active
                      ? "bg-[var(--primary)] text-[var(--primary-fg)] shadow-[var(--shadow-sm)]"
                      : "bg-[var(--surface)] text-[var(--fg)]"
                  }`}
                >
                  {col.is_done_column ? "✓ " : ""}
                  {col.name}{" "}
                  <span className="font-mono text-[11px] opacity-80">({count})</span>
                </button>
              );
            })}
          {stackAll && (
            <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--muted)] px-1">
              All Columns (Stack)
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setStackAll((s) => !s)}
          className="nb-btn-sm shrink-0 inline-flex items-center gap-1 bg-[var(--surface)] px-2.5 py-1.5 text-xs"
        >
          <Layers className="h-3.5 w-3.5" />
          <span>{stackAll ? "Tabs" : "Stack"}</span>
        </button>
      </div>

      {/* Active Column Done-Status / Archive Bar */}
      {!stackAll && activeCol && (onToggleColumnDone || finishedVisibleCards.length > 0) && (
        <div className="nb-card-sm flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[11px]">
          {onToggleColumnDone ? (
            <button
              type="button"
              onClick={() => void onToggleColumnDone(activeCol.id, !activeCol.is_done_column)}
              className={`inline-flex items-center gap-1 font-extrabold ${
                activeCol.is_done_column ? "text-[var(--success)]" : "text-[var(--muted)]"
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {activeCol.is_done_column ? "Done column (auto-archives in 7d)" : "Mark as Done column"}
            </button>
          ) : (
            <span className="font-bold text-[var(--muted)]">
              {activeCol.is_done_column ? "Done column" : activeCol.name}
            </span>
          )}

          <div className="flex items-center gap-2">
            {finishedVisibleCards.length > 0 && onArchiveFinishedColumn && (
              <button
                type="button"
                onClick={() => void onArchiveFinishedColumn(activeCol.id)}
                className="nb-btn-sm inline-flex items-center gap-1 bg-[var(--surface-2)] px-2 py-0.5 text-[11px]"
              >
                <Archive className="h-3 w-3" /> Archive ({finishedVisibleCards.length})
              </button>
            )}
            <Link
              href={`/archive?group=${groupId}&board=${boardId}`}
              className="text-[var(--primary)] font-extrabold hover:underline"
            >
              View Archive
            </Link>
          </div>
        </div>
      )}

      {/* Single-Column Focus Feed OR Vertical Stack */}
      {!stackAll ? (
        <div className="space-y-3">
          {visibleCards.length === 0 ? (
            <div className="rounded-[var(--radius-base)] border-2 border-dashed border-[var(--border)] bg-[var(--surface)]/70 p-8 text-center text-xs font-bold text-[var(--muted)]">
              No tickets in {columnMap.get(activeColId)?.name ?? "this column"}.
            </div>
          ) : (
            <>
              {activeVisibleCards.map((card) => (
                <CardSummary
                  key={card.id}
                  card={card}
                  column={activeCol}
                  swimlane={card.swimlane_id ? swimlaneMap.get(card.swimlane_id) : null}
                  isMobile
                  isFinished={false}
                  showImagePreview={showCardPreviews}
                  onOpenCard={onOpenCard}
                  onOpenMobileMove={openMoveSheet}
                  onToggleFinished={
                    onToggleCardFinished
                      ? (c, next) => void onToggleCardFinished(c, next)
                      : undefined
                  }
                />
              ))}

              {finishedVisibleCards.length > 0 && (
                <div className="space-y-2">
                  {(!activeCol?.is_done_column || foldedSections[`focus:${activeColId}`]) && (
                    <button
                      type="button"
                      onClick={() => toggleSection(`focus:${activeColId}`)}
                      className="w-full flex items-center justify-between rounded-[var(--radius-base)] border-2 border-dashed border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-bold text-[var(--fg)]"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        {foldedSections[`focus:${activeColId}`] ? (
                          <ChevronRight className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                        <CheckCircle2 className="h-3.5 w-3.5 text-[var(--success)]" />
                        <span>{finishedVisibleCards.length} finished ticket(s)</span>
                      </span>
                      <span className="font-mono text-[11px] uppercase">
                        {foldedSections[`focus:${activeColId}`] ? "Show" : "Hide"}
                      </span>
                    </button>
                  )}

                  {!foldedSections[`focus:${activeColId}`] &&
                    finishedVisibleCards.map((card) => (
                      <CardSummary
                        key={card.id}
                        card={card}
                        column={activeCol}
                        swimlane={card.swimlane_id ? swimlaneMap.get(card.swimlane_id) : null}
                        isMobile
                        isFinished
                        showImagePreview={showCardPreviews}
                        onOpenCard={onOpenCard}
                        onOpenMobileMove={openMoveSheet}
                        onToggleFinished={
                          onToggleCardFinished
                            ? (c, next) => void onToggleCardFinished(c, next)
                            : undefined
                        }
                      />
                    ))}
                </div>
              )}
            </>
          )}

          {activeColId && (
            <div className="pt-1">
              {addingHere ? (
                <form onSubmit={handleQuickCreate} className="nb-card p-3 space-y-2.5">
                  <input
                    type="text"
                    autoFocus
                    value={quickTitle}
                    onChange={(e) => setQuickTitle(e.target.value)}
                    placeholder={`New ticket in ${columnMap.get(activeColId)?.name}...`}
                    className="nb-input w-full px-3 py-2 text-sm"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setAddingHere(false)}
                      className="nb-btn-sm px-3 py-1.5 bg-[var(--surface-2)] text-xs"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="nb-btn-sm px-3.5 py-1.5 bg-[var(--primary)] text-[var(--primary-fg)] text-xs disabled:opacity-50"
                    >
                      {busy ? "Adding..." : "Add Ticket"}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAddingHere(true)}
                    className="flex-1 rounded-[var(--radius-base)] border-2 border-dashed border-[var(--border)] bg-[var(--surface)] py-2.5 text-xs font-extrabold text-[var(--fg)] flex items-center justify-center gap-1.5"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Ticket to{" "}
                    {columnMap.get(activeColId)?.name}
                  </button>
                  {onOpenTemplates && (
                    <button
                      type="button"
                      onClick={onOpenTemplates}
                      className="nb-btn-sm bg-[var(--surface-2)] px-3 py-2.5 text-xs flex items-center gap-1.5 shrink-0"
                      title="Templates"
                    >
                      <LayoutTemplate className="h-3.5 w-3.5 text-[var(--primary)]" />
                      {templateCount > 0 ? `(${templateCount})` : "Tpl"}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {columns.map((col) => {
            const colCards = cards.filter((c) => c.column_id === col.id);
            const activeColCards = colCards.filter((c) => !isCardFinished(c, col));
            const finishedColCards = colCards.filter((c) => isCardFinished(c, col));
            const stackFoldKey = `stack:${col.id}`;
            const isFolded = Boolean(foldedSections[stackFoldKey]);

            return (
              <section key={col.id} className="space-y-2.5">
                <div className="flex items-center justify-between px-1 pb-1 border-b-2 border-[var(--border)]">
                  <div className="font-display text-xs font-extrabold uppercase tracking-wide flex items-center gap-1.5">
                    {col.is_done_column && (
                      <CheckCircle2 className="h-3.5 w-3.5 text-[var(--success)]" />
                    )}
                    <span>
                      {col.name}{" "}
                      <span className="font-mono text-[var(--muted)]">({colCards.length})</span>
                    </span>
                  </div>
                  {finishedColCards.length > 0 && (
                    <button
                      type="button"
                      onClick={() => toggleSection(stackFoldKey)}
                      className="text-[11px] font-bold text-[var(--primary)] hover:underline"
                    >
                      {isFolded
                        ? `Show ${finishedColCards.length} finished`
                        : `Hide ${finishedColCards.length} finished`}
                    </button>
                  )}
                </div>
                {colCards.length === 0 ? (
                  <div className="rounded-[var(--radius-base)] border-2 border-dashed border-[var(--border)] bg-[var(--surface)]/60 p-4 text-center text-xs font-bold text-[var(--muted)]">
                    Empty
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {activeColCards.map((card) => (
                      <CardSummary
                        key={card.id}
                        card={card}
                        column={col}
                        swimlane={card.swimlane_id ? swimlaneMap.get(card.swimlane_id) : null}
                        isMobile
                        isFinished={false}
                        showImagePreview={showCardPreviews}
                        onOpenCard={onOpenCard}
                        onOpenMobileMove={openMoveSheet}
                      />
                    ))}
                    {!isFolded &&
                      finishedColCards.map((card) => (
                        <CardSummary
                          key={card.id}
                          card={card}
                          column={col}
                          swimlane={card.swimlane_id ? swimlaneMap.get(card.swimlane_id) : null}
                          isMobile
                          isFinished
                          showImagePreview={showCardPreviews}
                          onOpenCard={onOpenCard}
                          onOpenMobileMove={openMoveSheet}
                        />
                      ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Thumb-Friendly Quick-Move Bottom Sheet */}
      {movingCard && (
        <div
          className="fixed inset-0 z-50 bg-black/65 flex items-end"
          onClick={() => setMovingCard(null)}
        >
          <div
            className="w-full rounded-t-xl border-t-2 border-x-2 border-[var(--border)] bg-[var(--surface)] p-4 pb-safe space-y-4 max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 border-b-2 border-[var(--border)]">
              <div className="min-w-0">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--muted)]">
                  Quick Move Ticket
                </div>
                <div className="font-display text-sm font-extrabold truncate">
                  {movingCard.title}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMovingCard(null)}
                className="nb-btn-sm p-1.5 bg-[var(--surface-2)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {boards.length > 1 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--muted)]">
                  Board
                </div>
                <select
                  value={targetBoardId}
                  onChange={(e) => void handleSelectTargetBoard(e.target.value)}
                  className="nb-input w-full px-3 py-2 text-xs font-bold"
                >
                  {boards.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--muted)]">
                Column
              </div>
              {loadingTargets ? (
                <div className="flex items-center gap-1.5 py-2 text-xs font-medium text-[var(--muted)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--primary)]" />
                  Loading columns...
                </div>
              ) : targetBoardCols.length === 0 ? (
                <div className="text-xs font-bold text-[var(--warning)] py-1">
                  Target board has no columns yet.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2">
                  {targetBoardCols.map((col) => {
                    const isCurrent = targetBoardId === boardId && movingCard.column_id === col.id;
                    return (
                      <button
                        key={col.id}
                        type="button"
                        onClick={() =>
                          void handleMobileMove(movingCard.id, {
                            ...(targetBoardId !== boardId ? { boardId: targetBoardId } : {}),
                            columnId: col.id,
                          })
                        }
                        className={`nb-btn-sm w-full px-3.5 py-2.5 text-xs flex items-center justify-between ${
                          isCurrent
                            ? "bg-[var(--primary)] text-[var(--primary-fg)]"
                            : "bg-[var(--surface-2)] text-[var(--fg)]"
                        }`}
                      >
                        <span>{col.name}</span>
                        {isCurrent && <Check className="h-4 w-4" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {targetBoardId === boardId && targetBoardLanes.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--muted)]">
                  Swimlane
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void handleMobileMove(movingCard.id, { swimlaneId: null })}
                    className={`nb-btn-sm px-3 py-2 text-xs ${
                      movingCard.swimlane_id === null
                        ? "bg-[var(--primary)] text-[var(--primary-fg)]"
                        : "bg-[var(--surface-2)] text-[var(--fg)]"
                    }`}
                  >
                    None
                  </button>
                  {targetBoardLanes.map((lane) => (
                    <button
                      key={lane.id}
                      type="button"
                      onClick={() => void handleMobileMove(movingCard.id, { swimlaneId: lane.id })}
                      className={`nb-btn-sm px-3 py-2 text-xs truncate ${
                        movingCard.swimlane_id === lane.id
                          ? "bg-[var(--primary)] text-[var(--primary-fg)]"
                          : "bg-[var(--surface-2)] text-[var(--fg)]"
                      }`}
                    >
                      {lane.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
