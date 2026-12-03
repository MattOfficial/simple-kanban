"use client";

import React, { useMemo, useState } from "react";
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

  if (initialCards !== prevInitialCards) {
    setPrevInitialCards(initialCards);
    setCards(initialCards);
    setHydratedCardIds({});
  }

  function handleCardUpdated(updated: CardFull) {
    setHydratedCardIds((prev) => ({ ...prev, [updated.id]: true }));
    setCards((prev) =>
      updated.is_archived
        ? prev.filter((c) => c.id !== updated.id)
        : prev.map((c) => (c.id === updated.id ? updated : c))
    );
  }

  function handleOpenCard(cardId: string) {
    setOpenCardId(cardId);
    if (!hydratedCardIds[cardId]) {
      void getCardDetailsAction(activeGroup.id, cardId)
        .then((fullCard) => {
          handleCardUpdated(fullCard);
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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-semibold">Group Schedule Calendar</h1>
            <p className="text-xs text-[var(--muted)]">
              All scheduled tickets across {activeGroup.name}.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setAssigneeFilter("all")}
              className={`px-2.5 py-1 rounded-full text-xs border ${
                assigneeFilter === "all"
                  ? "bg-[var(--primary)] text-[var(--primary-fg)] border-[var(--primary)] font-semibold"
                  : "bg-[var(--surface)] border-[var(--border)]"
              }`}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setAssigneeFilter("me")}
              className={`px-2.5 py-1 rounded-full text-xs border ${
                assigneeFilter === "me"
                  ? "bg-[var(--primary)] text-[var(--primary-fg)] border-[var(--primary)] font-semibold"
                  : "bg-[var(--surface)] border-[var(--border)]"
              }`}
            >
              My Queue
            </button>
            {members.map((m) => (
              <button
                key={m.user_id}
                type="button"
                onClick={() => setAssigneeFilter(m.user_id)}
                className={`px-2.5 py-1 rounded-full text-xs border ${
                  assigneeFilter === m.user_id
                    ? "bg-[var(--primary)] text-[var(--primary-fg)] border-[var(--primary)] font-semibold"
                    : "bg-[var(--surface)] border-[var(--border)]"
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
          onClose={() => setOpenCardId(null)}
          onRefresh={() => router.refresh()}
          onCardUpdated={handleCardUpdated}
          onCardMovedToBoard={(updated) => handleCardUpdated(updated)}
        />
      )}
    </AppShell>
  );
}
