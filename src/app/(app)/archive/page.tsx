import React from "react";
import { redirect } from "next/navigation";
import { requireFastAuth } from "@/lib/auth/session";
import { loadArchivePageBundle } from "@/lib/services/workspace-service";
import { ArchiveClient } from "@/components/archive/archive-client";

export const dynamic = "force-dynamic";

export default async function ArchivePage({
  searchParams,
}: {
  searchParams: Promise<{ group?: string; board?: string }>;
}) {
  const [{ supabase, authUser }, sp] = await Promise.all([requireFastAuth(), searchParams]);
  const bundle = await loadArchivePageBundle(supabase, authUser, sp.group);

  if (!bundle) {
    redirect("/");
  }

  return (
    <ArchiveClient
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
      archivedCards={bundle.archivedCards}
      notifications={bundle.notifications}
      initialBoardId={sp.board}
    />
  );
}
