import type { SupabaseClient } from "@supabase/supabase-js";
import { getAutoArchiveCutoffIso, isCardDueForAutoArchive } from "@/lib/finished-tickets";

export interface ExpiredCardStub {
  id: string;
  board_id: string;
  title?: string;
}

/**
 * Marks the given expired finished cards as archived and writes batch system
 * activity logs when a groupId is provided.
 */
export async function autoArchiveExpiredCardRows(
  db: SupabaseClient,
  expiredCards: ExpiredCardStub[],
  groupId?: string
): Promise<number> {
  if (expiredCards.length === 0) return 0;

  const nowIso = new Date().toISOString();
  const ids = expiredCards.map((c) => c.id);

  const { error } = await db
    .from("cards")
    .update({ is_archived: true, archived_at: nowIso })
    .in("id", ids)
    .eq("is_archived", false);

  if (error) {
    throw new Error(error.message);
  }

  if (groupId) {
    await db.from("activity_logs").insert(
      expiredCards.map((c) => ({
        group_id: groupId,
        board_id: c.board_id,
        card_id: c.id,
        actor_user_id: null,
        actor_agent_id: null,
        action: "card.auto_archived",
        metadata: {
          reason: "finished_7_days",
          ...(c.title ? { title: c.title } : {}),
        },
      }))
    );
  }

  return expiredCards.length;
}

/**
 * Sweeps finished cards older than 7 days within a single group (optionally
 * scoped to a single board) into the archive.
 */
export async function autoArchiveExpiredCardsForGroup(
  db: SupabaseClient,
  groupId: string,
  boardId?: string
): Promise<{ archivedIds: string[]; archivedCount: number }> {
  const { data: boards } = await db
    .from("boards")
    .select("id")
    .eq("group_id", groupId)
    .eq("is_archived", false);

  const allowedBoardIds = (boards ?? []).map((b) => String(b.id));
  const targetBoardIds = boardId
    ? allowedBoardIds.filter((id) => id === boardId)
    : allowedBoardIds;

  if (targetBoardIds.length === 0) {
    return { archivedIds: [], archivedCount: 0 };
  }

  const cutoffIso = getAutoArchiveCutoffIso();
  const { data: candidates } = await db
    .from("cards")
    .select("id, board_id, title, completed_at, is_archived")
    .in("board_id", targetBoardIds)
    .eq("is_archived", false)
    .not("completed_at", "is", null)
    .lte("completed_at", cutoffIso);

  const expired = ((candidates ?? []) as Array<{
    id: string;
    board_id: string;
    title?: string;
    completed_at?: string | null;
    is_archived?: boolean | null;
  }>).filter((c) => isCardDueForAutoArchive(c));

  if (expired.length === 0) {
    return { archivedIds: [], archivedCount: 0 };
  }

  const archivedCount = await autoArchiveExpiredCardRows(db, expired, groupId);
  return {
    archivedIds: expired.map((c) => c.id),
    archivedCount,
  };
}

/**
 * Global auto-archive sweep intended for scheduled health/cron execution.
 */
export async function autoArchiveExpiredCardsGlobal(db: SupabaseClient): Promise<number> {
  const cutoffIso = getAutoArchiveCutoffIso();
  const { data: candidates, error } = await db
    .from("cards")
    .select("id, board_id, title, completed_at, is_archived, boards!inner(group_id)")
    .eq("is_archived", false)
    .not("completed_at", "is", null)
    .lte("completed_at", cutoffIso)
    .limit(500);

  if (error || !candidates || candidates.length === 0) {
    return 0;
  }

  const expired = (
    candidates as Array<{
      id: string;
      board_id: string;
      title?: string;
      completed_at?: string | null;
      is_archived?: boolean | null;
      boards?: { group_id: string } | Array<{ group_id: string }>;
    }>
  ).filter((c) => isCardDueForAutoArchive(c));

  if (expired.length === 0) return 0;

  const nowIso = new Date().toISOString();
  const ids = expired.map((c) => c.id);
  const { error: updateErr } = await db
    .from("cards")
    .update({ is_archived: true, archived_at: nowIso })
    .in("id", ids)
    .eq("is_archived", false);

  if (updateErr) throw new Error(updateErr.message);

  const logs = expired
    .map((c) => {
      const boardRef = Array.isArray(c.boards) ? c.boards[0] : c.boards;
      const gId = boardRef?.group_id;
      if (!gId) return null;
      return {
        group_id: gId,
        board_id: c.board_id,
        card_id: c.id,
        actor_user_id: null,
        actor_agent_id: null,
        action: "card.auto_archived",
        metadata: {
          reason: "finished_7_days",
          ...(c.title ? { title: c.title } : {}),
        },
      };
    })
    .filter((row): row is NonNullable<typeof row> => Boolean(row));

  if (logs.length > 0) {
    await db.from("activity_logs").insert(logs);
  }

  return expired.length;
}
