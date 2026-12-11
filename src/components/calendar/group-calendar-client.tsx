"use client";

import React, { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { getCardDetailsAction } from "@/app/actions/board-actions";
import { AppShell } from "@/components/navigation/app-shell";
import { CalendarView } from "@/components/calendar/calendar-view";
import { CardDetailModal } from "@/components/card/card-detail-modal";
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

interface GroupCalendarClientProps {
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
  cards: CardFull[];
  notifications: NotificationItem[];
}

export function GroupCalendarClient({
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
  cards: initialCards,
  notifications,
}: GroupCalendarClientProps) {
  const router = useRouter();
  const [cards, setCards] = useState<CardFull[]>(initialCards);
  const [prevInitialCards, setPrevInitialCards] = useState(initialCards);
  const [hydratedCardIds, setHydratedCardIds] = useState<Record<string, boolean>>({});
  const [assigneeFilter, setAssigneeFilter] = useState("all");
  const [openCardId, setOpenCardId] = useState<string | null>(null);
  const [pendingCardOps, setPendingCardOps] = useState<Record<string, number>>({});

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
    setHydratedCardIds((prev) => {
      const next: Record<string, boolean> = {};
      if (openCardId && prev[openCardId]) next[openCardId] = true;
      return next;
    });
  }

  function handleCardUpdated(updated: CardFull) {
    setHydratedCardIds((prev) => ({ ...prev, [updated.id]: true }));
    setCards((prev) =>
      updated.is_archived
        ? prev.filter((c) => c.id !== updated.id)
        : prev.map((c) => (c.id === updated.id ? updated : c))
    );
  }

  const handlePatchCard = useCallback(
    (cardId: string, updater: (current: CardFull) => CardFull) => {
      setCards((prev) =>
        prev.flatMap((c) => {
          if (c.id !== cardId) return [c];
          const next = updater(c);
          return next.is_archived ? [] : [next];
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
          setCards((prev) =>
            prev.map((c) => {
              if (c.id !== cardId) return c;
              return {
                ...c,
                copy_fields: c.copy_fields.length > 0 ? c.copy_fields : fullCard.copy_fields,
                checklists: c.checklists.length > 0 ? c.checklists : fullCard.checklists,
                links: c.links.length > 0 ? c.links : fullCard.links,
                attachments: c.attachments.length > 0 ? c.attachments : fullCard.attachments,
                comments: c.comments.length > 0 ? c.comments : fullCard.comments,
                cover_image_url: c.cover_image_url ?? fullCard.cover_image_url ?? null,
                cover_image_width: c.cover_image_width ?? fullCard.cover_image_width ?? null,
                cover_image_height: c.cover_image_height ?? fullCard.cover_image_height ?? null,
                show_cover_preview: fullCard.show_cover_preview ?? c.show_cover_preview ?? true,
                cover_url: c.cover_url ?? fullCard.cover_url ?? null,
              };
            })
          );
        })
        .catch(() => {
          // Modal still renders core metadata if background fetch fails.
        });
    }
  }

  const filteredCards = useMemo(() => {
    if (assigneeFilter === "all") return cards;
    if (assigneeFilter === "me") {
      return cards.filter((c) => c.assignees.some((a) => a.id === profile.id));
    }
    if (assigneeFilter === "unassigned") {
      return cards.filter((c) => c.assignees.length === 0 && !c.assigned_agent_id);
    }
    return cards.filter((c) => c.assignees.some((a) => a.id === assigneeFilter));
  }, [cards, assigneeFilter, profile.id]);

  const activeCard = useMemo(
    () => (openCardId ? cards.find((c) => c.id === openCardId) ?? null : null),
    [cards, openCardId]
  );

  return (
    <AppShell
      profile={profile}
      groups={groups}
      activeGroup={activeGroup}
      boards={boards}
      notifications={notifications}
    >
      <div className="p-3 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-xl font-extrabold tracking-tight">
              Group Schedule Calendar
            </h1>
            <p className="text-xs font-medium text-[var(--muted)]">
              All scheduled tickets across {activeGroup.name}.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setAssigneeFilter("all")}
              className={`px-3 py-1.5 rounded-[var(--radius-base)] text-xs border-2 border-[var(--border)] font-bold transition ${
                assigneeFilter === "all"
                  ? "bg-[var(--primary)] text-[var(--primary-fg)] shadow-[var(--shadow-sm)]"
                  : "bg-[var(--surface)] text-[var(--fg)] hover:bg-[var(--surface-2)]"
              }`}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setAssigneeFilter("me")}
              className={`px-3 py-1.5 rounded-[var(--radius-base)] text-xs border-2 border-[var(--border)] font-bold transition ${
                assigneeFilter === "me"
                  ? "bg-[var(--primary)] text-[var(--primary-fg)] shadow-[var(--shadow-sm)]"
                  : "bg-[var(--surface)] text-[var(--fg)] hover:bg-[var(--surface-2)]"
              }`}
            >
              My Queue
            </button>
            {members.map((m) => (
              <button
                key={m.user_id}
                type="button"
                onClick={() => setAssigneeFilter(m.user_id)}
                className={`px-3 py-1.5 rounded-[var(--radius-base)] text-xs border-2 border-[var(--border)] font-bold transition ${
                  assigneeFilter === m.user_id
                    ? "bg-[var(--primary)] text-[var(--primary-fg)] shadow-[var(--shadow-sm)]"
                    : "bg-[var(--surface)] text-[var(--fg)] hover:bg-[var(--surface-2)]"
                }`}
              >
                {m.profile?.display_name || m.profile?.email}
              </button>
            ))}
          </div>
        </div>

        <CalendarView
          groupId={activeGroup.id}
          icsToken={boards[0]?.calendar_ics_token}
          cards={filteredCards}
          columns={columns}
          onOpenCard={handleOpenCard}
          onRefresh={() => router.refresh()}
          onCardUpdated={handleCardUpdated}
        />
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
          detailsLoaded={Boolean(hydratedCardIds[activeCard.id])}
          onClose={() => setOpenCardId(null)}
          onRefresh={() => router.refresh()}
          onCardUpdated={handleCardUpdated}
          onPatchCard={handlePatchCard}
          onPendingChange={handleCardPendingChange}
          onCardMovedToBoard={(updated) => handleCardUpdated(updated)}
        />
      )}
    </AppShell>
  );
}
