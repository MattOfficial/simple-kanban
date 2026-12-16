import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  createCard,
  searchCards,
  WorkflowValidationError,
  type SearchCardsParams,
} from "@/lib/services/card-service";
import { getWorkspaceContextForGroup } from "@/lib/services/workspace-service";
import { redactSecretsForMcp } from "@/lib/publishing";
import { requireAgentApiAuth } from "../_auth";
import type { ArtifactMetadata, CardPriority, CardWorkflowStatus, CopyFieldType } from "@/types/database";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const gate = await requireAgentApiAuth(request, "read");
  if (!gate.ok) return gate.response;

  const sp = request.nextUrl.searchParams;
  const db = createAdminClient();
  const slim = sp.get("slim") === "true";
  const statusParam = sp.get("status");
  const status = statusParam
    ? (statusParam.split(",").map((s) => s.trim()).filter(Boolean) as CardWorkflowStatus[])
    : undefined;

  const searchParams: SearchCardsParams = {
    boardId: sp.get("boardId") || undefined,
    query: sp.get("query") || undefined,
    column: sp.get("column") || undefined,
    swimlane: sp.get("swimlane") || undefined,
    assignee: sp.get("assignee") || undefined,
    assignedAgent: sp.get("assignedAgent") || undefined,
    label: sp.get("label") || undefined,
    category: sp.get("category") || undefined,
    status: status && status.length === 1 ? status[0] : status,
    readyOnly: sp.get("readyOnly") === "true",
    unclaimedOnly: sp.get("unclaimedOnly") === "true",
    overdueOnly: sp.get("overdueOnly") === "true",
    updatedSince: sp.get("updatedSince") || undefined,
    scheduledFrom: sp.get("scheduledFrom") || undefined,
    scheduledTo: sp.get("scheduledTo") || undefined,
    includeArchived: sp.get("includeArchived") === "true",
    limit: sp.get("limit") ? Number(sp.get("limit")) : undefined,
  };

  const cards = slim
    ? await searchCards(db, gate.auth.groupId, { ...searchParams, slim: true })
    : await searchCards(db, gate.auth.groupId, searchParams);
  const nextCursor =
    cards
      .map((c) => c.updated_at)
      .filter(Boolean)
      .sort()
      .pop() ??
    searchParams.updatedSince ??
    null;

  return NextResponse.json(redactSecretsForMcp({ count: cards.length, next_cursor: nextCursor, cards }));
}

export async function POST(request: NextRequest) {
  const gate = await requireAgentApiAuth(request, "write");
  if (!gate.ok) return gate.response;

  try {
    const body = (await request.json()) as {
      boardId?: string;
      column: string;
      swimlane?: string;
      title: string;
      description?: string;
      priority?: CardPriority;
      scheduledAt?: string | null;
      hasSpecificTime?: boolean;
      assignees?: string[];
      labels?: string[];
      categories?: string[];
      templateId?: string | null;
      template?: string | null;
      status?: CardWorkflowStatus;
      publishAt?: string | null;
      publishAtIsHardDeadline?: boolean;
      assignedAgent?: string | null;
      videoUrl?: string | null;
      videoMetadata?: ArtifactMetadata | null;
      coverUrl?: string | null;
      coverMetadata?: ArtifactMetadata | null;
      transcriptUrl?: string | null;
      transcriptText?: string | null;
      transcriptMetadata?: ArtifactMetadata | null;
      sourceYoutubeUrl?: string | null;
      sourceYoutubeMetadata?: ArtifactMetadata | null;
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
      coverImageUrl?: string | null;
      coverImageWidth?: number | null;
      coverImageHeight?: number | null;
      showCoverPreview?: boolean;
      copyFields?: Array<{
        field_key: string;
        label: string;
        content: string;
        field_type?: CopyFieldType;
        char_limit?: number | null;
      }>;
      checklists?: Array<{ title: string; items: string[] }>;
      links?: Array<{ label: string; url: string }>;
    };

    const db = createAdminClient();
    const ctx = await getWorkspaceContextForGroup(db, gate.auth.groupId, body.boardId);
    if (!ctx.active_board) {
      return NextResponse.json({ error: "No board found" }, { status: 404 });
    }

    const col = ctx.columns.find(
      (c) => c.id === body.column || c.name.toLowerCase() === body.column?.trim().toLowerCase()
    );
    if (!col) {
      return NextResponse.json(
        { error: `Column "${body.column}" not found on board` },
        { status: 400 }
      );
    }

    let swimlaneId: string | null = null;
    if (body.swimlane) {
      const lane = ctx.swimlanes.find(
        (l) => l.id === body.swimlane || l.name.toLowerCase() === body.swimlane!.trim().toLowerCase()
      );
      if (lane) swimlaneId = lane.id;
    }

    const assigneeIds: string[] = [];
    for (const a of body.assignees ?? []) {
      const lower = a.trim().toLowerCase();
      const m = ctx.members.find(
        (u) => u.user_id === a || u.email.toLowerCase() === lower || u.display_name.toLowerCase() === lower
      );
      if (m) assigneeIds.push(m.user_id);
    }

    const labelIds: string[] = [];
    for (const lb of body.labels ?? []) {
      const lower = lb.trim().toLowerCase();
      const match = ctx.labels.find((l) => l.id === lb || l.name.toLowerCase() === lower);
      if (match) labelIds.push(match.id);
    }

    const categoryIds: string[] = [];
    for (const cat of body.categories ?? []) {
      const lower = cat.trim().toLowerCase();
      const match = ctx.categories.find((c) => c.id === cat || c.name.toLowerCase() === lower);
      if (match) categoryIds.push(match.id);
    }

    let assignedAgentId: string | null = null;
    if (body.assignedAgent) {
      const lower = body.assignedAgent.trim().toLowerCase();
      const ag = ctx.agents.find((x) => x.id === body.assignedAgent || x.name.toLowerCase() === lower);
      if (ag) assignedAgentId = ag.id;
    }

    const card = await createCard(db, gate.auth.groupId, gate.actor, {
      boardId: ctx.active_board.id,
      columnId: col.id,
      swimlaneId,
      title: body.title,
      description: body.description,
      priority: body.priority,
      status: body.status,
      scheduledAt: body.scheduledAt,
      hasSpecificTime: body.hasSpecificTime,
      publishAt: body.publishAt,
      publishAtIsHardDeadline: body.publishAtIsHardDeadline,
      assigneeIds,
      assignedAgentId,
      labelIds,
      categoryIds,
      templateId: body.templateId ?? null,
      templateName: body.template ?? null,
      isCompleted: body.isCompleted,
      coverImageUrl: body.coverImageUrl,
      coverImageWidth: body.coverImageWidth,
      coverImageHeight: body.coverImageHeight,
      showCoverPreview: body.showCoverPreview,
      videoUrl: body.videoUrl,
      videoMetadata: body.videoMetadata,
      coverUrl: body.coverUrl,
      coverMetadata: body.coverMetadata,
      transcriptUrl: body.transcriptUrl,
      transcriptText: body.transcriptText,
      transcriptMetadata: body.transcriptMetadata,
      sourceYoutubeUrl: body.sourceYoutubeUrl,
      sourceYoutubeMetadata: body.sourceYoutubeMetadata,
      excerptSlug: body.excerptSlug,
      platform: body.platform,
      platformAccount: body.platformAccount,
      musicMood: body.musicMood,
      musicAvoid: body.musicAvoid,
      igCaption: body.igCaption,
      hashtags: body.hashtags,
      mentions: body.mentions,
      validateArtifacts: body.validateArtifacts,
      copyFields: body.copyFields,
      checklists: body.checklists,
      links: body.links,
    });

    return NextResponse.json(redactSecretsForMcp(card), { status: 201 });
  } catch (err) {
    if (err instanceof WorkflowValidationError) {
      return NextResponse.json(
        redactSecretsForMcp({ error: err.message, ...err.details }),
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create card" },
      { status: 400 }
    );
  }
}
