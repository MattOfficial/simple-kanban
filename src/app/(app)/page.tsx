import React from "react";
import { redirect } from "next/navigation";
import { requireFastAuth } from "@/lib/auth/session";
import { getDefaultBoardIdForUser } from "@/lib/services/workspace-service";
import { createGroupAction } from "@/app/actions/board-actions";

export const dynamic = "force-dynamic";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ group?: string }>;
}) {
  const [{ supabase, userId }, sp] = await Promise.all([requireFastAuth(), searchParams]);
  const boardId = await getDefaultBoardIdForUser(supabase, userId, sp.group);

  if (boardId) {
    redirect(`/boards/${boardId}`);
  }

  async function handleCreateFirstGroup(formData: FormData) {
    "use server";
    const name = String(formData.get("name") ?? "").trim();
    if (!name) return;
    const res = await createGroupAction(name);
    redirect(`/boards/${res.board.id}`);
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 nb-canvas">
      <form
        action={handleCreateFirstGroup}
        className="nb-panel w-full max-w-md p-6 space-y-4"
      >
        <div className="nb-badge inline-block bg-[var(--primary)] text-[var(--primary-fg)] px-2 py-0.5 text-[10px] uppercase tracking-wider">
          Welcome
        </div>
        <h1 className="font-display text-xl font-extrabold tracking-tight">
          Create Your First Group
        </h1>
        <p className="text-xs font-medium text-[var(--muted)] leading-relaxed">
          You don&apos;t belong to a group yet. Create a workspace group to start organizing your YouTube &amp; Instagram pipeline.
        </p>
        <input
          type="text"
          name="name"
          required
          placeholder="e.g., YouTube & Instagram Studio"
          className="nb-input w-full px-3 py-2.5 text-sm"
        />
        <button
          type="submit"
          className="nb-btn w-full bg-[var(--primary)] text-[var(--primary-fg)] py-2.5 text-sm"
        >
          Create Group &amp; Empty Board
        </button>
      </form>
    </div>
  );
}
