import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createSwimlane, getWorkspaceContextForGroup } from "@/lib/services/workspace-service";
import { requireAgentApiAuth } from "../_auth";

export async function POST(request: NextRequest) {
  const gate = await requireAgentApiAuth(request, "admin");
  if (!gate.ok) return gate.response;

  try {
    const body = (await request.json()) as {
      boardId?: string;
      name: string;
      color?: string;
      position?: number;
    };
    const db = createAdminClient();
    const boardId =
      body.boardId ||
      (await getWorkspaceContextForGroup(db, gate.auth.groupId)).active_board?.id;
    if (!boardId) {
      return NextResponse.json({ error: "No board found" }, { status: 404 });
    }
    const lane = await createSwimlane(db, gate.auth.groupId, gate.actor, {
      boardId,
      name: body.name,
      color: body.color,
      position: body.position,
    });
    return NextResponse.json(lane, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create swimlane" },
      { status: 400 }
    );
  }
}
