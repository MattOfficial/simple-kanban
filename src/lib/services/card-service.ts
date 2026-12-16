import crypto from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasCardSessionChanges, type CardSessionChanges } from "@/lib/card-session-batch";
import { dispatchNotifications, type NotifyPayload } from "@/lib/notifications/dispatch";
import { parseHostedImageInput } from "@/lib/hosted-image";
import {
  checkArtifactUrlReachability,
  clearReachabilityOnMetadata,
  computeIsCardOverdue,
  getEffectiveCoverUrl,
  INSTAGRAM_REEL_TEMPLATE_NAME,
  INSTAGRAM_REEL_TEMPLATE_PRESET,
  isValidStatusTransition,
  mergeArtifactMetadata,
  normalizeExcerptSlug,
  normalizeHashtags,
  normalizeMentions,
  normalizePublishedUrl,
  normalizeRfc3339WithTimezone,
  validateInstagramCaption,
  validatePublicHttpUrl,
  type ArtifactReachabilityResult,
} from "@/lib/publishing";
import { createAdminClient } from "@/lib/supabase/admin";
import { detectLinkProvider, formatScheduledBadge, normalizeTimeZone } from "@/lib/utils";
import {
  assertBoardInGroup,
  assertCardInGroup,
  logActivity,
  nextFractionalPosition,
  type ActorContext,
} from "./context";
import { autoArchiveExpiredCardsForGroup } from "./archive-service";
import { createCardTemplate, getGroupDirectory, hydrateCardsForBoard } from "./workspace-service";
import type {
  ArtifactMetadata,
  CardFull,
  CardPriority,
  CardWorkflowStatus,
  CopyField,
  CopyFieldType,
  GroupMember,
  SlimCardSummary,
  TemplateChecklistDef,
  TemplateCopyFieldDef,
} from "@/types/database";

export class WorkflowValidationError extends Error {
  details: Record<string, unknown>;
  constructor(message: string, details: Record<string, unknown>) {
    super(message);
    this.name = "WorkflowValidationError";
    this.details = details;
  }
}

export interface SearchCardsParams {
  boardId?: string;
  query?: string;
  column?: string;
  swimlane?: string;
  assignee?: string;
  assignedAgent?: string;
  label?: string;
  category?: string;
  status?: CardWorkflowStatus | CardWorkflowStatus[];
  readyOnly?: boolean;
  unclaimedOnly?: boolean;
  overdueOnly?: boolean;
  updatedSince?: string;
  scheduledFrom?: string;
  scheduledTo?: string;
  includeArchived?: boolean;
  slim?: boolean;
  limit?: number;
}

export async function getCardFull(
  db: SupabaseClient,
  groupId: string,
  cardId: string
): Promise<CardFull> {
  const cardMeta = await assertCardInGroup(db, cardId, groupId);
  const [{ data: cardRow }, directory] = await Promise.all([
    db.from("cards").select("*").eq("id", cardMeta.id).single(),
    getGroupDirectory(db, groupId),
  ]);

  if (!cardRow) throw new Error("Card not found");

  const hydrated = await hydrateCardsForBoard(
    db,
    [cardRow as Record<string, unknown>],
    directory.members,
    directory.agents,
    directory.labels,
    directory.categories
  );

  return hydrated[0];
}

function toSlimCardSummary(
  card: CardFull,
  colMap: Map<string, { id: string; name: string }>,
  laneMap: Map<string, { id: string; name: string }>
): SlimCardSummary {
  const col = colMap.get(card.column_id) ?? null;
  const lane = card.swimlane_id ? laneMap.get(card.swimlane_id) ?? null : null;
  const hasVideo = Boolean(card.video_url);
  const coverUrl = getEffectiveCoverUrl(card);
  const hasCover = Boolean(coverUrl);
  const hasTranscript = Boolean(
    card.transcript_url ||
      card.transcript_text ||
      card.copy_fields.some((cf) => cf.field_key === "transcript" && cf.content.trim())
  );
  const hasSourceYt = Boolean(card.source_youtube_url);
  const hasIgCaption = Boolean(
    card.copy_fields.some((cf) => cf.field_key === "ig_caption" && cf.content.trim()) ||
      card.final_caption?.trim()
  );

  return {
    id: card.id,
    title: card.title,
    status: card.status ?? "draft",
    column: col ? { id: col.id, name: col.name } : null,
    swimlane: lane ? { id: lane.id, name: lane.name } : null,
    publish_at: card.publish_at ?? null,
    publish_at_is_hard_deadline: Boolean(card.publish_at_is_hard_deadline),
    is_overdue: computeIsCardOverdue(card),
    assigned_agent: card.assigned_agent
      ? { id: card.assigned_agent.id, name: card.assigned_agent.name }
      : null,
    claimed_by_agent_id: card.claimed_by_agent_id ?? null,
    claim_expires_at: card.claim_expires_at ?? null,
    excerpt_slug: card.excerpt_slug ?? null,
    updated_at: card.updated_at,
    artifacts: {
      has_video: hasVideo,
      has_cover: hasCover,
      has_transcript: hasTranscript,
      has_source_youtube: hasSourceYt,
      has_ig_caption: hasIgCaption,
      all_required_present: hasVideo && hasCover && hasIgCaption && hasSourceYt,
      all_required_validated: Boolean(
        hasVideo &&
          hasCover &&
          hasIgCaption &&
          hasSourceYt &&
          card.video_metadata?.reachable === true &&
          card.cover_metadata?.reachable === true &&
          card.source_youtube_metadata?.reachable === true
      ),
    },
  };
}

export async function searchCards(
  db: SupabaseClient,
  groupId: string,
  params: SearchCardsParams & { slim: true }
): Promise<SlimCardSummary[]>;
export async function searchCards(
  db: SupabaseClient,
  groupId: string,
  params: SearchCardsParams
): Promise<CardFull[]>;
export async function searchCards(
  db: SupabaseClient,
  groupId: string,
  params: SearchCardsParams
): Promise<CardFull[] | SlimCardSummary[]> {
  const { data: boards } = await db
    .from("boards")
    .select("id")
    .eq("group_id", groupId)
    .eq("is_archived", false);

  const allowedBoardIds = (boards ?? []).map((b) => String(b.id));
  if (allowedBoardIds.length === 0) return [];

  const targetBoardIds = params.boardId
    ? allowedBoardIds.filter((id) => id === params.boardId)
    : allowedBoardIds;

  if (targetBoardIds.length === 0) return [];

  if (!params.includeArchived) {
    await autoArchiveExpiredCardsForGroup(db, groupId, params.boardId);
  }

  let queryBuilder = db.from("cards").select("*").in("board_id", targetBoardIds);

  if (!params.includeArchived) {
    queryBuilder = queryBuilder.eq("is_archived", false);
  }
  if (params.scheduledFrom) {
    queryBuilder = queryBuilder.gte("scheduled_at", params.scheduledFrom);
  }
  if (params.scheduledTo) {
    queryBuilder = queryBuilder.lte("scheduled_at", params.scheduledTo);
  }

  const [{ data: cardRows }, directory, { data: cols }, { data: lanes }] = await Promise.all([
    queryBuilder.order("position", { ascending: true }),
    getGroupDirectory(db, groupId),
    db.from("columns").select("*").in("board_id", targetBoardIds),
    db.from("swimlanes").select("*").in("board_id", targetBoardIds),
  ]);

  let filteredRows = (cardRows ?? []) as Record<string, unknown>[];

  if (params.updatedSince) {
    const sinceMs = Date.parse(params.updatedSince);
    filteredRows = filteredRows.filter((r) => {
      const u = String(r.updated_at ?? "");
      if (Number.isFinite(sinceMs)) {
        const uMs = Date.parse(u);
        return Number.isFinite(uMs) ? uMs > sinceMs : u > params.updatedSince!;
      }
      return u > params.updatedSince!;
    });
  }

  if (params.readyOnly) {
    filteredRows = filteredRows.filter(
      (r) => ((r.status as string | null) ?? "draft") === "ready_for_music"
    );
  } else if (params.status) {
    const statusList = Array.isArray(params.status) ? params.status : [params.status];
    const allowedStatuses = new Set(statusList);
    filteredRows = filteredRows.filter((r) =>
      allowedStatuses.has(((r.status as CardWorkflowStatus | null) ?? "draft"))
    );
  }

  if (params.unclaimedOnly) {
    const nowMs = Date.now();
    filteredRows = filteredRows.filter((r) => {
      if (!r.claimed_by_agent_id) return true;
      if (!r.claim_expires_at) return false;
      const exp = Date.parse(String(r.claim_expires_at));
      return Number.isFinite(exp) && exp < nowMs;
    });
  }

  if (params.overdueOnly) {
    const nowMs = Date.now();
    filteredRows = filteredRows.filter((r) =>
      computeIsCardOverdue(
        {
          publish_at: (r.publish_at as string | null) ?? null,
          status: (r.status as string | null) ?? "draft",
          is_archived: Boolean(r.is_archived),
          completed_at: (r.completed_at as string | null) ?? null,
        },
        nowMs
      )
    );
  }

  if (params.column) {
    const colTarget = params.column.trim().toLowerCase();
    const matchedColIds = new Set(
      (cols ?? [])
        .filter((c) => c.id === params.column || c.name.toLowerCase() === colTarget)
        .map((c) => c.id)
    );
    filteredRows = filteredRows.filter((c) => matchedColIds.has(String(c.column_id)));
  }

  if (params.swimlane) {
    const laneTarget = params.swimlane.trim().toLowerCase();
    if (laneTarget === "none" || laneTarget === "unassigned") {
      filteredRows = filteredRows.filter((c) => !c.swimlane_id);
    } else {
      const matchedLaneIds = new Set(
        (lanes ?? [])
          .filter((l) => l.id === params.swimlane || l.name.toLowerCase() === laneTarget)
          .map((l) => l.id)
      );
      filteredRows = filteredRows.filter(
        (c) => c.swimlane_id && matchedLaneIds.has(String(c.swimlane_id))
      );
    }
  }

  if (params.assignedAgent) {
    const target = params.assignedAgent.trim().toLowerCase();
    if (target === "unassigned") {
      filteredRows = filteredRows.filter((r) => !r.assigned_agent_id);
    } else {
      const agentIds = new Set(
        directory.agents
          .filter((a) => a.id === params.assignedAgent || a.name.toLowerCase().includes(target))
          .map((a) => a.id)
      );
      filteredRows = filteredRows.filter(
        (r) => r.assigned_agent_id && agentIds.has(String(r.assigned_agent_id))
      );
    }
  }

  const colMap = new Map((cols ?? []).map((c) => [String(c.id), { id: String(c.id), name: String(c.name) }]));
  const laneMap = new Map(
    (lanes ?? []).map((l) => [String(l.id), { id: String(l.id), name: String(l.name) }])
  );

  // In slim mode without deep-relation filters (query/assignee/label/category), skip comments/checklists/attachments signing
  const needsDeepRelationHydration = Boolean(
    params.query || params.assignee || params.label || params.category
  );

  let cards: CardFull[];
  if (params.slim && !needsDeepRelationHydration && filteredRows.length > 0) {
    const ids = filteredRows.map((r) => String(r.id));
    const { data: slimCopyFields } = await db
      .from("card_copy_fields")
      .select("card_id, field_key, content")
      .in("card_id", ids);
    const agentMap = new Map(directory.agents.map((a) => [a.id, a]));
    const cfByCard = new Map<string, CopyField[]>();
    for (const row of (slimCopyFields ?? []) as CopyField[]) {
      const list = cfByCard.get(row.card_id) ?? [];
      list.push(row);
      cfByCard.set(row.card_id, list);
    }
    const limit = Math.min(Math.max(params.limit ?? 50, 1), 200);
    return filteredRows.slice(0, limit).map((r) => {
      const cid = String(r.id);
      const pseudoCard: CardFull = {
        ...(r as unknown as CardFull),
        status: ((r.status as CardWorkflowStatus | null) ?? "draft"),
        assigned_agent: r.assigned_agent_id ? agentMap.get(String(r.assigned_agent_id)) ?? null : null,
        copy_fields: cfByCard.get(cid) ?? [],
      };
      return toSlimCardSummary(pseudoCard, colMap, laneMap);
    });
  }

  cards = await hydrateCardsForBoard(
    db,
    filteredRows,
    directory.members,
    directory.agents,
    directory.labels,
    directory.categories
  );

  if (params.assignee) {
    const target = params.assignee.trim().toLowerCase();
    if (target === "unassigned") {
      cards = cards.filter((c) => c.assignees.length === 0 && !c.assigned_agent_id);
    } else {
      cards = cards.filter(
        (c) =>
          c.assignees.some(
            (u) =>
              u.id === params.assignee ||
              u.email.toLowerCase() === target ||
              u.display_name.toLowerCase().includes(target)
          ) ||
          (c.assigned_agent &&
            (c.assigned_agent.id === params.assignee ||
              c.assigned_agent.name.toLowerCase().includes(target)))
      );
    }
  }

  if (params.label) {
    const target = params.label.trim().toLowerCase();
    cards = cards.filter((c) =>
      c.labels.some((l) => l.id === params.label || l.name.toLowerCase() === target)
    );
  }

  if (params.category) {
    const target = params.category.trim().toLowerCase();
    cards = cards.filter((c) =>
      c.categories.some((cat) => cat.id === params.category || cat.name.toLowerCase() === target)
    );
  }

  if (params.query) {
    const q = params.query.trim().toLowerCase();
    cards = cards.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.copy_fields.some(
          (cf) => cf.content.toLowerCase().includes(q) || cf.label.toLowerCase().includes(q)
        )
    );
  }

  const limit = Math.min(Math.max(params.limit ?? 50, 1), 200);
  const sliced = cards.slice(0, limit);
  if (params.slim) {
    return sliced.map((c) => toSlimCardSummary(c, colMap, laneMap));
  }
  return sliced;
}

export interface CreateCardInput {
  boardId: string;
  columnId: string;
  swimlaneId?: string | null;
  title: string;
  description?: string;
  priority?: CardPriority;
  status?: CardWorkflowStatus;
  scheduledAt?: string | null;
  hasSpecificTime?: boolean;
  publishAt?: string | null;
  publishAtIsHardDeadline?: boolean;
  assigneeIds?: string[];
  assignedAgentId?: string | null;
  labelIds?: string[];
  categoryIds?: string[];
  templateId?: string | null;
  templateName?: string | null;
  isCompleted?: boolean;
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
  excerptSlug?: string | null;
  platform?: string | null;
  platformAccount?: string | null;
  musicMood?: string | null;
  musicAvoid?: string | null;
  igCaption?: string | null;
  hashtags?: string[] | string | null;
  mentions?: string[] | string | null;
  validateArtifacts?: boolean;
  fetchImpl?: typeof fetch;
  copyFields?: Array<{
    field_key: string;
    label: string;
    content: string;
    field_type?: CopyFieldType;
    char_limit?: number | null;
  }>;
  checklists?: Array<{ title: string; items: string[] }>;
  links?: Array<{ label: string; url: string }>;
}

function normalizeHostedCoverInput(params: {
  coverImageUrl?: string | null;
  coverImageWidth?: number | null;
  coverImageHeight?: number | null;
}): {
  url: string | null;
  width: number | null;
  height: number | null;
} {
  if (params.coverImageUrl === undefined || params.coverImageUrl === null) {
    return {
      url: null,
      width: params.coverImageWidth ?? null,
      height: params.coverImageHeight ?? null,
    };
  }

  const trimmed = params.coverImageUrl.trim();
  if (!trimmed) {
    return { url: null, width: null, height: null };
  }

  const parsed = parseHostedImageInput(trimmed);
  if (!parsed) {
    throw new Error(
      "Invalid hosted image URL. Paste an http(s) URL or Markdown image link."
    );
  }

  return {
    url: parsed.url,
    width: params.coverImageWidth ?? parsed.width,
    height: params.coverImageHeight ?? parsed.height,
  };
}

function getOptionalAdminClient(fallbackDb: SupabaseClient): SupabaseClient {
  try {
    return createAdminClient();
  } catch {
    return fallbackDb;
  }
}

async function publishCoverBytesToStorage(
  db: SupabaseClient,
  groupId: string,
  cardId: string,
  fileName: string,
  mimeType: string,
  bytes: Uint8Array
): Promise<{ publicUrl: string | null; storagePath: string }> {
  const storageClient = getOptionalAdminClient(db);
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, "_") || "cover.png";
  const storagePath = `${groupId}/${cardId}/${Date.now()}-${safeName}`;

  const tryPublicUpload = async () => {
    const uploadRes = await storageClient.storage
      .from("card-covers")
      .upload(storagePath, bytes, { contentType: mimeType, upsert: true });
    if (uploadRes.error) return null;
    const pub = storageClient.storage.from("card-covers").getPublicUrl(storagePath);
    return pub?.data?.publicUrl ?? null;
  };

  let publicUrl = await tryPublicUpload();
  if (!publicUrl && typeof storageClient.storage.createBucket === "function") {
    await storageClient.storage.createBucket("card-covers", { public: true }).catch(() => {});
    publicUrl = await tryPublicUpload();
  }

  if (!publicUrl) {
    // Fall back to private card-assets bucket with long-lived signed URL if card-covers is unavailable
    await storageClient.storage
      .from("card-assets")
      .upload(storagePath, bytes, { contentType: mimeType, upsert: true })
      .catch(() => {});
    const signedRes = await storageClient.storage
      .from("card-assets")
      .createSignedUrl(storagePath, 60 * 60 * 24 * 365)
      .catch(() => null);
    publicUrl = signedRes?.data?.signedUrl ?? null;
  }

  return { publicUrl, storagePath };
}

export async function syncCoverFromAttachment(
  db: SupabaseClient,
  groupId: string,
  cardId: string,
  attachmentId: string
): Promise<{
  coverUrl: string | null;
  coverMetadata: ArtifactMetadata | null;
}> {
  const { data: att } = await db
    .from("card_attachments")
    .select("*")
    .eq("id", attachmentId)
    .eq("card_id", cardId)
    .maybeSingle();

  if (!att) return { coverUrl: null, coverMetadata: null };
  const mimeType = String(att.mime_type ?? "image/png");
  if (!mimeType.startsWith("image/")) {
    return { coverUrl: null, coverMetadata: null };
  }

  const storageClient = getOptionalAdminClient(db);
  const storagePath = String(att.storage_path);
  let coverUrl: string | null = null;
  let sha256: string | null = null;

  const bucket = storageClient.storage.from("card-assets") as unknown as {
    download?: (path: string) => Promise<{ data: Blob | null; error: unknown }>;
    createSignedUrl?: (path: string, expiresIn: number) => Promise<{ data?: { signedUrl?: string } }>;
  };

  if (typeof bucket.download === "function") {
    const dl = await bucket.download(storagePath).catch(() => null);
    if (dl?.data) {
      const buf = new Uint8Array(await dl.data.arrayBuffer());
      sha256 = crypto.createHash("sha256").update(buf).digest("hex");
      const pub = await publishCoverBytesToStorage(
        db,
        groupId,
        cardId,
        String(att.file_name || "cover.png"),
        mimeType,
        buf
      );
      coverUrl = pub.publicUrl;
    }
  }

  if (!coverUrl && typeof bucket.createSignedUrl === "function") {
    const signed = await bucket.createSignedUrl(storagePath, 60 * 60 * 24 * 365).catch(() => null);
    coverUrl = signed?.data?.signedUrl ?? null;
  }

  const checkedAt = new Date().toISOString();
  const coverMetadata: ArtifactMetadata = {
    file_name: String(att.file_name || "cover.png"),
    mime_type: mimeType,
    size_bytes: typeof att.size_bytes === "number" ? att.size_bytes : null,
    sha256,
    reachable: coverUrl ? true : null,
    status_code: coverUrl ? 200 : null,
    checked_at: coverUrl ? checkedAt : null,
    error: null,
  };

  if (coverUrl) {
    await db
      .from("cards")
      .update({
        cover_attachment_id: attachmentId,
        cover_url: coverUrl,
        cover_image_url: coverUrl,
        cover_metadata: coverMetadata,
      })
      .eq("id", cardId);
  }

  return { coverUrl, coverMetadata };
}

export async function attachCardCover(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string,
  input: {
    url?: string;
    contentBase64?: string;
    fileName?: string;
    mimeType?: string;
    width?: number | null;
    height?: number | null;
    showCoverPreview?: boolean;
  }
): Promise<CardFull> {
  const existing = await assertCardInGroup(db, cardId, groupId);
  let coverUrl: string | null = null;
  let coverMeta: ArtifactMetadata | null = null;

  if (input.contentBase64) {
    const cleanB64 = input.contentBase64.replace(/^data:[^;]+;base64,/, "").trim();
    const bytes = Buffer.from(cleanB64, "base64");
    if (bytes.length === 0) {
      throw new Error("Cover image content_base64 decoded to empty bytes.");
    }
    const mimeType = (input.mimeType || "image/png").trim().toLowerCase();
    if (!mimeType.startsWith("image/")) {
      throw new Error(`Cover mime_type must be image/* (received "${mimeType}").`);
    }
    const fileName = input.fileName?.trim() || "cover.png";
    const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
    const uploaded = await publishCoverBytesToStorage(
      db,
      groupId,
      cardId,
      fileName,
      mimeType,
      bytes
    );
    if (!uploaded.publicUrl) {
      throw new Error("Failed to host cover image in storage.");
    }
    coverUrl = uploaded.publicUrl;
    coverMeta = {
      file_name: fileName,
      mime_type: mimeType,
      size_bytes: bytes.length,
      width: input.width ?? null,
      height: input.height ?? null,
      sha256,
      reachable: true,
      status_code: 200,
      checked_at: new Date().toISOString(),
      error: null,
    };
  } else if (input.url) {
    const normalized = normalizeHostedCoverInput({
      coverImageUrl: input.url,
      coverImageWidth: input.width,
      coverImageHeight: input.height,
    });
    coverUrl = normalized.url;
    coverMeta = {
      file_name: input.fileName?.trim() || null,
      mime_type: input.mimeType ?? null,
      width: normalized.width,
      height: normalized.height,
      reachable: null,
      checked_at: null,
      error: null,
    };
  } else {
    throw new Error("Provide either url or content_base64 to attach a cover.");
  }

  const updateData: Record<string, unknown> = {
    cover_url: coverUrl,
    cover_image_url: coverUrl,
    cover_metadata: coverMeta,
    show_cover_preview: input.showCoverPreview ?? true,
  };
  if (input.width !== undefined) updateData.cover_image_width = input.width;
  if (input.height !== undefined) updateData.cover_image_height = input.height;

  const { error } = await db.from("cards").update(updateData).eq("id", cardId);
  if (error) throw new Error(error.message);

  await logActivity(db, {
    groupId,
    boardId: existing.board_id,
    cardId,
    actor,
    action: "card.cover_attached",
    metadata: { cover_url: coverUrl },
  });

  return getCardFull(db, groupId, cardId);
}

export async function validateCardArtifacts(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string,
  options?: { fetchImpl?: typeof fetch }
): Promise<{
  card_id: string;
  valid: boolean;
  missing_or_invalid: Array<{ field: string; reason: string }>;
  results: Partial<
    Record<"video_url" | "cover_url" | "transcript_url" | "source_youtube_url", ArtifactReachabilityResult>
  >;
  card: CardFull;
}> {
  const card = await getCardFull(db, groupId, cardId);
  const coverUrl = getEffectiveCoverUrl(card);

  const checks: Array<{
    field: "video_url" | "cover_url" | "transcript_url" | "source_youtube_url";
    kind: "video" | "cover" | "transcript" | "source_youtube";
    metaColumn: "video_metadata" | "cover_metadata" | "transcript_metadata" | "source_youtube_metadata";
    url: string | null;
    existingMeta: ArtifactMetadata | null;
  }> = [
    {
      field: "video_url",
      kind: "video",
      metaColumn: "video_metadata",
      url: card.video_url,
      existingMeta: card.video_metadata,
    },
    {
      field: "cover_url",
      kind: "cover",
      metaColumn: "cover_metadata",
      url: coverUrl,
      existingMeta: card.cover_metadata,
    },
    {
      field: "transcript_url",
      kind: "transcript",
      metaColumn: "transcript_metadata",
      url: card.transcript_url,
      existingMeta: card.transcript_metadata,
    },
    {
      field: "source_youtube_url",
      kind: "source_youtube",
      metaColumn: "source_youtube_metadata",
      url: card.source_youtube_url,
      existingMeta: card.source_youtube_metadata,
    },
  ];

  const results: Partial<
    Record<"video_url" | "cover_url" | "transcript_url" | "source_youtube_url", ArtifactReachabilityResult>
  > = {};
  const missingOrInvalid: Array<{ field: string; reason: string }> = [];
  const metadataPatch: Record<string, unknown> = {};

  await Promise.all(
    checks.map(async (item) => {
      if (!item.url) return;
      const report = await checkArtifactUrlReachability(item.kind, item.url, {
        fetchImpl: options?.fetchImpl,
      });
      results[item.field] = report;
      metadataPatch[item.metaColumn] = mergeArtifactMetadata(item.existingMeta, report);
      if (!report.reachable) {
        missingOrInvalid.push({
          field: item.field,
          reason: report.error || "URL is not reachable",
        });
      }
    })
  );

  if (Object.keys(metadataPatch).length > 0) {
    const { error } = await db.from("cards").update(metadataPatch).eq("id", cardId);
    if (error) throw new Error(error.message);
  }

  await logActivity(db, {
    groupId,
    boardId: card.board_id,
    cardId,
    actor,
    action: "card.artifacts_validated",
    metadata: { valid: missingOrInvalid.length === 0, issues: missingOrInvalid },
  });

  const updated = await getCardFull(db, groupId, cardId);
  return {
    card_id: cardId,
    valid: missingOrInvalid.length === 0,
    missing_or_invalid: missingOrInvalid,
    results,
    card: updated,
  };
}

async function evaluateReadyForMusicGate(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  card: CardFull,
  options?: { fetchImpl?: typeof fetch }
): Promise<void> {
  const missing: Array<{ field: string; reason: string }> = [];
  const effectiveCoverUrl = getEffectiveCoverUrl(card);
  const igCaption =
    card.copy_fields.find((cf) => cf.field_key === "ig_caption")?.content?.trim() ?? "";

  if (!card.video_url?.trim()) {
    missing.push({ field: "video_url", reason: "video_url is missing" });
  }
  if (!effectiveCoverUrl?.trim()) {
    missing.push({ field: "cover_url", reason: "cover_url is missing" });
  }
  if (!igCaption) {
    missing.push({ field: "ig_caption", reason: "ig_caption copy field is missing or empty" });
  } else if (igCaption.length > 2200) {
    missing.push({
      field: "ig_caption",
      reason: `ig_caption is ${igCaption.length} characters, exceeding Instagram's 2,200-character limit`,
    });
  }
  if (!card.source_youtube_url?.trim()) {
    missing.push({ field: "source_youtube_url", reason: "source_youtube_url is missing" });
  }

  // Re-validate any present required URL that isn't already confirmed reachable
  const urlsToValidate: Array<{
    field: "video_url" | "cover_url" | "source_youtube_url";
    kind: "video" | "cover" | "source_youtube";
    metaColumn: "video_metadata" | "cover_metadata" | "source_youtube_metadata";
    url: string | null;
    meta: ArtifactMetadata | null;
  }> = [
    {
      field: "video_url",
      kind: "video",
      metaColumn: "video_metadata",
      url: card.video_url,
      meta: card.video_metadata,
    },
    {
      field: "cover_url",
      kind: "cover",
      metaColumn: "cover_metadata",
      url: effectiveCoverUrl,
      meta: card.cover_metadata,
    },
    {
      field: "source_youtube_url",
      kind: "source_youtube",
      metaColumn: "source_youtube_metadata",
      url: card.source_youtube_url,
      meta: card.source_youtube_metadata,
    },
  ];

  const metaUpdates: Record<string, unknown> = {};
  await Promise.all(
    urlsToValidate.map(async (item) => {
      if (!item.url?.trim()) return;
      if (item.meta?.reachable === true) return;
      const report = await checkArtifactUrlReachability(item.kind, item.url, {
        fetchImpl: options?.fetchImpl,
      });
      metaUpdates[item.metaColumn] = mergeArtifactMetadata(item.meta, report);
      if (!report.reachable) {
        missing.push({
          field: item.field,
          reason: `not reachable (${report.error || "unauthenticated fetch failed"})`,
        });
      }
    })
  );

  if (Object.keys(metaUpdates).length > 0) {
    await db.from("cards").update(metaUpdates).eq("id", card.id);
    if (missing.length > 0) {
      await logActivity(db, {
        groupId,
        boardId: card.board_id,
        cardId: card.id,
        actor,
        action: "card.artifacts_validated",
        metadata: { valid: false, issues: missing },
      });
    }
  }

  if (missing.length > 0) {
    const summary = missing.map((m) => `${m.field}: ${m.reason}`).join("; ");
    throw new WorkflowValidationError(
      `Cannot transition card to ready_for_music — missing or unvalidated requirements: ${summary}`,
      {
        current_status: card.status,
        target_status: "ready_for_music",
        missing,
      }
    );
  }
}

export async function createCard(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  input: CreateCardInput
): Promise<CardFull> {
  await assertBoardInGroup(db, input.boardId, groupId);

  const [{ data: existingInCol }, { data: targetCol }] = await Promise.all([
    db
      .from("cards")
      .select("position")
      .eq("column_id", input.columnId)
      .eq("is_archived", false),
    db
      .from("columns")
      .select("id, is_done_column")
      .eq("id", input.columnId)
      .maybeSingle(),
  ]);

  const position = nextFractionalPosition((existingInCol ?? []).map((r) => Number(r.position)));
  const completedAt =
    input.isCompleted || Boolean(targetCol?.is_done_column) ? new Date().toISOString() : null;

  // Optional template merge (including built-in Instagram Reel preset fallback)
  let labelIds = [...(input.labelIds ?? [])];
  let categoryIds = [...(input.categoryIds ?? [])];
  let descriptionText = input.description ?? "";
  const copyFieldsToCreate = [...(input.copyFields ?? [])];
  let checklistsToCreate = [...(input.checklists ?? [])];
  let templateDefaults: Record<string, unknown> = {};

  let resolvedTpl: Record<string, unknown> | null = null;
  if (input.templateId) {
    const { data: tpl } = await db
      .from("card_templates")
      .select("*")
      .eq("id", input.templateId)
      .eq("board_id", input.boardId)
      .maybeSingle();
    resolvedTpl = (tpl as Record<string, unknown> | null) ?? null;
  } else if (input.templateName) {
    const { data: boardTpls } = await db
      .from("card_templates")
      .select("*")
      .eq("board_id", input.boardId);
    const lowerTpl = input.templateName.trim().toLowerCase();
    resolvedTpl =
      ((boardTpls ?? []) as Record<string, unknown>[]).find(
        (t) => String(t.name).trim().toLowerCase() === lowerTpl
      ) ?? null;
    if (!resolvedTpl && lowerTpl === INSTAGRAM_REEL_TEMPLATE_NAME.toLowerCase()) {
      resolvedTpl = {
        default_description: INSTAGRAM_REEL_TEMPLATE_PRESET.default_description,
        default_label_ids: [],
        default_category_ids: [],
        default_copy_fields: INSTAGRAM_REEL_TEMPLATE_PRESET.default_copy_fields,
        default_checklists: INSTAGRAM_REEL_TEMPLATE_PRESET.default_checklists,
        default_fields: INSTAGRAM_REEL_TEMPLATE_PRESET.default_fields,
      };
    }
  }

  if (resolvedTpl) {
    labelIds = [...new Set([...labelIds, ...((resolvedTpl.default_label_ids as string[]) ?? [])])];
    categoryIds = [
      ...new Set([...categoryIds, ...((resolvedTpl.default_category_ids as string[]) ?? [])]),
    ];
    if (
      !descriptionText.trim() &&
      typeof resolvedTpl.default_description === "string" &&
      resolvedTpl.default_description
    ) {
      descriptionText = resolvedTpl.default_description;
    }
    const existingKeys = new Set(copyFieldsToCreate.map((cf) => cf.field_key));
    const tplFields = (resolvedTpl.default_copy_fields as TemplateCopyFieldDef[]) ?? [];
    for (const f of tplFields) {
      if (!existingKeys.has(f.field_key)) {
        copyFieldsToCreate.push({
          field_key: f.field_key,
          label: f.label,
          content: f.default_value ?? "",
          field_type: f.field_type,
          char_limit: f.char_limit,
        });
      }
    }
    const tplChecklists = (resolvedTpl.default_checklists as TemplateChecklistDef[]) ?? [];
    if (checklistsToCreate.length === 0) {
      checklistsToCreate = tplChecklists;
    }
    if (resolvedTpl.default_fields && typeof resolvedTpl.default_fields === "object") {
      templateDefaults = resolvedTpl.default_fields as Record<string, unknown>;
    }
  }

  const rawCoverInput = input.coverImageUrl ?? input.coverUrl;
  const hasHostedCoverInput =
    rawCoverInput !== undefined && rawCoverInput !== null && rawCoverInput.trim() !== "";
  const normalizedCover = hasHostedCoverInput
    ? normalizeHostedCoverInput({
        coverImageUrl: rawCoverInput,
        coverImageWidth: input.coverImageWidth ?? input.coverMetadata?.width ?? null,
        coverImageHeight: input.coverImageHeight ?? input.coverMetadata?.height ?? null,
      })
    : { url: null, width: null, height: null };

  const normalizedPublishAt = input.publishAt
    ? normalizeRfc3339WithTimezone(input.publishAt, "publish_at")
    : null;
  const effectiveScheduledAt =
    input.scheduledAt !== undefined ? input.scheduledAt : normalizedPublishAt;
  const effectiveHasSpecificTime =
    input.hasSpecificTime !== undefined ? input.hasSpecificTime : Boolean(normalizedPublishAt);

  const normalizedHashtags =
    input.hashtags !== undefined && input.hashtags !== null ? normalizeHashtags(input.hashtags) : [];
  const normalizedMentions =
    input.mentions !== undefined && input.mentions !== null ? normalizeMentions(input.mentions) : [];
  const normalizedExcerptSlug =
    input.excerptSlug !== undefined && input.excerptSlug !== null && input.excerptSlug.trim() !== ""
      ? normalizeExcerptSlug(input.excerptSlug)
      : null;

  const upsertInlineCopyField = (
    key: string,
    label: string,
    content: string,
    fieldType: CopyFieldType,
    charLimit: number | null = null
  ) => {
    const existingIdx = copyFieldsToCreate.findIndex((cf) => cf.field_key === key);
    if (existingIdx >= 0) {
      copyFieldsToCreate[existingIdx] = {
        ...copyFieldsToCreate[existingIdx],
        content,
      };
    } else {
      copyFieldsToCreate.push({
        field_key: key,
        label,
        content,
        field_type: fieldType,
        char_limit: charLimit,
      });
    }
  };

  if (input.igCaption !== undefined && input.igCaption !== null) {
    upsertInlineCopyField("ig_caption", "Instagram Caption", input.igCaption, "multiline", 2200);
  }
  if (input.hashtags !== undefined && input.hashtags !== null && normalizedHashtags.length > 0) {
    if (!copyFieldsToCreate.some((cf) => cf.field_key === "hashtags" && cf.content.trim())) {
      upsertInlineCopyField("hashtags", "Hashtags", normalizedHashtags.join(" "), "hashtags");
    }
  }
  if (input.musicMood !== undefined && input.musicMood !== null) {
    upsertInlineCopyField("music_mood", "Music Mood", input.musicMood, "short_text", 300);
  }
  if (input.transcriptText !== undefined && input.transcriptText !== null) {
    upsertInlineCopyField("transcript", "Transcript", input.transcriptText, "multiline");
  }

  const initialStatus =
    input.status ??
    ((templateDefaults.status as CardWorkflowStatus | undefined) ?? "draft");
  if (initialStatus === "published") {
    throw new WorkflowValidationError(
      "Cards cannot be created directly in published status; create as draft/approved and use record_publish.",
      { target_status: "published" }
    );
  }
  if (initialStatus === "scheduled" && !normalizedPublishAt) {
    throw new WorkflowValidationError("scheduled status requires publish_at.", {
      target_status: "scheduled",
      missing: [{ field: "publish_at", reason: "publish_at is required when status is scheduled" }],
    });
  }

  const insertPayload: Record<string, unknown> = {
    board_id: input.boardId,
    column_id: input.columnId,
    swimlane_id: input.swimlaneId ?? null,
    position,
    title: input.title.trim(),
    description: descriptionText,
    priority: input.priority ?? "medium",
    status: initialStatus === "ready_for_music" ? "draft" : initialStatus,
    scheduled_at: effectiveScheduledAt ?? null,
    has_specific_time: effectiveHasSpecificTime,
    publish_at: normalizedPublishAt,
    publish_at_is_hard_deadline:
      input.publishAtIsHardDeadline ??
      Boolean(templateDefaults.publish_at_is_hard_deadline ?? false),
    completed_at: completedAt,
    archived_at: null,
    created_by_user_id: actor.kind === "user" ? actor.userId : null,
    created_by_agent_id: actor.kind === "agent" ? actor.agentId : null,
    assigned_agent_id: input.assignedAgentId ?? null,
    video_url: input.videoUrl?.trim() || null,
    video_metadata: input.videoMetadata ?? null,
    cover_url: normalizedCover.url,
    cover_metadata: input.coverMetadata ?? null,
    transcript_url: input.transcriptUrl?.trim() || null,
    transcript_text: input.transcriptText ?? null,
    transcript_metadata: input.transcriptMetadata ?? null,
    source_youtube_url: input.sourceYoutubeUrl?.trim() || null,
    source_youtube_metadata: input.sourceYoutubeMetadata ?? null,
    excerpt_slug: normalizedExcerptSlug,
    platform: input.platform ?? (templateDefaults.platform as string | null | undefined) ?? null,
    platform_account:
      input.platformAccount ??
      (templateDefaults.platform_account as string | null | undefined) ??
      null,
    music_mood: input.musicMood ?? null,
    music_avoid: input.musicAvoid ?? null,
    hashtags: normalizedHashtags,
    mentions: normalizedMentions,
  };

  if (normalizedCover.url) {
    insertPayload.cover_image_url = normalizedCover.url;
    insertPayload.cover_image_width = normalizedCover.width;
    insertPayload.cover_image_height = normalizedCover.height;
    insertPayload.show_cover_preview = input.showCoverPreview ?? true;
  } else if (input.showCoverPreview !== undefined) {
    insertPayload.show_cover_preview = input.showCoverPreview;
  }

  const { data: card, error } = await db
    .from("cards")
    .insert(insertPayload)
    .select("*")
    .single();

  if (error || !card) throw new Error(error?.message ?? "Failed to create card");

  const parallelInserts: PromiseLike<unknown>[] = [];

  if (input.assigneeIds && input.assigneeIds.length > 0) {
    parallelInserts.push(
      db
        .from("card_assignees")
        .insert(input.assigneeIds.map((uid) => ({ card_id: card.id, user_id: uid })))
    );
  }

  if (labelIds.length > 0) {
    parallelInserts.push(
      db.from("card_labels").insert(labelIds.map((lid) => ({ card_id: card.id, label_id: lid })))
    );
  }

  if (categoryIds.length > 0) {
    parallelInserts.push(
      db
        .from("card_categories")
        .insert(categoryIds.map((cid) => ({ card_id: card.id, category_id: cid })))
    );
  }

  if (copyFieldsToCreate.length > 0) {
    parallelInserts.push(
      db.from("card_copy_fields").insert(
        copyFieldsToCreate.map((cf, idx) => ({
          card_id: card.id,
          field_key: cf.field_key,
          label: cf.label,
          content: cf.content,
          field_type: cf.field_type ?? "multiline",
          char_limit: cf.char_limit ?? null,
          position: (idx + 1) * 1000,
        }))
      )
    );
  }

  if (input.links && input.links.length > 0) {
    parallelInserts.push(
      db.from("card_links").insert(
        input.links.map((lk, idx) => ({
          card_id: card.id,
          label: lk.label,
          url: lk.url,
          provider: detectLinkProvider(lk.url),
          position: (idx + 1) * 1000,
        }))
      )
    );
  }

  parallelInserts.push(
    logActivity(db, {
      groupId,
      boardId: input.boardId,
      cardId: card.id,
      actor,
      action: "card.created",
      metadata: { title: card.title, status: insertPayload.status },
    })
  );

  await Promise.all(parallelInserts);

  for (let i = 0; i < checklistsToCreate.length; i++) {
    const clDef = checklistsToCreate[i];
    const { data: cl } = await db
      .from("checklists")
      .insert({ card_id: card.id, title: clDef.title, position: (i + 1) * 1000 })
      .select("*")
      .single();

    if (cl && clDef.items.length > 0) {
      await db.from("checklist_items").insert(
        clDef.items.map((text, idx) => ({
          checklist_id: cl.id,
          text,
          position: (idx + 1) * 1000,
        }))
      );
    }
  }

  if (input.validateArtifacts) {
    await validateCardArtifacts(db, groupId, actor, card.id, { fetchImpl: input.fetchImpl });
  }

  if (initialStatus === "ready_for_music") {
    await transitionCardStatus(db, groupId, actor, card.id, {
      status: "ready_for_music",
      fetchImpl: input.fetchImpl,
    });
  }

  const actorName = actor.kind === "user" ? actor.displayName : `${actor.agentName} (AI)`;
  const allAssignees = [...new Set(input.assigneeIds ?? [])];
  const otherAssignees = allAssignees.filter(
    (uid) => actor.kind !== "user" || uid !== actor.userId
  );

  await dispatchNotifications({
    groupId,
    cardId: card.id,
    recipientUserIds: otherAssignees,
    type: otherAssignees.length > 0 ? "assigned" : actor.kind === "agent" ? "agent_update" : "moved",
    title:
      otherAssignees.length > 0 ? `Assigned: ${card.title}` : `New Ticket: ${card.title}`,
    body:
      otherAssignees.length > 0
        ? `${actorName} assigned you to "${card.title}".`
        : `${actorName} created "${card.title}".`,
    groupTitle:
      allAssignees.length > 0 ? `New Ticket Assigned: ${card.title}` : `New Ticket: ${card.title}`,
    groupBodyTemplate:
      allAssignees.length > 0
        ? `${actorName} created "${card.title}" and assigned it to {{mentions}}.`
        : undefined,
    mentionUserIds: allAssignees,
    actionPath: `/boards/${input.boardId}?card=${card.id}`,
    db,
  });

  return getCardFull(db, groupId, card.id);
}

async function notifyCardMoved(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string,
  boardId: string,
  cardTitle: string,
  targetColumnId: string,
  knownColumnName?: string
) {
  let colName = knownColumnName;
  if (!colName) {
    const { data: col } = await db
      .from("columns")
      .select("name")
      .eq("id", targetColumnId)
      .maybeSingle();
    colName = col?.name ?? undefined;
  }
  if (!colName) return;

  const { data: assignees } = await db
    .from("card_assignees")
    .select("user_id")
    .eq("card_id", cardId);
  const allAssigneeIds = [...new Set((assignees ?? []).map((a) => String(a.user_id)))];
  const recipientIds = allAssigneeIds.filter(
    (uid) => actor.kind !== "user" || uid !== actor.userId
  );

  const actorName = actor.kind === "user" ? actor.displayName : `${actor.agentName} (AI)`;
  await dispatchNotifications({
    groupId,
    cardId,
    recipientUserIds: recipientIds,
    type: "moved",
    title: `Moved to ${colName}: ${cardTitle}`,
    body: `${actorName} moved "${cardTitle}" to ${colName}.`,
    groupBodyTemplate:
      allAssigneeIds.length > 0
        ? `${actorName} moved "${cardTitle}" to ${colName} (Assigned: {{mentions}}).`
        : undefined,
    mentionUserIds: allAssigneeIds,
    actionPath: `/boards/${boardId}?card=${cardId}`,
    db,
  });
}

export async function updateCard(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string,
  patch: {
    title?: string;
    description?: string;
    priority?: CardPriority;
    status?: CardWorkflowStatus;
    columnId?: string;
    swimlaneId?: string | null;
    position?: number;
    scheduledAt?: string | null;
    hasSpecificTime?: boolean;
    publishAt?: string | null;
    publishAtIsHardDeadline?: boolean;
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
    fetchImpl?: typeof fetch;
    isCompleted?: boolean;
    isArchived?: boolean;
    assigneeIds?: string[];
    assignedAgentId?: string | null;
    labelIds?: string[];
    categoryIds?: string[];
  },
  options?: { notify?: boolean }
): Promise<CardFull> {
  const shouldNotify = options?.notify !== false;
  const currentCard = await getCardFull(db, groupId, cardId);
  const existing = {
    id: currentCard.id,
    board_id: currentCard.board_id,
    column_id: currentCard.column_id,
    title: currentCard.title,
    completed_at: currentCard.completed_at,
    is_archived: currentCard.is_archived,
  };

  const updateFields: Record<string, unknown> = {};
  if (patch.title !== undefined) updateFields.title = patch.title.trim();
  if (patch.description !== undefined) updateFields.description = patch.description;
  if (patch.priority !== undefined) updateFields.priority = patch.priority;
  if (patch.columnId !== undefined) updateFields.column_id = patch.columnId;
  if (patch.swimlaneId !== undefined) updateFields.swimlane_id = patch.swimlaneId;
  if (patch.position !== undefined) updateFields.position = patch.position;
  if (patch.scheduledAt !== undefined) updateFields.scheduled_at = patch.scheduledAt;
  if (patch.hasSpecificTime !== undefined) updateFields.has_specific_time = patch.hasSpecificTime;

  if (patch.publishAt !== undefined) {
    const normalizedPublishAt =
      patch.publishAt === null ? null : normalizeRfc3339WithTimezone(patch.publishAt, "publish_at");
    updateFields.publish_at = normalizedPublishAt;
    if (patch.scheduledAt === undefined) {
      updateFields.scheduled_at = normalizedPublishAt;
      if (normalizedPublishAt !== null && patch.hasSpecificTime === undefined) {
        updateFields.has_specific_time = true;
      }
    }
  }
  if (patch.publishAtIsHardDeadline !== undefined) {
    updateFields.publish_at_is_hard_deadline = patch.publishAtIsHardDeadline;
  }

  if (patch.coverAttachmentId !== undefined) {
    updateFields.cover_attachment_id = patch.coverAttachmentId;
  }

  const effectiveCoverInput =
    patch.coverImageUrl !== undefined ? patch.coverImageUrl : patch.coverUrl;
  if (effectiveCoverInput !== undefined) {
    const normalizedCover = normalizeHostedCoverInput({
      coverImageUrl: effectiveCoverInput,
      coverImageWidth: patch.coverImageWidth ?? patch.coverMetadata?.width ?? null,
      coverImageHeight: patch.coverImageHeight ?? patch.coverMetadata?.height ?? null,
    });
    updateFields.cover_image_url = normalizedCover.url;
    updateFields.cover_url = normalizedCover.url;
    updateFields.cover_image_width = normalizedCover.width;
    updateFields.cover_image_height = normalizedCover.height;
    if (patch.coverMetadata !== undefined) {
      updateFields.cover_metadata = patch.coverMetadata;
    } else if (normalizedCover.url !== currentCard.cover_url) {
      updateFields.cover_metadata = clearReachabilityOnMetadata(currentCard.cover_metadata);
    }
  } else {
    if (patch.coverImageWidth !== undefined) updateFields.cover_image_width = patch.coverImageWidth;
    if (patch.coverImageHeight !== undefined) updateFields.cover_image_height = patch.coverImageHeight;
    if (patch.coverMetadata !== undefined) updateFields.cover_metadata = patch.coverMetadata;
  }

  if (patch.videoUrl !== undefined) {
    const nextVideoUrl = patch.videoUrl?.trim() || null;
    updateFields.video_url = nextVideoUrl;
    if (patch.videoMetadata !== undefined) {
      updateFields.video_metadata = patch.videoMetadata;
    } else if (nextVideoUrl !== currentCard.video_url) {
      updateFields.video_metadata = clearReachabilityOnMetadata(currentCard.video_metadata);
    }
  } else if (patch.videoMetadata !== undefined) {
    updateFields.video_metadata = patch.videoMetadata;
  }

  if (patch.transcriptUrl !== undefined) {
    const nextTranscriptUrl = patch.transcriptUrl?.trim() || null;
    updateFields.transcript_url = nextTranscriptUrl;
    if (patch.transcriptMetadata !== undefined) {
      updateFields.transcript_metadata = patch.transcriptMetadata;
    } else if (nextTranscriptUrl !== currentCard.transcript_url) {
      updateFields.transcript_metadata = clearReachabilityOnMetadata(currentCard.transcript_metadata);
    }
  } else if (patch.transcriptMetadata !== undefined) {
    updateFields.transcript_metadata = patch.transcriptMetadata;
  }

  if (patch.transcriptText !== undefined) {
    updateFields.transcript_text = patch.transcriptText;
  }

  if (patch.sourceYoutubeUrl !== undefined) {
    const nextYtUrl = patch.sourceYoutubeUrl?.trim() || null;
    updateFields.source_youtube_url = nextYtUrl;
    if (patch.sourceYoutubeMetadata !== undefined) {
      updateFields.source_youtube_metadata = patch.sourceYoutubeMetadata;
    } else if (nextYtUrl !== currentCard.source_youtube_url) {
      updateFields.source_youtube_metadata = clearReachabilityOnMetadata(
        currentCard.source_youtube_metadata
      );
    }
  } else if (patch.sourceYoutubeMetadata !== undefined) {
    updateFields.source_youtube_metadata = patch.sourceYoutubeMetadata;
  }

  if (patch.approvalNote !== undefined) updateFields.approval_note = patch.approvalNote;
  if (patch.approvedBy !== undefined) updateFields.approved_by = patch.approvedBy;
  if (patch.excerptSlug !== undefined) {
    updateFields.excerpt_slug =
      patch.excerptSlug === null || patch.excerptSlug.trim() === ""
        ? null
        : normalizeExcerptSlug(patch.excerptSlug);
  }
  if (patch.platform !== undefined) updateFields.platform = patch.platform;
  if (patch.platformAccount !== undefined) updateFields.platform_account = patch.platformAccount;
  if (patch.musicMood !== undefined) updateFields.music_mood = patch.musicMood;
  if (patch.musicAvoid !== undefined) updateFields.music_avoid = patch.musicAvoid;
  if (patch.hashtags !== undefined) {
    updateFields.hashtags = patch.hashtags === null ? [] : normalizeHashtags(patch.hashtags);
  }
  if (patch.mentions !== undefined) {
    updateFields.mentions = patch.mentions === null ? [] : normalizeMentions(patch.mentions);
  }

  if (patch.showCoverPreview !== undefined) updateFields.show_cover_preview = patch.showCoverPreview;
  if (patch.assignedAgentId !== undefined) updateFields.assigned_agent_id = patch.assignedAgentId;

  const effectiveColumnId = patch.columnId ?? existing.column_id;
  let oldColIsDone = false;
  let newColIsDone = false;
  if (
    (patch.columnId !== undefined && patch.columnId !== existing.column_id) ||
    patch.isArchived !== undefined
  ) {
    const colIdsToCheck = [...new Set([existing.column_id, effectiveColumnId])];
    const { data: colRows } = await db
      .from("columns")
      .select("id, is_done_column")
      .in("id", colIdsToCheck);
    const colDoneMap = new Map(
      (colRows ?? []).map((c) => [String(c.id), Boolean(c.is_done_column)])
    );
    oldColIsDone = colDoneMap.get(existing.column_id) ?? false;
    newColIsDone = colDoneMap.get(effectiveColumnId) ?? false;
  }

  if (patch.columnId !== undefined && patch.columnId !== existing.column_id) {
    if (newColIsDone) {
      updateFields.completed_at = existing.completed_at ?? new Date().toISOString();
    } else if (oldColIsDone) {
      updateFields.completed_at = null;
    }
  }

  if (patch.isCompleted !== undefined) {
    updateFields.completed_at = patch.isCompleted
      ? existing.completed_at ?? new Date().toISOString()
      : null;
  }

  if (patch.isArchived !== undefined) {
    if (patch.isArchived) {
      updateFields.is_archived = true;
      updateFields.archived_at = new Date().toISOString();
    } else {
      updateFields.is_archived = false;
      updateFields.archived_at = null;
      if (patch.isCompleted === undefined) {
        updateFields.completed_at = newColIsDone ? new Date().toISOString() : null;
      } else if (patch.isCompleted) {
        updateFields.completed_at = new Date().toISOString();
      }
    }
  }

  if (Object.keys(updateFields).length > 0) {
    const { error } = await db.from("cards").update(updateFields).eq("id", cardId);
    if (error) throw new Error(error.message);
  }

  // Sync cover_url automatically when coverAttachmentId is set in UI/service
  if (
    patch.coverAttachmentId &&
    effectiveCoverInput === undefined &&
    patch.coverAttachmentId !== currentCard.cover_attachment_id
  ) {
    await syncCoverFromAttachment(db, groupId, cardId, patch.coverAttachmentId);
  } else if (
    patch.coverAttachmentId === null &&
    effectiveCoverInput === undefined &&
    currentCard.cover_attachment_id &&
    (!currentCard.cover_image_url || currentCard.cover_image_url === currentCard.cover_url)
  ) {
    await db
      .from("cards")
      .update({ cover_url: null, cover_image_url: null, cover_metadata: null })
      .eq("id", cardId);
  }

  const copyFieldsToSync: Array<{
    field_key: string;
    label: string;
    content: string;
    field_type: CopyFieldType;
    char_limit?: number | null;
  }> = [];
  if (patch.igCaption !== undefined && patch.igCaption !== null) {
    copyFieldsToSync.push({
      field_key: "ig_caption",
      label: "Instagram Caption",
      content: patch.igCaption,
      field_type: "multiline",
      char_limit: 2200,
    });
  }
  if (patch.hashtags !== undefined) {
    const tagArr = (updateFields.hashtags as string[] | undefined) ?? [];
    copyFieldsToSync.push({
      field_key: "hashtags",
      label: "Hashtags",
      content: tagArr.join(" "),
      field_type: "hashtags",
    });
  }
  if (patch.musicMood !== undefined && patch.musicMood !== null) {
    copyFieldsToSync.push({
      field_key: "music_mood",
      label: "Music Mood",
      content: patch.musicMood,
      field_type: "short_text",
      char_limit: 300,
    });
  }
  if (patch.transcriptText !== undefined && patch.transcriptText !== null) {
    copyFieldsToSync.push({
      field_key: "transcript",
      label: "Transcript",
      content: patch.transcriptText,
      field_type: "multiline",
    });
  }
  if (copyFieldsToSync.length > 0) {
    await upsertCopyFields(db, groupId, actor, cardId, copyFieldsToSync);
  }

  if (patch.assigneeIds !== undefined) {
    const { data: prevAssignees } = await db
      .from("card_assignees")
      .select("user_id")
      .eq("card_id", cardId);
    const prevSet = new Set((prevAssignees ?? []).map((a) => String(a.user_id)));

    await db.from("card_assignees").delete().eq("card_id", cardId);
    if (patch.assigneeIds.length > 0) {
      await db.from("card_assignees").insert(
        patch.assigneeIds.map((uid) => ({ card_id: cardId, user_id: uid }))
      );
    }

    const newlyAddedAll = [...new Set(patch.assigneeIds)].filter((uid) => !prevSet.has(uid));
    const newlyAddedOther = newlyAddedAll.filter(
      (uid) => actor.kind !== "user" || uid !== actor.userId
    );
    if (shouldNotify && newlyAddedAll.length > 0) {
      const cardTitle = patch.title ?? existing.title;
      const actorName = actor.kind === "user" ? actor.displayName : `${actor.agentName} (AI)`;
      await dispatchNotifications({
        groupId,
        cardId,
        recipientUserIds: newlyAddedOther,
        type: "assigned",
        title: `Assigned: ${cardTitle}`,
        body: `${actorName} assigned you to "${cardTitle}".`,
        groupBodyTemplate: `${actorName} assigned {{mentions}} to "${cardTitle}".`,
        mentionUserIds: newlyAddedAll,
        actionPath: `/boards/${existing.board_id}?card=${cardId}`,
        db,
      });
    }
  }

  if (patch.labelIds !== undefined) {
    await db.from("card_labels").delete().eq("card_id", cardId);
    if (patch.labelIds.length > 0) {
      await db.from("card_labels").insert(
        patch.labelIds.map((lid) => ({ card_id: cardId, label_id: lid }))
      );
    }
  }

  if (patch.categoryIds !== undefined) {
    await db.from("card_categories").delete().eq("card_id", cardId);
    if (patch.categoryIds.length > 0) {
      await db.from("card_categories").insert(
        patch.categoryIds.map((cid) => ({ card_id: cardId, category_id: cid }))
      );
    }
  }

  if (patch.validateArtifacts) {
    await validateCardArtifacts(db, groupId, actor, cardId, { fetchImpl: patch.fetchImpl });
  }

  if (patch.status !== undefined && patch.status !== currentCard.status) {
    await transitionCardStatus(db, groupId, actor, cardId, {
      status: patch.status,
      approvalNote: patch.approvalNote,
      approvedBy: patch.approvedBy,
      fetchImpl: patch.fetchImpl,
    });
  }

  if (shouldNotify && patch.columnId && patch.columnId !== existing.column_id) {
    await notifyCardMoved(
      db,
      groupId,
      actor,
      cardId,
      existing.board_id,
      patch.title ?? existing.title,
      patch.columnId
    );
  }

  await logActivity(db, {
    groupId,
    boardId: existing.board_id,
    cardId,
    actor,
    action: "card.updated",
    metadata: { fields: Object.keys(patch) },
  });

  return getCardFull(db, groupId, cardId);
}

export async function transitionCardStatus(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string,
  input: {
    status: CardWorkflowStatus;
    approvalNote?: string | null;
    approvedBy?: string | null;
    publishAt?: string | null;
    publishAtIsHardDeadline?: boolean;
    fetchImpl?: typeof fetch;
  }
): Promise<CardFull> {
  const card = await getCardFull(db, groupId, cardId);
  const currentStatus = card.status ?? "draft";
  const targetStatus = input.status;

  if (!isValidStatusTransition(currentStatus, targetStatus)) {
    throw new WorkflowValidationError(
      `Invalid status transition from "${currentStatus}" to "${targetStatus}".`,
      {
        current_status: currentStatus,
        target_status: targetStatus,
      }
    );
  }

  const updateData: Record<string, unknown> = { status: targetStatus };

  if (input.publishAt !== undefined) {
    const normalizedPublishAt =
      input.publishAt === null ? null : normalizeRfc3339WithTimezone(input.publishAt, "publish_at");
    updateData.publish_at = normalizedPublishAt;
    updateData.scheduled_at = normalizedPublishAt;
    if (normalizedPublishAt !== null) {
      updateData.has_specific_time = true;
    }
  }
  if (input.publishAtIsHardDeadline !== undefined) {
    updateData.publish_at_is_hard_deadline = input.publishAtIsHardDeadline;
  }

  if (targetStatus === "ready_for_music") {
    await evaluateReadyForMusicGate(db, groupId, actor, card, {
      fetchImpl: input.fetchImpl,
    });
  }

  if (targetStatus === "awaiting_approval") {
    updateData.approval_requested_at = card.approval_requested_at ?? new Date().toISOString();
    if (input.approvalNote !== undefined) updateData.approval_note = input.approvalNote;
  }

  if (targetStatus === "approved") {
    updateData.approved_at = new Date().toISOString();
    updateData.approved_by =
      input.approvedBy?.trim() ||
      (actor.kind === "user" ? actor.displayName : actor.agentName);
    if (input.approvalNote !== undefined) updateData.approval_note = input.approvalNote;
  }

  if (targetStatus === "scheduled") {
    const effectivePublishAt =
      input.publishAt !== undefined ? updateData.publish_at : card.publish_at;
    if (!effectivePublishAt) {
      throw new WorkflowValidationError(
        "Cannot move card to scheduled without publish_at.",
        {
          current_status: currentStatus,
          target_status: "scheduled",
          missing: [{ field: "publish_at", reason: "publish_at RFC 3339 timestamp is required" }],
        }
      );
    }
  }

  if (targetStatus === "published" && !card.published_url) {
    throw new WorkflowValidationError(
      "Use record_publish to publish a card with published_url and idempotency_key.",
      {
        current_status: currentStatus,
        target_status: "published",
        missing: [{ field: "published_url", reason: "published_url must be recorded via record_publish" }],
      }
    );
  }

  const { error } = await db.from("cards").update(updateData).eq("id", cardId);
  if (error) throw new Error(error.message);

  if (currentStatus !== targetStatus) {
    await logActivity(db, {
      groupId,
      boardId: card.board_id,
      cardId,
      actor,
      action: "card.status_changed",
      metadata: {
        from_status: currentStatus,
        to_status: targetStatus,
        title: card.title,
      },
    });
  }

  return getCardFull(db, groupId, cardId);
}

export async function claimCard(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string,
  options?: { agentId?: string; leaseSeconds?: number }
): Promise<CardFull> {
  const existing = await assertCardInGroup(db, cardId, groupId);
  let claimingAgentId = options?.agentId;
  if (!claimingAgentId) {
    if (actor.kind !== "agent") {
      throw new Error("Specify agent_id/agent when claiming a card as a human user.");
    }
    claimingAgentId = actor.agentId;
  }

  const directory = await getGroupDirectory(db, groupId);
  const claimingAgent = directory.agents.find((a) => a.id === claimingAgentId);
  if (!claimingAgent) {
    throw new Error("Claiming agent not found or revoked in this group.");
  }

  const leaseSeconds = Math.min(Math.max(options?.leaseSeconds ?? 1800, 30), 86_400);
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresIso = new Date(now.getTime() + leaseSeconds * 1000).toISOString();

  const { data: claimedRow, error } = await db
    .from("cards")
    .update({
      claimed_by_agent_id: claimingAgentId,
      claimed_at: nowIso,
      claim_expires_at: expiresIso,
      assigned_agent_id: claimingAgentId,
    })
    .eq("id", cardId)
    .eq("is_archived", false)
    .neq("status", "published")
    .or(
      `claimed_by_agent_id.is.null,claimed_by_agent_id.eq.${claimingAgentId},claim_expires_at.lt.${nowIso}`
    )
    .select("*")
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!claimedRow) {
    const { data: current } = await db
      .from("cards")
      .select("id, status, is_archived, claimed_by_agent_id, claim_expires_at")
      .eq("id", cardId)
      .maybeSingle();
    if (!current || current.is_archived) {
      throw new Error("Cannot claim an archived or deleted card.");
    }
    if (current.status === "published") {
      throw new Error("Cannot claim a card that is already published.");
    }
    const holder = current.claimed_by_agent_id
      ? directory.agents.find((a) => a.id === current.claimed_by_agent_id)?.name ??
        String(current.claimed_by_agent_id)
      : "another agent";
    throw new Error(
      `Card is already claimed by ${holder} until ${current.claim_expires_at ?? "released"}.`
    );
  }

  await logActivity(db, {
    groupId,
    boardId: existing.board_id,
    cardId,
    actor,
    action: "card.claimed",
    metadata: {
      agent_id: claimingAgentId,
      agent_name: claimingAgent.name,
      claimed_at: nowIso,
      claim_expires_at: expiresIso,
    },
  });

  return getCardFull(db, groupId, cardId);
}

export async function releaseCard(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string,
  options?: { unassign?: boolean; force?: boolean }
): Promise<CardFull> {
  const card = await getCardFull(db, groupId, cardId);
  const nowMs = Date.now();
  const isExpired = Boolean(
    card.claim_expires_at && Number.isFinite(Date.parse(card.claim_expires_at)) && Date.parse(card.claim_expires_at) < nowMs
  );

  if (
    card.claimed_by_agent_id &&
    !isExpired &&
    !options?.force &&
    actor.kind === "agent" &&
    actor.agentId !== card.claimed_by_agent_id &&
    actor.role !== "admin"
  ) {
    const holderName = card.claimed_by_agent?.name ?? card.claimed_by_agent_id;
    throw new Error(
      `Cannot release card claimed by ${holderName} until ${card.claim_expires_at}.`
    );
  }

  const updateData: Record<string, unknown> = {
    claimed_by_agent_id: null,
    claimed_at: null,
    claim_expires_at: null,
  };
  if (options?.unassign) {
    updateData.assigned_agent_id = null;
  }

  const { error } = await db.from("cards").update(updateData).eq("id", cardId);
  if (error) throw new Error(error.message);

  await logActivity(db, {
    groupId,
    boardId: card.board_id,
    cardId,
    actor,
    action: "card.released",
    metadata: { previous_owner: card.claimed_by_agent_id },
  });

  return getCardFull(db, groupId, cardId);
}

export interface RecordPublishInput {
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
}

export async function recordPublish(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string,
  input: RecordPublishInput
): Promise<{ card: CardFull; idempotent_replay: boolean }> {
  const idempotencyKey = input.idempotencyKey.trim();
  if (!idempotencyKey) {
    throw new Error("idempotency_key is required for publish write-back.");
  }

  const card = await getCardFull(db, groupId, cardId);
  const normalizedUrl = normalizePublishedUrl(input.publishedUrl);
  const publishedUrlCheck = validatePublicHttpUrl(normalizedUrl);
  if (!publishedUrlCheck.ok) {
    throw new Error(`Invalid published_url: ${publishedUrlCheck.error}`);
  }

  const normalizedPlatform = (input.platform ?? card.platform ?? "instagram_reels")
    .trim()
    .toLowerCase();
  const normalizedAccount = (input.platformAccount ?? card.platform_account ?? "")
    .trim() || null;
  const publishedAtIso = input.publishedAt
    ? normalizeRfc3339WithTimezone(input.publishedAt, "published_at")
    : new Date().toISOString();
  const musicCheckedAtIso = input.musicCheckedAt
    ? normalizeRfc3339WithTimezone(input.musicCheckedAt, "music_checked_at")
    : input.musicLicence || input.musicTitle
    ? new Date().toISOString()
    : card.music_checked_at;

  const effectiveFinalCaption =
    input.finalCaption ??
    card.final_caption ??
    card.copy_fields.find((cf) => cf.field_key === "ig_caption")?.content ??
    null;

  if (effectiveFinalCaption) {
    const capCheck = validateInstagramCaption({
      caption: effectiveFinalCaption,
      hashtags: card.hashtags,
      mentions: card.mentions,
    });
    if (!capCheck.valid) {
      throw new WorkflowValidationError(capCheck.errors.join(" "), {
        caption_validation: capCheck,
      });
    }
  }

  const canonicalPayload: Record<string, unknown> = {
    published_url: normalizedUrl,
    platform: normalizedPlatform,
    platform_account: normalizedAccount,
    music_title: input.musicTitle ?? null,
    music_artist: input.musicArtist ?? null,
    music_source_url: input.musicSourceUrl ?? null,
    music_licence: input.musicLicence ?? null,
    final_caption: effectiveFinalCaption ?? null,
  };
  const canonicalJson = JSON.stringify(
    Object.keys(canonicalPayload)
      .sort()
      .reduce<Record<string, unknown>>((acc, key) => {
        if (canonicalPayload[key] !== undefined) acc[key] = canonicalPayload[key];
        return acc;
      }, {})
  );
  const requestHash = crypto.createHash("sha256").update(canonicalJson).digest("hex");

  // 1. Check idempotency record first
  const { data: existingIdem } = await db
    .from("publish_idempotency_keys")
    .select("*")
    .eq("group_id", groupId)
    .eq("card_id", cardId)
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();

  if (existingIdem) {
    if (existingIdem.request_hash !== requestHash) {
      throw new Error(
        `Idempotency key "${idempotencyKey}" was already used for card ${cardId} with different publish details.`
      );
    }
    const freshCard = await getCardFull(db, groupId, cardId);
    return { card: freshCard, idempotent_replay: true };
  }

  if (card.status === "published" || card.published_url) {
    throw new Error(
      `Card "${card.title}" is already published (${card.published_url ?? "published status"}); use the original idempotency_key to replay.`
    );
  }

  // 2. Duplicate check on published_url across other cards
  const { data: dupUrlRows } = await db
    .from("cards")
    .select("id, title, published_url")
    .eq("published_url", normalizedUrl)
    .neq("id", cardId);

  if ((dupUrlRows ?? []).length > 0) {
    const dup = dupUrlRows![0];
    throw new Error(
      `Duplicate published_url "${normalizedUrl}" is already recorded on card "${dup.title}" (${dup.id}).`
    );
  }

  // 3. Duplicate check on (platform, source_youtube_url, excerpt_slug) across other published cards
  if (card.source_youtube_url && card.excerpt_slug) {
    const { data: publishedCandidates } = await db
      .from("cards")
      .select("id, title, platform, source_youtube_url, excerpt_slug")
      .eq("status", "published")
      .neq("id", cardId);

    const dupExcerpt = (publishedCandidates ?? []).find(
      (c) =>
        String(c.platform ?? "").trim().toLowerCase() === normalizedPlatform &&
        String(c.source_youtube_url ?? "").trim() === card.source_youtube_url!.trim() &&
        String(c.excerpt_slug ?? "").trim().toLowerCase() === card.excerpt_slug!.trim().toLowerCase()
    );
    if (dupExcerpt) {
      throw new Error(
        `Duplicate publish blocked: excerpt "${card.excerpt_slug}" for ${card.source_youtube_url} was already published on "${normalizedPlatform}" (card "${dupExcerpt.title}", ${dupExcerpt.id}).`
      );
    }
  }

  // 4. Determine target Published column if moveToPublished is enabled (default true)
  let targetColumnId = card.column_id;
  if (input.moveToPublished !== false) {
    const { data: boardCols } = await db
      .from("columns")
      .select("id, name, is_done_column, position")
      .eq("board_id", card.board_id)
      .order("position", { ascending: true });
    const cols = (boardCols ?? []) as Array<{ id: string; name: string; is_done_column: boolean }>;
    const publishedCol =
      cols.find((c) => c.name.trim().toLowerCase() === "published") ??
      cols.find((c) => Boolean(c.is_done_column));
    if (publishedCol) {
      targetColumnId = publishedCol.id;
    }
  }

  const updatePayload: Record<string, unknown> = {
    status: "published",
    published_url: normalizedUrl,
    published_at: publishedAtIso,
    platform: normalizedPlatform,
    platform_account: normalizedAccount,
    music_title: input.musicTitle ?? card.music_title,
    music_artist: input.musicArtist ?? card.music_artist,
    music_source_url: input.musicSourceUrl ?? card.music_source_url,
    music_licence: input.musicLicence ?? card.music_licence,
    music_checked_at: musicCheckedAtIso,
    final_caption: effectiveFinalCaption,
    completed_at: card.completed_at ?? publishedAtIso,
    claimed_by_agent_id: null,
    claimed_at: null,
    claim_expires_at: null,
    column_id: targetColumnId,
  };

  const { error: updateErr } = await db.from("cards").update(updatePayload).eq("id", cardId);
  if (updateErr) {
    if (updateErr.code === "23505") {
      throw new Error(
        `Duplicate publish constraint triggered for published_url "${normalizedUrl}" or excerpt "${card.excerpt_slug ?? ""}".`
      );
    }
    throw new Error(updateErr.message);
  }

  // 5. Write link (only if not already on the card), copy fields, comment, and checklist completion once
  if (!card.links.some((l) => normalizePublishedUrl(l.url) === normalizedUrl)) {
    const linkLabel =
      normalizedPlatform === "instagram_reels"
        ? `Instagram Reel${normalizedAccount ? ` (${normalizedAccount})` : ""}`
        : `Published (${normalizedPlatform})`;
    await addCardLink(db, groupId, cardId, linkLabel, normalizedUrl);
  }

  const publishCopyFields: Array<{
    field_key: string;
    label: string;
    content: string;
    field_type: CopyFieldType;
  }> = [];
  if (effectiveFinalCaption) {
    publishCopyFields.push({
      field_key: "final_caption",
      label: "Final Published Caption",
      content: effectiveFinalCaption,
      field_type: "multiline",
    });
  }
  if (input.musicTitle || input.musicLicence || input.musicArtist) {
    const creditParts = [
      input.musicTitle ? `Track: ${input.musicTitle}` : null,
      input.musicArtist ? `Artist: ${input.musicArtist}` : null,
      input.musicLicence ? `Licence: ${input.musicLicence}` : null,
      input.musicSourceUrl ? `Source: ${input.musicSourceUrl}` : null,
    ].filter(Boolean);
    publishCopyFields.push({
      field_key: "music_credit",
      label: "Music Credit & Licence",
      content: creditParts.join(" · "),
      field_type: "multiline",
    });
  }
  if (publishCopyFields.length > 0) {
    await upsertCopyFields(db, groupId, actor, cardId, publishCopyFields);
  }

  const musicSummary = [input.musicTitle, input.musicArtist, input.musicLicence]
    .filter(Boolean)
    .join(" / ");
  const commentBody =
    input.comment?.trim() ||
    `Published to ${normalizedAccount || normalizedPlatform}: ${normalizedUrl}${
      musicSummary ? `\nMusic: ${musicSummary}` : ""
    }`;
  await addCardComment(db, groupId, actor, cardId, commentBody, { notify: false });

  // Mark "published" checklist item completed if present
  const publishedItem = card.checklists
    .flatMap((cl) => cl.items)
    .find((it) => !it.is_completed && it.text.trim().toLowerCase() === "published");
  if (publishedItem) {
    await toggleChecklistItem(db, groupId, actor, publishedItem.id, true);
  }

  await logActivity(db, {
    groupId,
    boardId: card.board_id,
    cardId,
    actor,
    action: "card.published",
    metadata: {
      published_url: normalizedUrl,
      platform: normalizedPlatform,
      platform_account: normalizedAccount,
      excerpt_slug: card.excerpt_slug,
      idempotency_key: idempotencyKey,
    },
  });

  const finalCard = await getCardFull(db, groupId, cardId);

  const { error: idemErr } = await db.from("publish_idempotency_keys").insert({
    group_id: groupId,
    card_id: cardId,
    idempotency_key: idempotencyKey,
    request_hash: requestHash,
    response_payload: { card_id: cardId, published_url: normalizedUrl },
  });
  if (idemErr && idemErr.code !== "23505") {
    throw new Error(idemErr.message);
  }

  return { card: finalCard, idempotent_replay: false };
}

export async function getCardChanges(
  db: SupabaseClient,
  groupId: string,
  params: {
    since?: string;
    boardId?: string;
    status?: CardWorkflowStatus;
    action?: string;
    limit?: number;
  }
) {
  const limit = Math.min(Math.max(params.limit ?? 50, 1), 200);

  const [activityRes, changedCards] = await Promise.all([
    db
      .from("activity_logs")
      .select("*")
      .eq("group_id", groupId)
      .order("created_at", { ascending: false }),
    searchCards(db, groupId, {
      boardId: params.boardId,
      status: params.status,
      updatedSince: params.since,
      slim: true,
      limit,
    }),
  ]);

  const sinceMs = params.since ? Date.parse(params.since) : NaN;
  const events = ((activityRes.data ?? []) as Array<Record<string, unknown>>)
    .filter((ev) => {
      if (params.boardId && ev.board_id !== params.boardId) return false;
      if (params.action && ev.action !== params.action) return false;
      if (params.since) {
        const createdAt = String(ev.created_at ?? "");
        const evMs = Date.parse(createdAt);
        if (Number.isFinite(sinceMs) && Number.isFinite(evMs)) {
          if (evMs <= sinceMs) return false;
        } else if (createdAt <= params.since) {
          return false;
        }
      }
      if (params.status) {
        const meta = (ev.metadata as Record<string, unknown> | undefined) ?? {};
        const evStatus = meta.to_status ?? meta.status;
        if (evStatus !== params.status) return false;
      }
      return true;
    })
    .slice(0, limit);

  const overdueCards = await searchCards(db, groupId, {
    boardId: params.boardId,
    overdueOnly: true,
    slim: true,
    limit: 50,
  });

  const timestamps = [
    ...events.map((e) => String(e.created_at ?? "")),
    ...changedCards.map((c) => c.updated_at),
  ].filter(Boolean);
  const nextCursor =
    timestamps.sort().pop() ?? params.since ?? new Date().toISOString();

  return {
    events,
    cards: changedCards,
    overdue_cards: overdueCards,
    next_cursor: nextCursor,
  };
}

export async function moveCard(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string,
  target: {
    boardId?: string;
    boardName?: string;
    columnId?: string;
    columnName?: string;
    swimlaneId?: string | null;
    swimlaneName?: string | null;
    position?: number | "top" | "bottom";
  },
  options?: { notify?: boolean }
): Promise<CardFull> {
  const shouldNotify = options?.notify !== false;
  const existing = await assertCardInGroup(db, cardId, groupId);

  let destinationBoardId = existing.board_id;
  let destinationBoardName = "";

  if (target.boardId || target.boardName) {
    const { data: groupBoards } = await db
      .from("boards")
      .select("id, name")
      .eq("group_id", groupId)
      .eq("is_archived", false);

    const matchedBoard = (groupBoards ?? []).find((b) =>
      target.boardId
        ? b.id === target.boardId
        : b.name.toLowerCase() === target.boardName!.trim().toLowerCase()
    );
    if (!matchedBoard) {
      throw new Error(
        target.boardName
          ? `Board "${target.boardName}" not found in this group`
          : "Target board does not belong to this group"
      );
    }
    destinationBoardId = matchedBoard.id;
    destinationBoardName = matchedBoard.name;
  }

  const switchingBoards = destinationBoardId !== existing.board_id;
  let targetColumnId = target.columnId ?? (switchingBoards ? "" : existing.column_id);
  let targetColumnLabel = "";
  let targetColIsDone = false;

  const { data: sourceColRow } = await db
    .from("columns")
    .select("id, is_done_column")
    .eq("id", existing.column_id)
    .maybeSingle();
  const sourceColIsDone = Boolean(sourceColRow?.is_done_column);

  if (target.columnName) {
    const { data: cols } = await db
      .from("columns")
      .select("id, name, is_done_column")
      .eq("board_id", destinationBoardId);
    const match = (cols ?? []).find(
      (c) => c.name.toLowerCase() === target.columnName!.trim().toLowerCase()
    );
    if (!match) {
      throw new Error(`Column "${target.columnName}" not found on target board`);
    }
    targetColumnId = match.id;
    targetColumnLabel = match.name;
    targetColIsDone = Boolean(match.is_done_column);
  } else if (target.columnId) {
    const { data: col } = await db
      .from("columns")
      .select("id, name, is_done_column")
      .eq("id", target.columnId)
      .eq("board_id", destinationBoardId)
      .maybeSingle();
    if (!col) throw new Error("Target column does not belong to the target board");
    targetColumnLabel = col.name;
    targetColIsDone = Boolean(col.is_done_column);
  } else if (switchingBoards) {
    const { data: firstCols } = await db
      .from("columns")
      .select("id, name, is_done_column")
      .eq("board_id", destinationBoardId)
      .order("position", { ascending: true })
      .limit(1);
    const firstCol = firstCols?.[0];
    if (!firstCol) {
      throw new Error("Target board has no columns yet. Add at least one column before moving tickets there.");
    }
    targetColumnId = firstCol.id;
    targetColumnLabel = firstCol.name;
    targetColIsDone = Boolean(firstCol.is_done_column);
  } else {
    targetColIsDone = sourceColIsDone;
  }

  let targetSwimlaneId: string | null | undefined = target.swimlaneId;
  if (target.swimlaneName !== undefined) {
    if (target.swimlaneName === null || target.swimlaneName === "") {
      targetSwimlaneId = null;
    } else {
      const { data: lanes } = await db
        .from("swimlanes")
        .select("id, name")
        .eq("board_id", destinationBoardId);
      const laneMatch = (lanes ?? []).find(
        (l) => l.name.toLowerCase() === target.swimlaneName!.trim().toLowerCase()
      );
      if (!laneMatch) {
        throw new Error(`Swimlane "${target.swimlaneName}" not found on target board`);
      }
      targetSwimlaneId = laneMatch.id;
    }
  } else if (switchingBoards && targetSwimlaneId === undefined) {
    // Do not retain a swimlane ID belonging to the previous board.
    targetSwimlaneId = null;
  }

  let nextPos: number;
  if (typeof target.position === "number") {
    nextPos = target.position;
  } else {
    const { data: siblings } = await db
      .from("cards")
      .select("position")
      .eq("column_id", targetColumnId)
      .eq("is_archived", false)
      .neq("id", cardId);
    const positions = (siblings ?? []).map((s) => Number(s.position));
    if (target.position === "top") {
      nextPos = positions.length > 0 ? Math.min(...positions) / 2 : 1000;
    } else {
      nextPos = nextFractionalPosition(positions);
    }
  }

  const updatePayload: Record<string, unknown> = {
    column_id: targetColumnId,
    position: nextPos,
  };
  if (switchingBoards) {
    updatePayload.board_id = destinationBoardId;
  }
  if (targetSwimlaneId !== undefined) {
    updatePayload.swimlane_id = targetSwimlaneId;
  }
  if (targetColIsDone) {
    updatePayload.completed_at = existing.completed_at ?? new Date().toISOString();
  } else if (sourceColIsDone) {
    updatePayload.completed_at = null;
  }

  const { error } = await db.from("cards").update(updatePayload).eq("id", cardId);
  if (error) throw new Error(error.message);

  await logActivity(db, {
    groupId,
    boardId: destinationBoardId,
    cardId,
    actor,
    action: switchingBoards ? "card.moved_board" : "card.moved",
    metadata: {
      from_board_id: existing.board_id,
      board_id: destinationBoardId,
      board_name: destinationBoardName || undefined,
      column_id: targetColumnId,
      column_name: targetColumnLabel,
    },
  });

  if (shouldNotify && (targetColumnId !== existing.column_id || switchingBoards)) {
    await notifyCardMoved(
      db,
      groupId,
      actor,
      cardId,
      destinationBoardId,
      existing.title,
      targetColumnId,
      targetColumnLabel || undefined
    );
  }

  return getCardFull(db, groupId, cardId);
}

export async function upsertCopyFields(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string,
  fields: Array<{
    field_key: string;
    label?: string;
    content: string;
    field_type?: CopyFieldType;
    char_limit?: number | null;
  }>
): Promise<CopyField[]> {
  const existing = await assertCardInGroup(db, cardId, groupId);
  const { data: currentFields } = await db
    .from("card_copy_fields")
    .select("*")
    .eq("card_id", cardId)
    .order("position", { ascending: true });

  const currentMap = new Map<string, CopyField>();
  (currentFields ?? []).forEach((f) => currentMap.set(f.field_key, f as CopyField));

  let maxPos =
    (currentFields ?? []).reduce((m, f) => Math.max(m, Number(f.position)), 0) || 0;

  for (const field of fields) {
    const prev = currentMap.get(field.field_key);
    if (prev) {
      await db
        .from("card_copy_fields")
        .update({
          label: field.label ?? prev.label,
          content: field.content,
          field_type: field.field_type ?? prev.field_type,
          char_limit: field.char_limit !== undefined ? field.char_limit : prev.char_limit,
        })
        .eq("id", prev.id);
    } else {
      maxPos += 1000;
      await db.from("card_copy_fields").insert({
        card_id: cardId,
        field_key: field.field_key,
        label: field.label ?? field.field_key,
        content: field.content,
        field_type: field.field_type ?? "multiline",
        char_limit: field.char_limit ?? null,
        position: maxPos,
      });
    }
  }

  await logActivity(db, {
    groupId,
    boardId: existing.board_id,
    cardId,
    actor,
    action: "card.copy_fields_updated",
    metadata: { keys: fields.map((f) => f.field_key) },
  });

  const { data: updated } = await db
    .from("card_copy_fields")
    .select("*")
    .eq("card_id", cardId)
    .order("position", { ascending: true });

  return (updated ?? []) as CopyField[];
}

export async function deleteCopyField(
  db: SupabaseClient,
  groupId: string,
  cardId: string,
  fieldKey: string
) {
  await assertCardInGroup(db, cardId, groupId);
  const { error } = await db
    .from("card_copy_fields")
    .delete()
    .eq("card_id", cardId)
    .eq("field_key", fieldKey);
  if (error) throw new Error(error.message);
}

export async function addChecklist(
  db: SupabaseClient,
  groupId: string,
  cardId: string,
  title: string,
  items: string[] = []
) {
  await assertCardInGroup(db, cardId, groupId);
  const { data: existing } = await db
    .from("checklists")
    .select("position")
    .eq("card_id", cardId);
  const position = nextFractionalPosition((existing ?? []).map((r) => Number(r.position)));

  const { data: cl, error } = await db
    .from("checklists")
    .insert({ card_id: cardId, title: title.trim(), position })
    .select("*")
    .single();
  if (error || !cl) throw new Error(error?.message ?? "Failed to add checklist");

  if (items.length > 0) {
    await db.from("checklist_items").insert(
      items.map((text, idx) => ({
        checklist_id: cl.id,
        text: text.trim(),
        position: (idx + 1) * 1000,
      }))
    );
  }
  return cl;
}

export async function addChecklistItem(
  db: SupabaseClient,
  groupId: string,
  checklistId: string,
  text: string
) {
  const { data: cl } = await db
    .from("checklists")
    .select("id, card_id")
    .eq("id", checklistId)
    .maybeSingle();
  if (!cl) throw new Error("Checklist not found");
  await assertCardInGroup(db, cl.card_id, groupId);

  const { data: existing } = await db
    .from("checklist_items")
    .select("position")
    .eq("checklist_id", checklistId);
  const position = nextFractionalPosition((existing ?? []).map((r) => Number(r.position)));

  const { data, error } = await db
    .from("checklist_items")
    .insert({ checklist_id: checklistId, text: text.trim(), position })
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to add checklist item");
  return data;
}

export async function toggleChecklistItem(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  itemId: string,
  isCompleted: boolean
) {
  const { data: item } = await db
    .from("checklist_items")
    .select("id, checklist_id, checklists!inner(card_id)")
    .eq("id", itemId)
    .maybeSingle();
  if (!item) throw new Error("Checklist item not found");
  const clRef = Array.isArray(item.checklists) ? item.checklists[0] : item.checklists;
  await assertCardInGroup(db, (clRef as { card_id: string }).card_id, groupId);

  const { data, error } = await db
    .from("checklist_items")
    .update({
      is_completed: isCompleted,
      completed_by: isCompleted && actor.kind === "user" ? actor.userId : null,
      completed_at: isCompleted ? new Date().toISOString() : null,
    })
    .eq("id", itemId)
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to toggle checklist item");
  return data;
}

export async function deleteChecklist(db: SupabaseClient, groupId: string, checklistId: string) {
  const { data: cl } = await db
    .from("checklists")
    .select("id, card_id")
    .eq("id", checklistId)
    .maybeSingle();
  if (!cl) throw new Error("Checklist not found");
  await assertCardInGroup(db, cl.card_id, groupId);
  const { error } = await db.from("checklists").delete().eq("id", checklistId);
  if (error) throw new Error(error.message);
}

export async function deleteChecklistItem(db: SupabaseClient, groupId: string, itemId: string) {
  const { data: item } = await db
    .from("checklist_items")
    .select("id, checklists!inner(card_id)")
    .eq("id", itemId)
    .maybeSingle();
  if (!item) throw new Error("Checklist item not found");
  const clRef = Array.isArray(item.checklists) ? item.checklists[0] : item.checklists;
  await assertCardInGroup(db, (clRef as { card_id: string }).card_id, groupId);
  const { error } = await db.from("checklist_items").delete().eq("id", itemId);
  if (error) throw new Error(error.message);
}

export async function addCardLink(
  db: SupabaseClient,
  groupId: string,
  cardId: string,
  label: string,
  url: string
) {
  await assertCardInGroup(db, cardId, groupId);
  const { data: existing } = await db.from("card_links").select("position").eq("card_id", cardId);
  const position = nextFractionalPosition((existing ?? []).map((r) => Number(r.position)));

  const { data, error } = await db
    .from("card_links")
    .insert({
      card_id: cardId,
      label: label.trim(),
      url: url.trim(),
      provider: detectLinkProvider(url),
      position,
    })
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to add link");
  return data;
}

export async function deleteCardLink(db: SupabaseClient, groupId: string, linkId: string) {
  const { data: lk } = await db
    .from("card_links")
    .select("id, card_id")
    .eq("id", linkId)
    .maybeSingle();
  if (!lk) throw new Error("Link not found");
  await assertCardInGroup(db, lk.card_id, groupId);
  const { error } = await db.from("card_links").delete().eq("id", linkId);
  if (error) throw new Error(error.message);
}

function extractMentionedUserIds(bodies: string[], members: GroupMember[]): string[] {
  if (bodies.length === 0) return [];
  const lowerCombined = bodies.map((b) => b.toLowerCase()).join("\n");
  return members
    .filter((m) => {
      if (!m.profile) return false;
      const byDisplay = lowerCombined.includes(`@${m.profile.display_name.toLowerCase()}`);
      const byTgHandle = m.profile.telegram_username
        ? lowerCombined.includes(`@${m.profile.telegram_username.toLowerCase()}`)
        : false;
      return byDisplay || byTgHandle;
    })
    .map((m) => m.user_id);
}

export async function addCardComment(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string,
  body: string,
  options?: { notify?: boolean }
) {
  const shouldNotify = options?.notify !== false;
  const card = await assertCardInGroup(db, cardId, groupId);
  const { data, error } = await db
    .from("card_comments")
    .insert({
      card_id: cardId,
      author_user_id: actor.kind === "user" ? actor.userId : null,
      author_agent_id: actor.kind === "agent" ? actor.agentId : null,
      body: body.trim(),
    })
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to post comment");

  await logActivity(db, {
    groupId,
    boardId: card.board_id,
    cardId,
    actor,
    action: "card.commented",
  });

  if (shouldNotify) {
    // Notify card assignees (and any @mentioned display name)
    const [{ data: assignees }, directory] = await Promise.all([
      db.from("card_assignees").select("user_id").eq("card_id", cardId),
      getGroupDirectory(db, groupId),
    ]);

    const mentionedIds = extractMentionedUserIds([body], directory.members);

    const targetIds = [
      ...new Set([
        ...(assignees ?? []).map((a) => String(a.user_id)),
        ...mentionedIds,
      ]),
    ];
    const recipients = targetIds.filter((uid) => actor.kind !== "user" || uid !== actor.userId);

    const actorName = actor.kind === "user" ? actor.displayName : `${actor.agentName} (AI)`;
    const commentSnippet = body.trim().slice(0, 140);
    await dispatchNotifications({
      groupId,
      cardId,
      recipientUserIds: recipients,
      type: "mentioned",
      title: `Comment on ${card.title}`,
      body: `${actorName}: ${commentSnippet}`,
      groupBodyTemplate:
        targetIds.length > 0 ? `${actorName}: ${commentSnippet} (cc: {{mentions}})` : undefined,
      mentionUserIds: targetIds,
      actionPath: `/boards/${card.board_id}?card=${cardId}`,
      db,
    });
  }

  return data;
}

function summarizeList(items: string[], max = 3): string {
  const clean = items.map((s) => s.trim()).filter(Boolean);
  if (clean.length <= max) return clean.join(", ");
  return `${clean.slice(0, max).join(", ")} (+${clean.length - max} more)`;
}

function buildBatchChangeLines(
  changes: CardSessionChanges,
  resolveName: (uid: string) => string,
  options?: {
    recipientUserId?: string;
    useGroupMentionsPlaceholder?: boolean;
    timeZone?: string | null;
  }
): string[] {
  const lines: string[] = [];
  const addedIds = changes.addedAssigneeIds ?? [];
  const removedIds = changes.removedAssigneeIds ?? [];

  if (addedIds.length > 0) {
    if (options?.useGroupMentionsPlaceholder) {
      lines.push("• Assigned to {{mentions}}");
    } else if (options?.recipientUserId && addedIds.includes(options.recipientUserId)) {
      const others = addedIds.filter((id) => id !== options.recipientUserId);
      lines.push(
        others.length > 0
          ? `• Assigned to you and ${others.map(resolveName).join(", ")}`
          : "• Assigned to you"
      );
    } else {
      lines.push(`• Assigned to ${addedIds.map(resolveName).join(", ")}`);
    }
  }

  if (removedIds.length > 0) {
    lines.push(`• Unassigned ${removedIds.map(resolveName).join(", ")}`);
  }

  if (changes.assignedAgentName !== undefined) {
    lines.push(`• AI Agent: ${changes.assignedAgentName || "None (Human Queue)"}`);
  }

  if (changes.movedBoard) {
    const colSuffix = changes.movedBoard.toColumnName ? ` (${changes.movedBoard.toColumnName})` : "";
    lines.push(`• Moved to board ${changes.movedBoard.toBoardName}${colSuffix}`);
  } else if (changes.columnChange) {
    const doneSuffix =
      changes.completedChange === true && changes.columnChange.toIsDone ? " (Finished)" : "";
    lines.push(`• Moved to ${changes.columnChange.toName}${doneSuffix}`);
  }

  if (changes.swimlaneChange) {
    lines.push(`• Swimlane: ${changes.swimlaneChange.toName || "None"}`);
  }

  if (changes.completedChange !== undefined && !(changes.completedChange === true && changes.columnChange?.toIsDone)) {
    lines.push(changes.completedChange ? "• Marked finished" : "• Reopened ticket");
  }

  if (changes.archivedChange !== undefined) {
    lines.push(changes.archivedChange ? "• Archived ticket" : "• Restored ticket to board");
  }

  if (changes.titleChange) {
    lines.push(`• Renamed to "${changes.titleChange.to}"`);
  }

  if (changes.descriptionChanged) {
    lines.push("• Updated production notes");
  }

  if (changes.priorityChange) {
    const p = changes.priorityChange.to;
    lines.push(`• Priority set to ${p.charAt(0).toUpperCase()}${p.slice(1)}`);
  }

  if (changes.scheduleChange) {
    if (changes.scheduleChange.scheduledAt) {
      const effectiveTimeZone = normalizeTimeZone(
        options?.timeZone ?? changes.scheduleChange.timeZone
      );
      const formatted = formatScheduledBadge(
        changes.scheduleChange.scheduledAt,
        changes.scheduleChange.hasSpecificTime,
        effectiveTimeZone
      );
      lines.push(`• Scheduled for ${formatted || changes.scheduleChange.scheduledAt}`);
    } else {
      lines.push("• Cleared scheduled date");
    }
  }

  if (changes.addedCategoryNames?.length) {
    lines.push(`• Added categories: ${summarizeList(changes.addedCategoryNames)}`);
  }
  if (changes.removedCategoryNames?.length) {
    lines.push(`• Removed categories: ${summarizeList(changes.removedCategoryNames)}`);
  }
  if (changes.addedLabelNames?.length) {
    lines.push(`• Added labels: ${summarizeList(changes.addedLabelNames)}`);
  }
  if (changes.removedLabelNames?.length) {
    lines.push(`• Removed labels: ${summarizeList(changes.removedLabelNames)}`);
  }
  if (changes.updatedCopyFieldLabels?.length) {
    lines.push(`• Updated copy: ${summarizeList(changes.updatedCopyFieldLabels)}`);
  }
  if (changes.removedCopyFieldLabels?.length) {
    lines.push(`• Removed copy: ${summarizeList(changes.removedCopyFieldLabels)}`);
  }
  if (changes.addedChecklistTitles?.length) {
    const n = changes.addedChecklistTitles.length;
    lines.push(`• Added checklist${n > 1 ? "s" : ""}: ${summarizeList(changes.addedChecklistTitles)}`);
  }
  if (changes.removedChecklistTitles?.length) {
    const n = changes.removedChecklistTitles.length;
    lines.push(`• Removed checklist${n > 1 ? "s" : ""}: ${summarizeList(changes.removedChecklistTitles)}`);
  }
  if (changes.completedChecklistItems?.length) {
    const n = changes.completedChecklistItems.length;
    lines.push(`• Checked ${n} item${n > 1 ? "s" : ""}: ${summarizeList(changes.completedChecklistItems)}`);
  }
  if (changes.uncheckedChecklistItems?.length) {
    const n = changes.uncheckedChecklistItems.length;
    lines.push(`• Unchecked ${n} item${n > 1 ? "s" : ""}: ${summarizeList(changes.uncheckedChecklistItems)}`);
  }
  if (changes.addedChecklistItems?.length) {
    const n = changes.addedChecklistItems.length;
    lines.push(`• Added ${n} checklist item${n > 1 ? "s" : ""}: ${summarizeList(changes.addedChecklistItems)}`);
  }
  if (changes.removedChecklistItems?.length) {
    const n = changes.removedChecklistItems.length;
    lines.push(`• Removed ${n} checklist item${n > 1 ? "s" : ""}`);
  }
  if (changes.addedLinkLabels?.length) {
    const n = changes.addedLinkLabels.length;
    lines.push(`• Added link${n > 1 ? "s" : ""}: ${summarizeList(changes.addedLinkLabels)}`);
  }
  if (changes.removedLinkLabels?.length) {
    const n = changes.removedLinkLabels.length;
    lines.push(`• Removed ${n} link${n > 1 ? "s" : ""}`);
  }
  if (changes.addedAttachmentNames?.length) {
    const n = changes.addedAttachmentNames.length;
    lines.push(`• Uploaded ${n} file${n > 1 ? "s" : ""}: ${summarizeList(changes.addedAttachmentNames)}`);
  }
  if (changes.removedAttachmentNames?.length) {
    const n = changes.removedAttachmentNames.length;
    lines.push(`• Removed ${n} file${n > 1 ? "s" : ""}`);
  }
  if (changes.coverChanged) {
    lines.push("• Updated cover image");
  }
  if (changes.addedComments?.length) {
    const n = changes.addedComments.length;
    const latestSnippet = changes.addedComments[n - 1].trim().slice(0, 120);
    lines.push(
      n === 1
        ? `• Commented: "${latestSnippet}"`
        : `• Added ${n} comments (latest: "${latestSnippet}")`
    );
  }

  return lines;
}

/**
 * Dispatches one consolidated notification for all updates performed during a single
 * open-ticket modal session.
 */
export async function dispatchCardBatchNotification(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string,
  changes: CardSessionChanges
): Promise<{ sent: boolean }> {
  if (!hasCardSessionChanges(changes)) {
    return { sent: false };
  }

  const card = await assertCardInGroup(db, cardId, groupId);
  const [{ data: assignees }, directory] = await Promise.all([
    db.from("card_assignees").select("user_id").eq("card_id", cardId),
    getGroupDirectory(db, groupId),
  ]);

  const memberNameById = new Map<string, string>();
  const memberTimeZoneById = new Map<string, string>();
  let ownerFallbackTimeZone: string | null = null;
  let firstMemberFallbackTimeZone: string | null = null;
  for (const m of directory.members) {
    const label = m.profile?.display_name || m.profile?.email || "Teammate";
    memberNameById.set(m.user_id, label);
    const tz = normalizeTimeZone(m.profile?.notification_prefs?.timezone);
    if (tz) {
      memberTimeZoneById.set(m.user_id, tz);
      if (m.role === "owner" && !ownerFallbackTimeZone) ownerFallbackTimeZone = tz;
      if (!firstMemberFallbackTimeZone) firstMemberFallbackTimeZone = tz;
    }
  }
  const resolveName = (uid: string) => memberNameById.get(uid) ?? "Teammate";

  const actorProfileTimeZone =
    actor.kind === "user" ? memberTimeZoneById.get(actor.userId) ?? null : null;
  const requestTimeZone = normalizeTimeZone(changes.scheduleChange?.timeZone);
  const groupTimeZone =
    requestTimeZone ?? actorProfileTimeZone ?? ownerFallbackTimeZone ?? firstMemberFallbackTimeZone;

  const currentAssigneeIds = [...new Set((assignees ?? []).map((a) => String(a.user_id)))];
  const addedAssigneeIds = [...new Set(changes.addedAssigneeIds ?? [])];
  const addedComments = (changes.addedComments ?? []).map((c) => c.trim()).filter(Boolean);
  const mentionedIds = extractMentionedUserIds(addedComments, directory.members);

  const allRelevantUserIds = [
    ...new Set([...currentAssigneeIds, ...addedAssigneeIds, ...mentionedIds]),
  ];
  const recipientIds = allRelevantUserIds.filter(
    (uid) => actor.kind !== "user" || uid !== actor.userId
  );

  const actorName = actor.kind === "user" ? actor.displayName : `${actor.agentName} (AI)`;
  const cardTitle = changes.titleChange?.to ?? card.title;
  const actionPath = `/boards/${card.board_id}?card=${cardId}`;

  const summaryLines = buildBatchChangeLines(changes, resolveName, { timeZone: groupTimeZone });
  if (summaryLines.length === 0) {
    return { sent: false };
  }

  const hasOnlyAddedAssignees =
    summaryLines.length === 1 &&
    addedAssigneeIds.length > 0 &&
    !(changes.removedAssigneeIds?.length);

  const hasOnlyMove =
    summaryLines.length === 1 &&
    (Boolean(changes.columnChange) || Boolean(changes.movedBoard)) &&
    changes.completedChange === undefined;

  const hasOnlySingleComment =
    summaryLines.length === 1 && addedComments.length === 1;

  if (hasOnlyAddedAssignees) {
    const addedNames = addedAssigneeIds.map(resolveName).join(", ");
    const perRecipient: NotifyPayload["perRecipient"] = {};
    for (const uid of recipientIds) {
      if (addedAssigneeIds.includes(uid)) {
        perRecipient[uid] = {
          type: "assigned",
          title: `Assigned: ${cardTitle}`,
          body: `${actorName} assigned you to "${cardTitle}".`,
        };
      } else {
        perRecipient[uid] = {
          type: "assigned",
          title: `Assigned: ${cardTitle}`,
          body: `${actorName} assigned ${addedNames} to "${cardTitle}".`,
        };
      }
    }

    await dispatchNotifications({
      groupId,
      cardId,
      recipientUserIds: recipientIds,
      type: "assigned",
      title: `Assigned: ${cardTitle}`,
      body: `${actorName} assigned ${addedNames} to "${cardTitle}".`,
      perRecipient,
      emailTriggers: { assignedUserIds: addedAssigneeIds },
      groupBodyTemplate: `${actorName} assigned {{mentions}} to "${cardTitle}".`,
      mentionUserIds: addedAssigneeIds,
      actionPath,
      db,
    });
    return { sent: true };
  }

  if (hasOnlyMove) {
    const destName = changes.movedBoard
      ? `${changes.movedBoard.toBoardName}${
          changes.movedBoard.toColumnName ? ` · ${changes.movedBoard.toColumnName}` : ""
        }`
      : changes.columnChange!.toName;

    await dispatchNotifications({
      groupId,
      cardId,
      recipientUserIds: recipientIds,
      type: "moved",
      title: `Moved to ${destName}: ${cardTitle}`,
      body: `${actorName} moved "${cardTitle}" to ${destName}.`,
      groupBodyTemplate:
        currentAssigneeIds.length > 0
          ? `${actorName} moved "${cardTitle}" to ${destName} (Assigned: {{mentions}}).`
          : undefined,
      mentionUserIds: currentAssigneeIds,
      actionPath,
      db,
    });
    return { sent: true };
  }

  if (hasOnlySingleComment) {
    const snippet = addedComments[0].slice(0, 140);
    await dispatchNotifications({
      groupId,
      cardId,
      recipientUserIds: recipientIds,
      type: "mentioned",
      title: `Comment on ${cardTitle}`,
      body: `${actorName}: ${snippet}`,
      groupBodyTemplate:
        allRelevantUserIds.length > 0 ? `${actorName}: ${snippet} (cc: {{mentions}})` : undefined,
      mentionUserIds: allRelevantUserIds,
      actionPath,
      db,
    });
    return { sent: true };
  }

  // Multi-action or general batched summary
  const defaultType: NotifyPayload["type"] =
    addedAssigneeIds.length > 0
      ? "assigned"
      : addedComments.length > 0
      ? "mentioned"
      : "moved";

  const batchTitle = `Updated: ${cardTitle}`;
  const defaultBody = `${actorName} updated "${cardTitle}":\n${summaryLines.join("\n")}`;

  const perRecipient: NotifyPayload["perRecipient"] = {};
  for (const uid of recipientIds) {
    const recipientTimeZone = memberTimeZoneById.get(uid) ?? groupTimeZone;
    const recipientLines = buildBatchChangeLines(changes, resolveName, {
      recipientUserId: uid,
      timeZone: recipientTimeZone,
    });
    const recipientType: NotifyPayload["type"] = addedAssigneeIds.includes(uid)
      ? "assigned"
      : addedComments.length > 0
      ? "mentioned"
      : "moved";
    perRecipient[uid] = {
      type: recipientType,
      title: batchTitle,
      body: `${actorName} updated "${cardTitle}":\n${recipientLines.join("\n")}`,
    };
  }

  const groupLines = buildBatchChangeLines(changes, resolveName, {
    useGroupMentionsPlaceholder: addedAssigneeIds.length > 0,
    timeZone: groupTimeZone,
  });

  let groupBodyTemplate: string | undefined;
  let mentionUserIds: string[] = [];
  if (addedAssigneeIds.length > 0) {
    mentionUserIds = addedAssigneeIds;
    groupBodyTemplate = `${actorName} updated "${cardTitle}":\n${groupLines.join("\n")}`;
  } else if (allRelevantUserIds.length > 0) {
    mentionUserIds = allRelevantUserIds;
    const tagPrefix = addedComments.length > 0 ? "cc" : "Assigned";
    groupBodyTemplate = `${actorName} updated "${cardTitle}" (${tagPrefix}: {{mentions}}):\n${groupLines.join("\n")}`;
  }

  await dispatchNotifications({
    groupId,
    cardId,
    recipientUserIds: recipientIds,
    type: defaultType,
    title: batchTitle,
    body: defaultBody,
    perRecipient,
    emailTriggers: {
      assignedUserIds: addedAssigneeIds,
      mentionedUserIds: addedComments.length > 0 ? allRelevantUserIds : [],
    },
    groupTitle: batchTitle,
    groupBodyTemplate,
    mentionUserIds,
    actionPath,
    db,
  });

  return { sent: true };
}

export async function getCalendarSchedule(
  db: SupabaseClient,
  groupId: string,
  params: {
    fromDate: string;
    toDate: string;
    boardId?: string;
    assignee?: string;
    includeUnscheduled?: boolean;
  }
) {
  const scheduled = await searchCards(db, groupId, {
    boardId: params.boardId,
    assignee: params.assignee,
    scheduledFrom: params.fromDate,
    scheduledTo: params.toDate,
    limit: 200,
  });

  let unscheduled: CardFull[] = [];
  if (params.includeUnscheduled) {
    const allCards = await searchCards(db, groupId, {
      boardId: params.boardId,
      assignee: params.assignee,
      limit: 200,
    });
    unscheduled = allCards.filter((c) => !c.scheduled_at);
  }

  return { scheduled, unscheduled };
}

export async function saveCardAsTemplate(
  db: SupabaseClient,
  groupId: string,
  cardId: string,
  templateName: string
) {
  const card = await getCardFull(db, groupId, cardId);
  return createCardTemplate(db, groupId, {
    boardId: card.board_id,
    name: templateName,
    defaultDescription: card.description,
    defaultLabelIds: card.labels.map((l) => l.id),
    defaultCategoryIds: card.categories.map((c) => c.id),
    defaultCopyFields: card.copy_fields.map((cf) => ({
      field_key: cf.field_key,
      label: cf.label,
      field_type: cf.field_type,
      char_limit: cf.char_limit,
      default_value: cf.content,
    })),
    defaultChecklists: card.checklists.map((cl) => ({
      title: cl.title,
      items: cl.items.map((item) => item.text),
    })),
  });
}

export async function archiveFinishedCards(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  params: { boardId: string; columnId?: string }
): Promise<{ archivedIds: string[]; archivedCount: number }> {
  await assertBoardInGroup(db, params.boardId, groupId);

  const [{ data: cols }, { data: activeCards }] = await Promise.all([
    db.from("columns").select("id, is_done_column").eq("board_id", params.boardId),
    db
      .from("cards")
      .select("id, column_id, title, completed_at")
      .eq("board_id", params.boardId)
      .eq("is_archived", false),
  ]);

  const doneColIds = new Set(
    (cols ?? []).filter((c) => Boolean(c.is_done_column)).map((c) => String(c.id))
  );

  const matching = (activeCards ?? []).filter((c) => {
    const colId = String(c.column_id);
    if (params.columnId && colId !== params.columnId) return false;
    return Boolean(c.completed_at) || doneColIds.has(colId);
  });

  if (matching.length === 0) {
    return { archivedIds: [], archivedCount: 0 };
  }

  const nowIso = new Date().toISOString();
  const ids = matching.map((c) => String(c.id));

  const { error } = await db
    .from("cards")
    .update({ is_archived: true, archived_at: nowIso })
    .in("id", ids)
    .eq("is_archived", false);

  if (error) throw new Error(error.message);

  await Promise.all(
    matching.map((c) =>
      logActivity(db, {
        groupId,
        boardId: params.boardId,
        cardId: String(c.id),
        actor,
        action: "card.archived",
        metadata: { reason: "bulk_finished_archive", title: String(c.title) },
      })
    )
  );

  return { archivedIds: ids, archivedCount: ids.length };
}

export async function restoreCard(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string,
  target?: { boardId?: string; columnId?: string; swimlaneId?: string | null }
): Promise<CardFull> {
  const existing = await assertCardInGroup(db, cardId, groupId);
  let targetBoardId = existing.board_id;

  if (target?.boardId && target.boardId !== existing.board_id) {
    await assertBoardInGroup(db, target.boardId, groupId);
    targetBoardId = target.boardId;
  }

  const { data: boardCols } = await db
    .from("columns")
    .select("id, is_done_column, position")
    .eq("board_id", targetBoardId)
    .order("position", { ascending: true });

  const cols = (boardCols ?? []) as Array<{ id: string; is_done_column: boolean; position: number }>;
  if (cols.length === 0) {
    throw new Error("Target board has no columns yet. Add a column before restoring.");
  }

  const requestedCol = target?.columnId
    ? cols.find((c) => c.id === target.columnId)
    : cols.find((c) => c.id === existing.column_id) ?? cols[0];

  if (!requestedCol) {
    throw new Error("Target column does not belong to the target board.");
  }

  const { data: siblings } = await db
    .from("cards")
    .select("position")
    .eq("column_id", requestedCol.id)
    .eq("is_archived", false)
    .neq("id", cardId);

  const position = nextFractionalPosition((siblings ?? []).map((s) => Number(s.position)));
  const completedAt = requestedCol.is_done_column ? new Date().toISOString() : null;

  const updatePayload: Record<string, unknown> = {
    is_archived: false,
    archived_at: null,
    completed_at: completedAt,
    board_id: targetBoardId,
    column_id: requestedCol.id,
    position,
  };
  if (target?.swimlaneId !== undefined) {
    updatePayload.swimlane_id = target.swimlaneId;
  } else if (targetBoardId !== existing.board_id) {
    updatePayload.swimlane_id = null;
  }

  const { error } = await db.from("cards").update(updatePayload).eq("id", cardId);
  if (error) throw new Error(error.message);

  await logActivity(db, {
    groupId,
    boardId: targetBoardId,
    cardId,
    actor,
    action: "card.restored",
    metadata: { column_id: requestedCol.id },
  });

  return getCardFull(db, groupId, cardId);
}

export async function deleteCardPermanently(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  cardId: string
): Promise<void> {
  const existing = await assertCardInGroup(db, cardId, groupId);

  const { data: attachments } = await db
    .from("card_attachments")
    .select("storage_path")
    .eq("card_id", cardId);

  const paths = (attachments ?? [])
    .map((a) => String(a.storage_path))
    .filter(Boolean);
  if (paths.length > 0) {
    await db.storage.from("card-assets").remove(paths);
  }

  const { error } = await db.from("cards").delete().eq("id", cardId);
  if (error) throw new Error(error.message);

  await logActivity(db, {
    groupId,
    boardId: existing.board_id,
    cardId: null,
    actor,
    action: "card.deleted",
    metadata: { deleted_card_id: cardId, title: existing.title },
  });
}
