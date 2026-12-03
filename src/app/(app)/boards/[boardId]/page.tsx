import React, { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireFastAuth } from "@/lib/auth/session";
import { loadBoardPageBundle } from "@/lib/services/workspace-service";
import { BoardWorkspace } from "@/components/board/board-workspace";

export const dynamic = "force-dynamic";

export default async function BoardPage({
  params,
}: {
  params: Promise<{ boardId: string }>;
}) {
  const [{ boardId }, { supabase, authUser }] = await Promise.all([params, requireFastAuth()]);
  const bundle = await loadBoardPageBundle(supabase, authUser, boardId);

  if (!bundle) {
    notFound();
  }

  return (
    <Suspense fallback={<div className="p-6 text-xs text-[var(--muted)]">Loading board...</div>}>
      <BoardWorkspace
        profile={bundle.profile}
        initialData={bundle.workspace}
        notifications={bundle.notifications}
      />
    </Suspense>
  );
}
