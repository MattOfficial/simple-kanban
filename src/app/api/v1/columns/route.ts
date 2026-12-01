import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createColumn, getWorkspaceContextForGroup } from "@/lib/services/workspace-service";
import { requireAgentApiAuth } from "../_auth";

export async function POST(request: NextRequest) {
  const gate = await requireAgentApiAuth(request, "admin");
  if (!gate.ok) return gate.response;

  try {
    const body = (await request.json()) as {
      boardId?: string;
      name: string;
      color?: string;
      wipLimit?: number | null;
      isDoneColumn?: boolean;
      position?: number;
    };
    const db = createAdminClient();
    const boardId =
      body.boardId ||
      (await getWorkspaceContextForGroup(db, gate.auth.groupId)).active_board?.id;
    if (!boardId) {
      return NextResponse.json({ error: "No board found" }, { status: 404 });
    }
    const col = await createColumn(db, gate.auth.groupId, gate.actor, {
      boardId,
      name: body.name,
      color: body.color,
      wipLimit: body.wipLimit,
      isDoneColumn: body.isDoneColumn,
      position: body.position,
    });
    return NextResponse.json(col, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create column" },
      { status: 400 }
    );
  }
}
