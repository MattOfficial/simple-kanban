import React from "react";
import { redirect } from "next/navigation";
import { requireFastAuth } from "@/lib/auth/session";
import { loadSettingsPageBundle } from "@/lib/services/workspace-service";
import { SettingsClient } from "@/components/settings/settings-client";

export const dynamic = "force-dynamic";

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ group?: string }>;
}) {
  const [{ supabase, authUser }, sp] = await Promise.all([requireFastAuth(), searchParams]);
  const bundle = await loadSettingsPageBundle(supabase, authUser, sp.group);

  if (!bundle) {
    redirect("/");
  }

  return (
    <SettingsClient
      profile={bundle.profile}
      groups={bundle.groups}
      activeGroup={bundle.activeGroup}
      boards={bundle.boards}
      members={bundle.members}
      agents={bundle.agents}
      labels={bundle.labels}
      categories={bundle.categories}
      templates={bundle.templates}
      storageBytesUsed={bundle.storageBytesUsed}
      notifications={bundle.notifications}
    />
  );
}
