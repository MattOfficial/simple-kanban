import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createCard, searchCards } from "@/lib/services/card-service";
import { getWorkspaceContextForGroup } from "@/lib/services/workspace-service";
import { requireAgentApiAuth } from "../_auth";
import type { CardPriority, CopyFieldType } from "@/types/database";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const gate = await requireAgentApiAuth(request, "read");
  if (!gate.ok) return gate.response;

  const sp = request.nextUrl.searchParams;
  const db = createAdminClient();

  const cards = await searchCards(db, gate.auth.groupId, {
    boardId: sp.get("boardId") || undefined,
    query: sp.get("query") || undefined,
    column: sp.get("column") || undefined,
    swimlane: sp.get("swimlane") || undefined,
    assignee: sp.get("assignee") || undefined,
    label: sp.get("label") || undefined,
    category: sp.get("category") || undefined,
    scheduledFrom: sp.get("scheduledFrom") || undefined,
    scheduledTo: sp.get("scheduledTo") || undefined,
    includeArchived: sp.get("includeArchived") === "true",
    limit: sp.get("limit") ? Number(sp.get("limit")) : undefined,
  });

  return NextResponse.json({ count: cards.length, cards });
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

    const card = await createCard(db, gate.auth.groupId, gate.actor, {
      boardId: ctx.active_board.id,
      columnId: col.id,
      swimlaneId,
      title: body.title,
      description: body.description,
      priority: body.priority,
      scheduledAt: body.scheduledAt,
      hasSpecificTime: body.hasSpecificTime,
      assigneeIds,
      labelIds,
      categoryIds,
      templateId: body.templateId ?? null,
      isCompleted: body.isCompleted,
      coverImageUrl: body.coverImageUrl,
      coverImageWidth: body.coverImageWidth,
      coverImageHeight: body.coverImageHeight,
      showCoverPreview: body.showCoverPreview,
      copyFields: body.copyFields,
      checklists: body.checklists,
      links: body.links,
    });

    return NextResponse.json(card, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create card" },
      { status: 400 }
    );
  }
}
