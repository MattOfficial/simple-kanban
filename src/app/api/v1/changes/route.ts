import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCardChanges } from "@/lib/services/card-service";
import { redactSecretsForMcp } from "@/lib/publishing";
import { requireAgentApiAuth } from "../_auth";
import type { CardWorkflowStatus } from "@/types/database";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const gate = await requireAgentApiAuth(request, "read");
  if (!gate.ok) return gate.response;

  const sp = request.nextUrl.searchParams;
  const db = createAdminClient();
  const changes = await getCardChanges(db, gate.auth.groupId, {
    since: sp.get("since") || undefined,
    boardId: sp.get("boardId") || undefined,
    status: (sp.get("status") as CardWorkflowStatus | null) || undefined,
    action: sp.get("action") || undefined,
    limit: sp.get("limit") ? Number(sp.get("limit")) : undefined,
  });

  return NextResponse.json(redactSecretsForMcp(changes));
}
