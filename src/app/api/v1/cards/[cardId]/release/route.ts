import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { releaseCard } from "@/lib/services/card-service";
import { redactSecretsForMcp } from "@/lib/publishing";
import { requireAgentApiAuth } from "../../../_auth";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ cardId: string }> }
) {
  const gate = await requireAgentApiAuth(request, "write");
  if (!gate.ok) return gate.response;

  try {
    const { cardId } = await context.params;
    const body = (await request.json().catch(() => ({}))) as {
      unassign?: boolean;
      force?: boolean;
    };
    const db = createAdminClient();
    const card = await releaseCard(db, gate.auth.groupId, gate.actor, cardId, body);
    return NextResponse.json(redactSecretsForMcp(card));
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to release card" },
      { status: 400 }
    );
  }
}
