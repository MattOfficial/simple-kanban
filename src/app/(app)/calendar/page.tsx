import React from "react";
import { redirect } from "next/navigation";
import { requireAuthenticatedContext } from "@/lib/auth/session";
import { getBoardWorkspaceData, hydrateCardsForBoard } from "@/lib/services/workspace-service";
import { GroupCalendarClient } from "@/components/calendar/group-calendar-client";
import type { Column, Swimlane } from "@/types/database";

export const dynamic = "force-dynamic";

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ group?: string }>;
}) {
  const { supabase, userId, profile, notifications } = await requireAuthenticatedContext();
  const sp = await searchParams;
  const workspace = await getBoardWorkspaceData(supabase, userId, { groupId: sp.group });

  if (!workspace) {
    redirect("/");
  }

  const boardIds = workspace.boards.map((b) => b.id);
  const [colsRes, lanesRes, cardsRes] = await Promise.all([
    supabase.from("columns").select("*").in("board_id", boardIds).order("position"),
    supabase.from("swimlanes").select("*").in("board_id", boardIds).order("position"),
    supabase
      .from("cards")
      .select("*")
      .in("board_id", boardIds)
      .eq("is_archived", false)
      .order("position"),
  ]);

  const cards = await hydrateCardsForBoard(
    supabase,
    (cardsRes.data ?? []) as Record<string, unknown>[],
    workspace.members,
    workspace.agents,
    workspace.labels,
    workspace.categories
  );

  return (
    <GroupCalendarClient
      profile={profile}
      groups={workspace.groups}
      activeGroup={workspace.group}
      boards={workspace.boards}
      columns={(colsRes.data ?? []) as Column[]}
      swimlanes={(lanesRes.data ?? []) as Swimlane[]}
      members={workspace.members}
      agents={workspace.agents}
      labels={workspace.labels}
      categories={workspace.categories}
      cards={cards}
      notifications={notifications}
    />
  );
}
