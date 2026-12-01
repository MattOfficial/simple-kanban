import React from "react";
import { redirect } from "next/navigation";
import { requireAuthenticatedContext } from "@/lib/auth/session";
import { getBoardWorkspaceData } from "@/lib/services/workspace-service";
import { SettingsClient } from "@/components/settings/settings-client";

export const dynamic = "force-dynamic";

export default async function SettingsPage({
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

  return (
    <SettingsClient
      profile={profile}
      groups={workspace.groups}
      activeGroup={workspace.group}
      boards={workspace.boards}
      members={workspace.members}
      agents={workspace.agents}
      labels={workspace.labels}
      categories={workspace.categories}
      templates={workspace.templates}
      storageBytesUsed={workspace.storageBytesUsed}
      notifications={notifications}
    />
  );
}
