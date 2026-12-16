import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { claimCard } from "@/lib/services/card-service";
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
      leaseSeconds?: number;
      agentId?: string;
    };
    const db = createAdminClient();
    const card = await claimCard(db, gate.auth.groupId, gate.actor, cardId, {
      agentId: body.agentId ?? gate.auth.agent.id,
      leaseSeconds: body.leaseSeconds,
    });
    return NextResponse.json(redactSecretsForMcp(card));
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to claim card" },
      { status: 409 }
    );
  }
}
