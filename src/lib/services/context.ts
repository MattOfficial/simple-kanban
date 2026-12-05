import type { SupabaseClient } from "@supabase/supabase-js";
import type { AgentRole } from "@/types/database";

export type ActorContext =
  | { kind: "user"; userId: string; displayName: string }
  | { kind: "agent"; agentId: string; agentName: string; role: AgentRole };

export async function assertBoardInGroup(
  db: SupabaseClient,
  boardId: string,
  groupId: string
): Promise<{ id: string; group_id: string; name: string }> {
  const { data, error } = await db
    .from("boards")
    .select("id, group_id, name")
    .eq("id", boardId)
    .eq("group_id", groupId)
    .maybeSingle();

  if (error || !data) {
    throw new Error("Board not found in this group");
  }
  return data;
}

export async function assertCardInGroup(
  db: SupabaseClient,
  cardId: string,
  groupId: string
): Promise<{
  id: string;
  board_id: string;
  column_id: string;
  title: string;
  completed_at: string | null;
  is_archived: boolean;
}> {
  const { data, error } = await db
    .from("cards")
    .select("id, board_id, column_id, title, completed_at, is_archived, boards!inner(group_id)")
    .eq("id", cardId)
    .eq("boards.group_id", groupId)
    .maybeSingle();

  if (error || !data) {
    throw new Error("Card not found in this group");
  }
  return {
    id: data.id,
    board_id: data.board_id,
    column_id: data.column_id,
    title: data.title,
    completed_at: (data.completed_at as string | null | undefined) ?? null,
    is_archived: Boolean(data.is_archived),
  };
}

export async function logActivity(
  db: SupabaseClient,
  params: {
    groupId: string;
    boardId?: string | null;
    cardId?: string | null;
    actor: ActorContext;
    action: string;
    metadata?: Record<string, unknown>;
  }
) {
  await db.from("activity_logs").insert({
    group_id: params.groupId,
    board_id: params.boardId ?? null,
    card_id: params.cardId ?? null,
    actor_user_id: params.actor.kind === "user" ? params.actor.userId : null,
    actor_agent_id: params.actor.kind === "agent" ? params.actor.agentId : null,
    action: params.action,
    metadata: params.metadata ?? {},
  });
}

export function nextFractionalPosition(positions: number[]): number {
  if (positions.length === 0) return 1000;
  const max = Math.max(...positions);
  return max + 1000;
}
