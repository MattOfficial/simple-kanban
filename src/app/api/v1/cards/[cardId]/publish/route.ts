import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { recordPublish, WorkflowValidationError } from "@/lib/services/card-service";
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
    const body = (await request.json()) as {
      idempotencyKey: string;
      publishedUrl: string;
      publishedAt?: string;
      platform?: string;
      platformAccount?: string;
      musicTitle?: string;
      musicArtist?: string;
      musicSourceUrl?: string;
      musicLicence?: string;
      musicCheckedAt?: string;
      finalCaption?: string;
      comment?: string;
      moveToPublished?: boolean;
    };
    const db = createAdminClient();
    const result = await recordPublish(db, gate.auth.groupId, gate.actor, cardId, body);
    return NextResponse.json(
      redactSecretsForMcp({ ...result.card, idempotent_replay: result.idempotent_replay })
    );
  } catch (err) {
    if (err instanceof WorkflowValidationError) {
      return NextResponse.json(
        redactSecretsForMcp({ error: err.message, ...err.details }),
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to record publish" },
      { status: 400 }
    );
  }
}
