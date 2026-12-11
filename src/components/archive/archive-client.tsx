"use client";

import React, { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Bot,
  Calendar,
  Check,
  CheckSquare,
  Copy,
  Link2,
  Loader2,
  Paperclip,
  Search,
  Trash2,
} from "lucide-react";
import {
  deleteCardPermanentlyAction,
  getCardDetailsAction,
  restoreCardAction,
} from "@/app/actions/board-actions";
import { CardDetailModal } from "@/components/card/card-detail-modal";
import { AppShell } from "@/components/navigation/app-shell";
import { useToast } from "@/components/ui/toast";
import { getCardTintStyle, getContrastTextColor, getUserCardColor } from "@/lib/member-colors";
import { resolveCardCover } from "@/lib/hosted-image";
import { formatBytes, formatScheduledBadge, getInitials } from "@/lib/utils";
import type {
  AgentIdentity,
  Board,
  CardFull,
  Category,
  Column,
  Group,
  GroupMember,
  Label,
  NotificationItem,
  Profile,
  Swimlane,
} from "@/types/database";

interface ArchiveClientProps {
  profile: Profile;
  groups: Group[];
  activeGroup: Group;
  boards: Board[];
  columns: Column[];
  swimlanes: Swimlane[];
  members: GroupMember[];
  agents: AgentIdentity[];
  labels: Label[];
  categories: Category[];
  archivedCards: CardFull[];
  notifications: NotificationItem[];
  initialBoardId?: string;
}

export function ArchiveClient({
  profile,
  groups,
  activeGroup,
  boards,
  columns,
  swimlanes,
  members,
  agents,
  labels,
  categories,
  archivedCards: initialCards,
  notifications,
  initialBoardId,
}: ArchiveClientProps) {
  const router = useRouter();
  const { showToast } = useToast();

  const [openCardId, setOpenCardId] = useState<string | null>(null);
  const [pendingCardOps, setPendingCardOps] = useState<Record<string, number>>({});
  const [hydratedCardIds, setHydratedCardIds] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [boardFilter, setBoardFilter] = useState<string>(() =>
    initialBoardId && boards.some((b) => b.id === initialBoardId) ? initialBoardId : "all"
  );
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [labelFilter, setLabelFilter] = useState("all");
  const [assigneeFilter, setAssigneeFilter] = useState("all");
  const [restoreTargets, setRestoreTargets] = useState<Record<string, string>>({});
  const [busyCardId, setBusyCardId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [cards, setCards] = useState<CardFull[]>(initialCards);
  const [prevInitialCards, setPrevInitialCards] = useState(initialCards);
  if (initialCards !== prevInitialCards) {
    setPrevInitialCards(initialCards);
    setCards((prev) => {
      const preservedById = new Map<string, CardFull>();
      for (const c of prev) {
        if (c.id === openCardId || (pendingCardOps[c.id] ?? 0) > 0) {
          preservedById.set(c.id, c);
        }
      }
      return initialCards.map((c) => preservedById.get(c.id) ?? c);
    });
  }

  const boardMap = useMemo(() => new Map(boards.map((b) => [b.id, b])), [boards]);
  const columnMap = useMemo(() => new Map(columns.map((c) => [c.id, c])), [columns]);
  const swimlaneMap = useMemo(() => new Map(swimlanes.map((s) => [s.id, s])), [swimlanes]);

  const filteredCards = useMemo(() => {
    let list = [...cards];

    if (boardFilter !== "all") {
      list = list.filter((c) => c.board_id === boardFilter);
    }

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
          c.labels.some((lb) => lb.name.toLowerCase().includes(q)) ||
          c.copy_fields.some(
            (cf) => cf.content.toLowerCase().includes(q) || cf.label.toLowerCase().includes(q)
          )
      );
    }

    return list;
  }, [cards, boardFilter, assigneeFilter, labelFilter, categoryFilter, searchQuery, profile.id]);

  const activeCard = useMemo(
    () => (openCardId ? cards.find((c) => c.id === openCardId) ?? null : null),
    [cards, openCardId]
  );

  const handlePatchCard = useCallback(
    (cardId: string, updater: (current: CardFull) => CardFull) => {
      setHydratedCardIds((prev) => ({ ...prev, [cardId]: true }));
      setCards((prev) =>
        prev.flatMap((c) => {
          if (c.id !== cardId) return [c];
          const next = updater(c);
          return !next.is_archived ? [] : [next];
        })
      );
    },
    []
  );

  const handleCardPendingChange = useCallback((cardId: string, count: number) => {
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
  }, []);

  function handleOpenCard(cardId: string) {
    setOpenCardId(cardId);
    if (!hydratedCardIds[cardId]) {
      void getCardDetailsAction(activeGroup.id, cardId)
        .then((fullCard) => {
          setHydratedCardIds((prev) => ({ ...prev, [cardId]: true }));
          const signedById = new Map(
            fullCard.attachments.map((a) => [a.id, a.signed_url ?? null])
          );
          setCards((prev) =>
            prev.map((c) => {
              if (c.id !== cardId) return c;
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
            })
          );
        })
        .catch(() => {
          // Modal still renders core metadata if attachment signing fails
        });
    }
  }

  async function handleQuickCopy(
    e: React.MouseEvent,
    key: string,
    label: string,
    text: string
  ) {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      showToast(`Copied ${label}!`);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      showToast("Clipboard permission denied", "error");
    }
  }

  async function handleRestore(card: CardFull) {
    if (busyCardId) return;
    const boardCols = columns.filter((c) => c.board_id === card.board_id);
    const chosenColId = restoreTargets[card.id] || card.column_id;
    const targetCol = boardCols.find((c) => c.id === chosenColId) ?? boardCols[0];

    setBusyCardId(card.id);
    const snapshot = cards;
    setCards((prev) => prev.filter((c) => c.id !== card.id));

    try {
      await restoreCardAction(activeGroup.id, card.id, {
        columnId: targetCol?.id,
      });
      const bName = boardMap.get(card.board_id)?.name ?? "board";
      showToast(`Restored "${card.title}" to ${bName}${targetCol ? ` · ${targetCol.name}` : ""}`);
    } catch (err) {
      setCards(snapshot);
      showToast(err instanceof Error ? err.message : "Failed to restore ticket", "error");
    } finally {
      setBusyCardId(null);
    }
  }

  async function handleDeletePermanently(card: CardFull) {
    if (busyCardId) return;
    setBusyCardId(card.id);
    setConfirmDeleteId(null);
    const snapshot = cards;
    setCards((prev) => prev.filter((c) => c.id !== card.id));

    try {
      await deleteCardPermanentlyAction(activeGroup.id, card.id);
      showToast(`Deleted "${card.title}" permanently`);
    } catch (err) {
      setCards(snapshot);
      showToast(err instanceof Error ? err.message : "Failed to delete ticket", "error");
    } finally {
      setBusyCardId(null);
    }
  }

  const backBoardId =
    boardFilter !== "all" ? boardFilter : initialBoardId || boards[0]?.id;

  return (
    <AppShell
      profile={profile}
      groups={groups}
      activeGroup={activeGroup}
      boards={boards}
      notifications={notifications}
    >
      <div className="p-3 sm:p-5 space-y-4">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <span className="h-8 w-8 rounded-[var(--radius-base)] border-2 border-[var(--border)] bg-[var(--primary)] text-[var(--primary-fg)] shadow-[var(--shadow-sm)] flex items-center justify-center shrink-0">
                <Archive className="h-4 w-4" />
              </span>
              <h1 className="font-display text-xl font-extrabold tracking-tight">
                Archived Tickets
              </h1>
              <span className="nb-badge bg-[var(--surface)] px-2.5 py-0.5 font-mono text-xs">
                {cards.length}
              </span>
            </div>
            <p className="text-xs font-medium text-[var(--muted)]">
              Finished tickets auto-archive 7 days after completion, alongside manually archived tickets.
            </p>
          </div>

          {backBoardId && (
            <Link
              href={`/boards/${backBoardId}`}
              className="nb-btn-sm inline-flex items-center gap-1.5 bg-[var(--surface)] px-3 py-2 text-xs text-[var(--fg)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Board
            </Link>
          )}
        </div>

        {/* Search & Filters */}
        <div className="nb-card p-3 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="h-3.5 w-3.5 text-[var(--muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search archived titles, notes, captions, hashtags..."
                className="nb-input w-full pl-8 pr-3 py-1.5 text-xs"
              />
            </div>

            {boards.length > 1 && (
              <select
                aria-label="Filter by board"
                value={boardFilter}
                onChange={(e) => setBoardFilter(e.target.value)}
                className="nb-input px-2.5 py-1.5 text-xs font-bold"
              >
                <option value="all">All Boards</option>
                {boards.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}

            {categories.length > 0 && (
              <select
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="nb-input px-2.5 py-1.5 text-xs font-bold"
              >
                <option value="all">All Categories</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            )}

            {labels.length > 0 && (
              <select
                aria-label="Filter by label"
                value={labelFilter}
                onChange={(e) => setLabelFilter(e.target.value)}
                className="nb-input px-2.5 py-1.5 text-xs font-bold"
              >
                <option value="all">All Labels</option>
                {labels.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            )}
          </div>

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
              All ({cards.length})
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
            {members.map((m) => (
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
            {agents.map((ag) => (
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
          </div>
        </div>

        {/* Archived Cards Grid */}
        {filteredCards.length === 0 ? (
          <div className="rounded-[var(--radius-base)] border-2 border-dashed border-[var(--border)] bg-[var(--surface)]/70 p-10 text-center space-y-2">
            <Archive className="h-7 w-7 text-[var(--muted)] mx-auto" />
            <div className="font-display text-sm font-extrabold">
              {cards.length === 0
                ? "No archived tickets yet"
                : "No archived tickets match your filters"}
            </div>
            <p className="text-xs font-medium text-[var(--muted)] max-w-md mx-auto">
              {cards.length === 0
                ? "Finished tickets stay collapsed on your board for 7 days, then automatically move here to keep your boards clean."
                : "Try clearing the search query or switching board/assignee filters."}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredCards.map((card) => {
              const board = boardMap.get(card.board_id);
              const col = columnMap.get(card.column_id);
              const lane = card.swimlane_id ? swimlaneMap.get(card.swimlane_id) : null;
              const boardCols = columns.filter((c) => c.board_id === card.board_id);
              const selectedRestoreColId = restoreTargets[card.id] ?? card.column_id;
              const totalChecklist = card.checklists.reduce((s, cl) => s + cl.items.length, 0);
              const doneChecklist = card.checklists.reduce(
                (s, cl) => s + cl.items.filter((i) => i.is_completed).length,
                0
              );
              const attachmentBytes = card.attachments.reduce((s, a) => s + a.size_bytes, 0);
              const archivedDate = card.archived_at || card.updated_at;
              const isBusy = busyCardId === card.id;
              const isConfirmingDelete = confirmDeleteId === card.id;

              return (
                <div
                  key={card.id}
                  onClick={() => handleOpenCard(card.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleOpenCard(card.id);
                  }}
                  style={getCardTintStyle(card.assignees, "card")}
                  className="nb-card-interactive group cursor-pointer p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2.5">
                    {/* Top Board/Column + Tags */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {board && (
                        <span className="px-2 py-0.5 rounded-[4px] text-[10px] font-extrabold bg-[var(--surface-2)] border-2 border-[var(--border)] text-[var(--fg)]">
                          {board.name}
                        </span>
                      )}
                      {col && (
                        <span className="px-2 py-0.5 rounded-[4px] text-[10px] font-bold bg-[var(--surface-2)] border border-[var(--border)] text-[var(--muted)]">
                          {col.name}
                        </span>
                      )}
                      {lane && (
                        <span className="px-2 py-0.5 rounded-[4px] text-[10px] font-bold bg-[var(--surface-2)] border border-[var(--border)] text-[var(--muted)]">
                          {lane.name}
                        </span>
                      )}
                      {card.categories.map((cat) => (
                        <span
                          key={cat.id}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border-2 border-[var(--border)] text-[10px] font-extrabold text-[var(--fg)]"
                          style={{
                            backgroundColor: `color-mix(in srgb, ${cat.color} 24%, var(--surface))`,
                          }}
                        >
                          {cat.name}
                        </span>
                      ))}
                      {card.labels.map((lb) => (
                        <span
                          key={lb.id}
                          className="px-2 py-0.5 rounded-[4px] border-2 border-[var(--border)] text-[10px] font-extrabold text-[var(--fg)]"
                          style={{
                            backgroundColor: `color-mix(in srgb, ${lb.color} 24%, var(--surface))`,
                          }}
                        >
                          {lb.name}
                        </span>
                      ))}
                    </div>

                    {/* Title + Cover Thumb */}
                    <div className="flex items-start gap-2.5">
                      <div className="flex-1 min-w-0 space-y-1">
                        <h2 className="font-display text-sm font-extrabold leading-snug group-hover:underline">
                          {card.title}
                        </h2>
                        <div className="font-mono text-[11px] font-bold text-[var(--muted)] space-x-2">
                          <span>
                            Archived {new Date(archivedDate).toLocaleDateString()}
                          </span>
                          {card.completed_at && (
                            <span>
                              · Finished {new Date(card.completed_at).toLocaleDateString()}
                            </span>
                          )}
                        </div>
                      </div>
                      {card.cover_url && card.show_cover_preview !== false && (
                        <div className="h-12 w-16 rounded-[4px] overflow-hidden border-2 border-[var(--border)] bg-[var(--surface-2)] shrink-0">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={card.cover_url}
                            alt={card.title}
                            className="h-full w-full object-cover"
                          />
                        </div>
                      )}
                    </div>

                    {/* 1-Click Copy Chips */}
                    {card.copy_fields.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {card.copy_fields.slice(0, 3).map((cf) => {
                          const k = `${card.id}:${cf.field_key}`;
                          const copied = copiedKey === k;
                          return (
                            <button
                              key={cf.id}
                              type="button"
                              onClick={(e) =>
                                void handleQuickCopy(e, k, cf.label, cf.content)
                              }
                              className={`nb-btn-sm inline-flex items-center gap-1 px-2 py-1 text-[11px] ${
                                copied
                                  ? "bg-[var(--success)] text-black"
                                  : "bg-[var(--surface-2)] text-[var(--fg)]"
                              }`}
                            >
                              {copied ? (
                                <Check className="h-3 w-3" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                              <span className="truncate max-w-[95px]">{cf.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Meta row */}
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] font-bold text-[var(--muted)]">
                      <div className="flex flex-wrap items-center gap-2">
                        {card.scheduled_at && (
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="h-3 w-3" />
                            {formatScheduledBadge(card.scheduled_at, card.has_specific_time)}
                          </span>
                        )}
                        {totalChecklist > 0 && (
                          <span className="inline-flex items-center gap-1">
                            <CheckSquare className="h-3 w-3" />
                            {doneChecklist}/{totalChecklist}
                          </span>
                        )}
                        {card.links.length > 0 && (
                          <span className="inline-flex items-center gap-0.5">
                            <Link2 className="h-3 w-3" />
                            {card.links.length}
                          </span>
                        )}
                        {card.attachments.length > 0 && (
                          <span className="inline-flex items-center gap-0.5">
                            <Paperclip className="h-3 w-3" />
                            {card.attachments.length} ({formatBytes(attachmentBytes)})
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1">
                        {(card.assigned_agent || card.created_by_agent) && (
                          <span className="inline-flex items-center gap-1 rounded-[4px] border-2 border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 text-[10px] font-sans font-bold text-[var(--fg)]">
                            <Bot className="h-2.5 w-2.5 text-[var(--primary)]" />
                            <span className="max-w-[70px] truncate">
                              {card.assigned_agent?.name ?? card.created_by_agent?.name}
                            </span>
                          </span>
                        )}
                        {card.assignees.length > 0 && (
                          <div className="flex -space-x-1">
                            {card.assignees.map((u) => {
                              const bgHex = getUserCardColor(u);
                              return (
                                <span
                                  key={u.id}
                                  title={u.display_name}
                                  style={{
                                    backgroundColor: bgHex,
                                    color: getContrastTextColor(bgHex),
                                  }}
                                  className="h-5.5 w-5.5 rounded-[4px] border-2 border-[var(--border)] text-[10px] font-extrabold font-sans flex items-center justify-center"
                                >
                                  {getInitials(u.display_name)}
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Restore / Permanent Delete Footer */}
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="pt-2.5 border-t-2 border-[var(--border-subtle)] flex flex-wrap items-center gap-2 text-xs"
                  >
                    {boardCols.length > 0 && (
                      <select
                        aria-label="Restore target column"
                        value={selectedRestoreColId}
                        onChange={(e) =>
                          setRestoreTargets((prev) => ({
                            ...prev,
                            [card.id]: e.target.value,
                          }))
                        }
                        className="nb-input flex-1 min-w-[110px] px-2 py-1.5 text-[11px] font-bold"
                      >
                        {boardCols.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleRestore(card)}
                      className="nb-btn-sm inline-flex items-center gap-1 bg-[var(--primary)] text-[var(--primary-fg)] px-2.5 py-1.5 text-[11px] disabled:opacity-50"
                    >
                      {isBusy ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <ArchiveRestore className="h-3 w-3" />
                      )}
                      Restore
                    </button>

                    {isConfirmingDelete ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDeletePermanently(card)}
                          className="nb-btn-sm bg-[var(--danger)] text-black px-2 py-1.5 text-[11px] disabled:opacity-50"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="nb-btn-sm bg-[var(--surface-2)] px-2 py-1.5 text-[11px]"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmDeleteId(card.id)}
                        title="Delete permanently"
                        aria-label="Delete permanently"
                        className="nb-btn-sm p-1.5 bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--danger)] disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {activeCard && (
        <CardDetailModal
          key={activeCard.id}
          groupId={activeGroup.id}
          boardId={activeCard.board_id}
          boards={boards}
          card={activeCard}
          columns={columns.filter((c) => c.board_id === activeCard.board_id)}
          swimlanes={swimlanes.filter((s) => s.board_id === activeCard.board_id)}
          members={members}
          agents={agents}
          labels={labels}
          categories={categories}
          detailsLoaded={true}
          onClose={() => setOpenCardId(null)}
          onRefresh={() => router.refresh()}
          onCardUpdated={(updated) => {
            setHydratedCardIds((prev) => ({ ...prev, [updated.id]: true }));
            setCards((prev) =>
              !updated.is_archived
                ? prev.filter((c) => c.id !== updated.id)
                : prev.map((c) => (c.id === updated.id ? updated : c))
            );
          }}
          onPatchCard={handlePatchCard}
          onPendingChange={handleCardPendingChange}
          onCardRestored={(restored) => {
            setCards((prev) => prev.filter((c) => c.id !== restored.id));
          }}
          onCardDeleted={(deletedId) => {
            setCards((prev) => prev.filter((c) => c.id !== deletedId));
          }}
        />
      )}
    </AppShell>
  );
}
