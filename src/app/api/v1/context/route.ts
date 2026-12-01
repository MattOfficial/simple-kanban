import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getWorkspaceContextForGroup } from "@/lib/services/workspace-service";
import { requireAgentApiAuth } from "../_auth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const gate = await requireAgentApiAuth(request, "read");
  if (!gate.ok) return gate.response;

  const boardId = request.nextUrl.searchParams.get("boardId") || undefined;
  const db = createAdminClient();
  const ctx = await getWorkspaceContextForGroup(db, gate.auth.groupId, boardId);
  return NextResponse.json(ctx);
}
