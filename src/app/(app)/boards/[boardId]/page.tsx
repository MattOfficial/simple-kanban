import React, { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireAuthenticatedContext } from "@/lib/auth/session";
import { getBoardWorkspaceData } from "@/lib/services/workspace-service";
import { BoardWorkspace } from "@/components/board/board-workspace";

export const dynamic = "force-dynamic";

export default async function BoardPage({
  params,
}: {
  params: Promise<{ boardId: string }>;
}) {
  const { boardId } = await params;
  const { supabase, userId, profile, notifications } = await requireAuthenticatedContext();
  const data = await getBoardWorkspaceData(supabase, userId, { boardId });

  if (!data) {
    notFound();
  }

  return (
    <Suspense fallback={<div className="p-6 text-xs text-[var(--muted)]">Loading board...</div>}>
      <BoardWorkspace profile={profile} initialData={data} notifications={notifications} />
    </Suspense>
  );
}
