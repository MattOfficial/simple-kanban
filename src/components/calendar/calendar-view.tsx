"use client";

import React, { useMemo, useState } from "react";
import {
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  GripVertical,
  Plus,
} from "lucide-react";
import { updateCardAction } from "@/app/actions/board-actions";
import { useToast } from "@/components/ui/toast";
import { isCardFinished } from "@/lib/finished-tickets";
import { getCardTintStyle } from "@/lib/member-colors";
import { formatScheduledBadge, toLocalDateKey } from "@/lib/utils";
import type { CardFull, Column } from "@/types/database";

interface CalendarViewProps {
  groupId: string;
  boardId?: string;
  icsToken?: string;
  cards: CardFull[];
  columns: Column[];
  onOpenCard: (cardId: string) => void;
  onRefresh: () => void;
  onCardUpdated?: (updated: CardFull) => void;
}

function getMonthDaysGrid(year: number, month: number): Date[] {
  const firstDay = new Date(year, month, 1);
  const startDayOfWeek = (firstDay.getDay() + 6) % 7; // Monday = 0
  const start = new Date(year, month, 1 - startDayOfWeek);
  const days: Date[] = [];
  for (let i = 0; i < 42; i++) {
    days.push(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  }
  return days;
}

function dateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

function buildScheduledIso(card: CardFull, targetDateKey: string): string {
  if (card.has_specific_time && card.scheduled_at) {
    const prev = new Date(card.scheduled_at);
    if (!Number.isNaN(prev.getTime())) {
      const hh = String(prev.getHours()).padStart(2, "0");
      const mm = String(prev.getMinutes()).padStart(2, "0");
      return new Date(`${targetDateKey}T${hh}:${mm}:00`).toISOString();
    }
  }
  return new Date(`${targetDateKey}T12:00:00`).toISOString();
}

export function CalendarView({
  groupId,
  boardId,
  icsToken,
  cards,
  columns,
  onOpenCard,
  onRefresh,
  onCardUpdated,
}: CalendarViewProps) {
  const { showToast } = useToast();
  const [cursor, setCursor] = useState(() => new Date());
  const [selectedDayKey, setSelectedDayKey] = useState(() => dateKey(new Date()));
  const [schedulePickerCard, setSchedulePickerCard] = useState<CardFull | null>(null);
  const [dragCardId, setDragCardId] = useState<string | null>(null);
  const [dragOverDayKey, setDragOverDayKey] = useState<string | null>(null);
  const [dragOverUnscheduled, setDragOverUnscheduled] = useState(false);

  const columnMap = useMemo(() => new Map(columns.map((c) => [c.id, c])), [columns]);

  const monthDays = useMemo(
    () => getMonthDaysGrid(cursor.getFullYear(), cursor.getMonth()),
    [cursor]
  );

  // 7-day strip centered around selectedDayKey for mobile
  const weekDays = useMemo(() => {
    const [y, m, d] = selectedDayKey.split("-").map(Number);
    const base = new Date(y, (m || 1) - 1, d || 1);
    const mondayOffset = (base.getDay() + 6) % 7;
    const monday = new Date(base.getFullYear(), base.getMonth(), base.getDate() - mondayOffset);
    return Array.from({ length: 7 }, (_, i) => {
      return new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
    });
  }, [selectedDayKey]);

  const cardsByDay = useMemo(() => {
    const map = new Map<string, CardFull[]>();
    for (const c of cards) {
      const k = toLocalDateKey(c.scheduled_at);
      if (!k) continue;
      const list = map.get(k) ?? [];
      list.push(c);
      map.set(k, list);
    }
    return map;
  }, [cards]);

  const unscheduledCards = useMemo(
    () => cards.filter((c) => !c.scheduled_at && !isCardFinished(c, columnMap.get(c.column_id))),
    [cards, columnMap]
  );

  async function scheduleCardOnDate(card: CardFull, targetDateKey: string) {
    const iso = buildScheduledIso(card, targetDateKey);
    const optimistic: CardFull = { ...card, scheduled_at: iso };
    onCardUpdated?.(optimistic);

    try {
      const updated = await updateCardAction(groupId, boardId || card.board_id, card.id, {
        scheduledAt: iso,
        hasSpecificTime: card.has_specific_time,
      });
      showToast(`Scheduled "${card.title}" on ${targetDateKey}`);
      if (onCardUpdated) {
        onCardUpdated(updated);
      } else {
        onRefresh();
      }
    } catch (err) {
      onCardUpdated?.(card);
      showToast(err instanceof Error ? err.message : "Failed to schedule card", "error");
    }
  }

  async function unscheduleCard(card: CardFull) {
    if (!card.scheduled_at) return;
    const optimistic: CardFull = { ...card, scheduled_at: null, has_specific_time: false };
    onCardUpdated?.(optimistic);

    try {
      const updated = await updateCardAction(groupId, boardId || card.board_id, card.id, {
        scheduledAt: null,
        hasSpecificTime: false,
      });
      showToast(`Moved "${card.title}" to unscheduled backlog`);
      if (onCardUpdated) {
        onCardUpdated(updated);
      } else {
        onRefresh();
      }
    } catch (err) {
      onCardUpdated?.(card);
      showToast(err instanceof Error ? err.message : "Failed to unschedule card", "error");
    }
  }

  function handleCardDragStart(e: React.DragEvent, cardId: string) {
    e.dataTransfer.setData("text/plain", cardId);
    e.dataTransfer.effectAllowed = "move";
    setDragCardId(cardId);
  }

  function handleCardDragEnd() {
    setDragCardId(null);
    setDragOverDayKey(null);
    setDragOverUnscheduled(false);
  }

  async function handleCopyIcs() {
    if (!icsToken) return;
    const url = `${window.location.origin}/api/calendar/${icsToken}`;
    await navigator.clipboard.writeText(url);
    showToast("Copied .ics Calendar feed URL!");
  }

  const monthLabel = cursor.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const todayKey = dateKey(new Date());

  return (
    <div className="space-y-4">
      {/* Calendar Header */}
      <div className="nb-card p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              setCursor((c) => new Date(c.getFullYear(), c.getMonth() - 1, 1))
            }
            aria-label="Previous month"
            className="nb-btn-sm p-1.5 bg-[var(--surface-2)]"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <h2 className="font-display text-sm sm:text-base font-extrabold min-w-[150px] text-center">
            {monthLabel}
          </h2>
          <button
            type="button"
            onClick={() =>
              setCursor((c) => new Date(c.getFullYear(), c.getMonth() + 1, 1))
            }
            aria-label="Next month"
            className="nb-btn-sm p-1.5 bg-[var(--surface-2)]"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              const now = new Date();
              setCursor(now);
              setSelectedDayKey(dateKey(now));
            }}
            className="nb-btn-sm px-3 py-1.5 bg-[var(--surface-2)] text-xs"
          >
            Today
          </button>
        </div>

        {icsToken && (
          <button
            type="button"
            onClick={() => void handleCopyIcs()}
            className="nb-btn-sm inline-flex items-center gap-1.5 bg-[var(--surface-2)] px-3 py-1.5 text-xs"
          >
            <Copy className="h-3.5 w-3.5" /> Copy .ics Feed
          </button>
        )}
      </div>

      {/* Desktop Month Grid + Unscheduled Backlog Sidebar */}
      <div className="hidden md:grid grid-cols-[1fr_280px] gap-4 items-start">
        <div className="nb-card overflow-hidden">
          <div className="grid grid-cols-7 border-b-2 border-[var(--border)] bg-[var(--surface-2)] text-center text-[11px] font-extrabold uppercase tracking-wider text-[var(--fg)] py-2.5">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
              <div key={d}>{d}</div>
            ))}
          </div>

          <div className="grid grid-cols-7">
            {monthDays.map((day) => {
              const k = dateKey(day);
              const inMonth = day.getMonth() === cursor.getMonth();
              const dayCards = cardsByDay.get(k) ?? [];
              const isToday = k === todayKey;
              const isDropTarget = dragOverDayKey === k;

              return (
                <div
                  key={k}
                  onDragEnter={(e) => {
                    e.preventDefault();
                    setDragOverDayKey(k);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (dragOverDayKey !== k) setDragOverDayKey(k);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                      setDragOverDayKey((prev) => (prev === k ? null : prev));
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const droppedId = e.dataTransfer.getData("text/plain") || dragCardId;
                    handleCardDragEnd();
                    if (!droppedId) return;
                    const found = cards.find((c) => c.id === droppedId);
                    if (found) void scheduleCardOnDate(found, k);
                  }}
                  className={`min-h-[122px] border-b border-r border-[var(--border-subtle)] p-1.5 space-y-1.5 transition ${
                    isDropTarget
                      ? "bg-[var(--primary-soft)] ring-2 ring-inset ring-[var(--primary)]"
                      : inMonth
                      ? "bg-[var(--surface)]"
                      : "bg-[var(--surface-2)]/65 opacity-60"
                  }`}
                >
                  <div className="flex items-center justify-between px-0.5">
                    <span
                      className={`font-mono text-xs font-extrabold px-1.5 py-0.5 rounded-[4px] ${
                        isToday
                          ? "bg-[var(--primary)] text-[var(--primary-fg)] border-2 border-[var(--border)] shadow-[1px_1px_0_0_var(--shadow-color)]"
                          : ""
                      }`}
                    >
                      {day.getDate()}
                    </span>
                  </div>

                  <div className="space-y-1">
                    {dayCards.map((c) => {
                      const col = columnMap.get(c.column_id);
                      const tint = getCardTintStyle(c.assignees, "compact");
                      const finished = isCardFinished(c, col);
                      return (
                        <div
                          key={c.id}
                          draggable
                          onDragStart={(e) => handleCardDragStart(e, c.id)}
                          onDragEnd={handleCardDragEnd}
                          onClick={() => onOpenCard(c.id)}
                          style={tint}
                          className={`cursor-grab active:cursor-grabbing select-none rounded-[4px] border-2 border-[var(--border)] bg-[var(--surface-2)] p-1.5 text-[11px] shadow-[1px_1px_0_0_var(--shadow-color)] hover:-translate-x-[1px] hover:-translate-y-[1px] space-y-0.5 transition ${
                            dragCardId === c.id ? "opacity-45" : finished ? "opacity-75" : ""
                          }`}
                        >
                          <div className="font-bold truncate flex items-center gap-1">
                            {finished && (
                              <CheckCircle2 className="h-3 w-3 text-[var(--success)] shrink-0" />
                            )}
                            <span className="truncate">{c.title}</span>
                          </div>
                          <div className="flex items-center justify-between text-[10px] font-semibold text-[var(--muted)]">
                            <span className="truncate">{col?.name}</span>
                            {c.has_specific_time && c.scheduled_at && (
                              <span className="font-mono">
                                {new Date(c.scheduled_at).toLocaleTimeString("en-US", {
                                  hour: "numeric",
                                  minute: "2-digit",
                                })}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Unscheduled Backlog Drawer */}
        <aside
          onDragEnter={(e) => {
            e.preventDefault();
            setDragOverUnscheduled(true);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            if (!dragOverUnscheduled) setDragOverUnscheduled(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              setDragOverUnscheduled(false);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            const droppedId = e.dataTransfer.getData("text/plain") || dragCardId;
            handleCardDragEnd();
            if (!droppedId) return;
            const found = cards.find((c) => c.id === droppedId);
            if (found && found.scheduled_at) void unscheduleCard(found);
          }}
          className={`nb-card p-3 space-y-3 transition ${
            dragOverUnscheduled ? "bg-[var(--primary-soft)] ring-2 ring-[var(--primary)]" : ""
          }`}
        >
          <div className="pb-2 border-b-2 border-[var(--border)]">
            <h3 className="font-display text-xs font-extrabold uppercase tracking-wider">
              Unscheduled ({unscheduledCards.length})
            </h3>
            <p className="text-[11px] font-medium text-[var(--muted)] mt-0.5">
              Drag any ticket onto a day cell, or click Schedule.
            </p>
          </div>
          <div className="space-y-2.5 max-h-[600px] overflow-y-auto pr-0.5">
            {unscheduledCards.length === 0 ? (
              <div className="text-xs font-bold text-[var(--muted)] py-4 text-center">
                All tickets are scheduled!
              </div>
            ) : (
              unscheduledCards.map((c) => {
                const col = columnMap.get(c.column_id);
                const tint = getCardTintStyle(c.assignees, "compact");
                return (
                  <div
                    key={c.id}
                    draggable
                    onDragStart={(e) => handleCardDragStart(e, c.id)}
                    onDragEnd={handleCardDragEnd}
                    onClick={() => onOpenCard(c.id)}
                    style={tint}
                    className={`nb-card-sm cursor-grab active:cursor-grabbing select-none p-2.5 space-y-1.5 hover:-translate-x-[1px] hover:-translate-y-[1px] transition ${
                      dragCardId === c.id ? "opacity-45" : ""
                    }`}
                  >
                    <div className="flex items-start gap-1.5">
                      <GripVertical className="h-3.5 w-3.5 text-[var(--muted)] shrink-0 mt-0.5" />
                      <span className="text-left text-xs font-bold block flex-1">
                        {c.title}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] pl-5">
                      <span className="font-medium text-[var(--muted)]">
                        {col?.name ?? "Unassigned"}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSchedulePickerCard(c);
                        }}
                        className="nb-btn-sm bg-[var(--primary)] text-[var(--primary-fg)] px-2 py-0.5 text-[10px]"
                      >
                        Schedule
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      </div>

      {/* Mobile 7-Day Strip + Vertical Day Agenda */}
      <div className="md:hidden space-y-3">
        <div className="nb-card grid grid-cols-7 gap-1 p-2">
          {weekDays.map((day) => {
            const k = dateKey(day);
            const active = k === selectedDayKey;
            const count = (cardsByDay.get(k) ?? []).length;
            return (
              <button
                key={k}
                type="button"
                onClick={() => setSelectedDayKey(k)}
                className={`rounded-[var(--radius-base)] py-2 text-center text-xs border-2 transition ${
                  active
                    ? "border-[var(--border)] bg-[var(--primary)] text-[var(--primary-fg)] font-extrabold shadow-[var(--shadow-sm)]"
                    : "border-transparent hover:border-[var(--border)] hover:bg-[var(--surface-2)] font-bold"
                }`}
              >
                <div className="text-[10px] opacity-80">
                  {day.toLocaleDateString("en-US", { weekday: "narrow" })}
                </div>
                <div className="font-mono text-sm">{day.getDate()}</div>
                <div className="text-[10px] h-3 leading-none">
                  {count > 0 ? "•".repeat(Math.min(count, 3)) : ""}
                </div>
              </button>
            );
          })}
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <span className="font-mono text-xs font-extrabold uppercase text-[var(--muted)]">
              Agenda · {selectedDayKey}
            </span>
          </div>

          {(cardsByDay.get(selectedDayKey) ?? []).length === 0 ? (
            <div className="rounded-[var(--radius-base)] border-2 border-dashed border-[var(--border)] bg-[var(--surface)]/70 p-6 text-center text-xs font-bold text-[var(--muted)]">
              No posts scheduled for this day.
            </div>
          ) : (
            (cardsByDay.get(selectedDayKey) ?? []).map((c) => {
              const col = columnMap.get(c.column_id);
              const tint = getCardTintStyle(c.assignees, "compact");
              const finished = isCardFinished(c, col);
              return (
                <div
                  key={c.id}
                  onClick={() => onOpenCard(c.id)}
                  style={tint}
                  className={`nb-card-sm p-3 space-y-1.5 ${finished ? "opacity-75" : ""}`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono font-extrabold text-[var(--primary)]">
                      {formatScheduledBadge(c.scheduled_at, c.has_specific_time)}
                    </span>
                    <span className="font-bold text-[var(--muted)]">{col?.name}</span>
                  </div>
                  <div className="font-display text-sm font-extrabold flex items-center gap-1.5">
                    {finished && (
                      <CheckCircle2 className="h-3.5 w-3.5 text-[var(--success)] shrink-0" />
                    )}
                    <span className="truncate">{c.title}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[var(--muted)]">
                      {c.assignees.map((a) => a.display_name).join(", ") || "Unassigned"}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSchedulePickerCard(c);
                      }}
                      className="nb-btn-sm inline-flex items-center gap-1 bg-[var(--surface-2)] px-2 py-0.5 text-[11px]"
                    >
                      <CalendarIcon className="h-3 w-3" /> Reschedule
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {unscheduledCards.length > 0 && (
          <div className="space-y-2 pt-2">
            <div className="text-xs font-extrabold uppercase tracking-wider text-[var(--muted)] px-1">
              Unscheduled Backlog ({unscheduledCards.length})
            </div>
            {unscheduledCards.slice(0, 8).map((c) => (
              <div
                key={c.id}
                style={getCardTintStyle(c.assignees, "compact")}
                className="nb-card-sm p-3 flex items-center justify-between gap-2"
              >
                <button
                  type="button"
                  onClick={() => onOpenCard(c.id)}
                  className="text-left text-xs font-bold truncate flex-1"
                >
                  {c.title}
                </button>
                <button
                  type="button"
                  onClick={() => setSchedulePickerCard(c)}
                  className="nb-btn-sm shrink-0 inline-flex items-center gap-1 bg-[var(--primary)] text-[var(--primary-fg)] px-2.5 py-1 text-xs"
                >
                  <Plus className="h-3 w-3" /> Pick Date
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Quick Date Picker Modal */}
      {schedulePickerCard && (
        <div
          className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
          onClick={() => setSchedulePickerCard(null)}
        >
          <div
            className="nb-panel w-full max-w-xs p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="font-display text-sm font-extrabold truncate">
              Schedule: {schedulePickerCard.title}
            </div>
            <input
              type="date"
              defaultValue={selectedDayKey}
              onChange={async (e) => {
                if (!e.target.value) return;
                const targetCard = schedulePickerCard;
                setSchedulePickerCard(null);
                await scheduleCardOnDate(targetCard, e.target.value);
              }}
              className="nb-input w-full px-3 py-2 text-sm"
            />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setSchedulePickerCard(null)}
                className="nb-btn-sm px-3 py-1.5 bg-[var(--surface-2)] text-xs"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
