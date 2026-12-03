import React from "react";
import { redirect } from "next/navigation";
import { requireFastAuth } from "@/lib/auth/session";
import { loadCalendarPageBundle } from "@/lib/services/workspace-service";
import { GroupCalendarClient } from "@/components/calendar/group-calendar-client";

export const dynamic = "force-dynamic";

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ group?: string }>;
}) {
  const [{ supabase, authUser }, sp] = await Promise.all([requireFastAuth(), searchParams]);
  const bundle = await loadCalendarPageBundle(supabase, authUser, sp.group);

  if (!bundle) {
    redirect("/");
  }

  return (
    <GroupCalendarClient
      profile={bundle.profile}
      groups={bundle.groups}
      activeGroup={bundle.activeGroup}
      boards={bundle.boards}
      columns={bundle.columns}
      swimlanes={bundle.swimlanes}
      members={bundle.members}
      agents={bundle.agents}
      labels={bundle.labels}
      categories={bundle.categories}
      cards={bundle.cards}
      notifications={bundle.notifications}
    />
  );
}
