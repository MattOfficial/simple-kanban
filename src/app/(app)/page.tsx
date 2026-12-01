import React from "react";
import { redirect } from "next/navigation";
import { requireAuthenticatedContext } from "@/lib/auth/session";
import { getBoardWorkspaceData } from "@/lib/services/workspace-service";
import { createGroupAction } from "@/app/actions/board-actions";

export const dynamic = "force-dynamic";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ group?: string }>;
}) {
  const { supabase, userId } = await requireAuthenticatedContext();
  const sp = await searchParams;
  const workspace = await getBoardWorkspaceData(supabase, userId, { groupId: sp.group });

  if (workspace) {
    redirect(`/boards/${workspace.board.id}`);
  }

  async function handleCreateFirstGroup(formData: FormData) {
    "use server";
    const name = String(formData.get("name") ?? "").trim();
    if (!name) return;
    const res = await createGroupAction(name);
    redirect(`/boards/${res.board.id}`);
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg)]">
      <form
        action={handleCreateFirstGroup}
        className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 space-y-4"
      >
        <h1 className="text-lg font-semibold">Create Your First Group</h1>
        <p className="text-xs text-[var(--muted)]">
          You don&apos;t belong to a group yet. Create a workspace group to start organizing your YouTube &amp; Instagram pipeline.
        </p>
        <input
          type="text"
          name="name"
          required
          placeholder="e.g., YouTube & Instagram Studio"
          className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2.5 text-sm"
        />
        <button
          type="submit"
          className="w-full rounded-xl bg-[var(--primary)] text-[var(--primary-fg)] py-2.5 text-sm font-semibold"
        >
          Create Group &amp; Empty Board
        </button>
      </form>
    </div>
  );
}
