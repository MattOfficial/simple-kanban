import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCardFull, updateCard } from "@/lib/services/card-service";
import { requireAgentApiAuth } from "../../_auth";
import type { CardPriority } from "@/types/database";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ cardId: string }> }
) {
  const gate = await requireAgentApiAuth(request, "read");
  if (!gate.ok) return gate.response;

  try {
    const { cardId } = await context.params;
    const db = createAdminClient();
    const card = await getCardFull(db, gate.auth.groupId, cardId);
    return NextResponse.json(card);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Not found" },
      { status: 404 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ cardId: string }> }
) {
  const gate = await requireAgentApiAuth(request, "write");
  if (!gate.ok) return gate.response;

  try {
    const { cardId } = await context.params;
    const body = (await request.json()) as {
      title?: string;
      description?: string;
      priority?: CardPriority;
      scheduledAt?: string | null;
      hasSpecificTime?: boolean;
      coverAttachmentId?: string | null;
      coverImageUrl?: string | null;
      coverImageWidth?: number | null;
      coverImageHeight?: number | null;
      showCoverPreview?: boolean;
      isCompleted?: boolean;
      isArchived?: boolean;
    };
    const db = createAdminClient();
    const card = await updateCard(db, gate.auth.groupId, gate.actor, cardId, body);
    return NextResponse.json(card);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update card" },
      { status: 400 }
    );
  }
}
