import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCardFull, updateCard, WorkflowValidationError } from "@/lib/services/card-service";
import { getWorkspaceContextForGroup } from "@/lib/services/workspace-service";
import { redactSecretsForMcp } from "@/lib/publishing";
import { requireAgentApiAuth } from "../../_auth";
import type { ArtifactMetadata, CardPriority, CardWorkflowStatus } from "@/types/database";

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
    return NextResponse.json(redactSecretsForMcp(card));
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
      status?: CardWorkflowStatus;
      scheduledAt?: string | null;
      hasSpecificTime?: boolean;
      publishAt?: string | null;
      publishAtIsHardDeadline?: boolean;
      assignedAgentId?: string | null;
      assignedAgent?: string | null;
      coverAttachmentId?: string | null;
      coverImageUrl?: string | null;
      coverImageWidth?: number | null;
      coverImageHeight?: number | null;
      showCoverPreview?: boolean;
      videoUrl?: string | null;
      videoMetadata?: ArtifactMetadata | null;
      coverUrl?: string | null;
      coverMetadata?: ArtifactMetadata | null;
      transcriptUrl?: string | null;
      transcriptText?: string | null;
      transcriptMetadata?: ArtifactMetadata | null;
      sourceYoutubeUrl?: string | null;
      sourceYoutubeMetadata?: ArtifactMetadata | null;
      approvalNote?: string | null;
      approvedBy?: string | null;
      excerptSlug?: string | null;
      platform?: string | null;
      platformAccount?: string | null;
      musicMood?: string | null;
      musicAvoid?: string | null;
      igCaption?: string | null;
      hashtags?: string[] | string | null;
      mentions?: string[] | string | null;
      validateArtifacts?: boolean;
      isCompleted?: boolean;
      isArchived?: boolean;
    };
    const db = createAdminClient();

    let assignedAgentId = body.assignedAgentId;
    if (body.assignedAgent !== undefined) {
      if (body.assignedAgent === null || body.assignedAgent.trim() === "") {
        assignedAgentId = null;
      } else {
        const ctx = await getWorkspaceContextForGroup(db, gate.auth.groupId);
        const lower = body.assignedAgent.trim().toLowerCase();
        const ag = ctx.agents.find(
          (x) => x.id === body.assignedAgent || x.name.toLowerCase() === lower
        );
        if (!ag) {
          return NextResponse.json(
            { error: `Agent "${body.assignedAgent}" not found in this group` },
            { status: 400 }
          );
        }
        assignedAgentId = ag.id;
      }
    }

    const card = await updateCard(db, gate.auth.groupId, gate.actor, cardId, {
      ...body,
      assignedAgentId,
    });
    return NextResponse.json(redactSecretsForMcp(card));
  } catch (err) {
    if (err instanceof WorkflowValidationError) {
      return NextResponse.json(
        redactSecretsForMcp({ error: err.message, ...err.details }),
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update card" },
      { status: 400 }
    );
  }
}
