import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { validateCardArtifacts } from "@/lib/services/card-service";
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
    const db = createAdminClient();
    const report = await validateCardArtifacts(db, gate.auth.groupId, gate.actor, cardId);
    return NextResponse.json(
      redactSecretsForMcp({
        card_id: report.card_id,
        valid: report.valid,
        missing_or_invalid: report.missing_or_invalid,
        results: report.results,
      })
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Artifact validation failed" },
      { status: 400 }
    );
  }
}
