import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { moveCard } from "@/lib/services/card-service";
import { requireAgentApiAuth } from "../../../_auth";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ cardId: string }> }
) {
  const gate = await requireAgentApiAuth(request, "write");
  if (!gate.ok) return gate.response;

  try {
    const { cardId } = await context.params;
    const body = (await request.json()) as {
      boardId?: string;
      board?: string;
      columnId?: string;
      column?: string;
      swimlaneId?: string | null;
      swimlane?: string | null;
      position?: "top" | "bottom";
    };
    const db = createAdminClient();
    const moved = await moveCard(db, gate.auth.groupId, gate.actor, cardId, {
      boardId: body.boardId,
      boardName: body.board,
      columnId: body.columnId,
      columnName: body.column,
      swimlaneId: body.swimlaneId,
      swimlaneName: body.swimlane,
      position: body.position,
    });
    return NextResponse.json(moved);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to move card" },
      { status: 400 }
    );
  }
}
