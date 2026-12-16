import type { SupabaseClient } from "@supabase/supabase-js";
import type { VerifiedAuthUser } from "@/lib/auth/fast-auth";
import { buildFallbackProfile } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizeTelegramUsername, slugify } from "@/lib/utils";
import { resolveCardCover } from "@/lib/hosted-image";
import {
  buildEmptyWorkflowCardFields,
  computeIsCardOverdue,
  INSTAGRAM_REEL_TEMPLATE_NAME,
  INSTAGRAM_REEL_TEMPLATE_PRESET,
  normalizeMentions,
  redactSecretsForMcp,
  validateInstagramCaption,
} from "@/lib/publishing";
import { isCardDueForAutoArchive } from "@/lib/finished-tickets";
import {
  autoArchiveExpiredCardRows,
  autoArchiveExpiredCardsForGroup,
} from "./archive-service";
import {
  assertBoardInGroup,
  logActivity,
  nextFractionalPosition,
  type ActorContext,
} from "./context";
import type {
  AgentIdentity,
  ArchiveWorkspaceData,
  ArtifactMetadata,
  Board,
  BoardWorkspaceData,
  CardAttachment,
  CardComment,
  CardFull,
  CardLink,
  CardTemplate,
  CardWorkflowStatus,
  Category,
  Checklist,
  ChecklistItem,
  Column,
  CopyField,
  Group,
  GroupMember,
  Label,
  NotificationItem,
  Profile,
  SiblingCardSummary,
  SlimCardSummary,
  Swimlane,
} from "@/types/database";

function buildLookupMaps(
  members: GroupMember[],
  agents: AgentIdentity[],
  labels: Label[],
  categories: Category[]
) {
  const profileMap = new Map<string, Profile>();
  members.forEach((m) => {
    if (m.profile) profileMap.set(m.user_id, m.profile);
  });
  const agentMap = new Map<string, AgentIdentity>();
  agents.forEach((a) => agentMap.set(a.id, a));
  const labelMap = new Map<string, Label>();
  labels.forEach((l) => labelMap.set(l.id, l));
  const categoryMap = new Map<string, Category>();
  categories.forEach((cat) => categoryMap.set(cat.id, cat));
  return { profileMap, agentMap, labelMap, categoryMap };
}

function mapComments(
  rawComments: CardComment[],
  profileMap: Map<string, Profile>,
  agentMap: Map<string, AgentIdentity>
): CardComment[] {
  return [...rawComments]
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map((cm) => {
      if (cm.author_agent_id) {
        const ag = agentMap.get(cm.author_agent_id);
        return { ...cm, author_name: ag ? ag.name : "AI Agent", is_agent: true };
      }
      const pr = cm.author_user_id ? profileMap.get(cm.author_user_id) : undefined;
      return { ...cm, author_name: pr ? pr.display_name : "Member", is_agent: false };
    });
}

async function signSelectedAttachmentUrls(
  db: SupabaseClient,
  attachments: CardAttachment[]
): Promise<Map<string, string>> {
  const signedUrlMap = new Map<string, string>();
  if (attachments.length === 0) return signedUrlMap;
  const paths = attachments.map((a) => a.storage_path);
  const { data: signed } = await db.storage.from("card-assets").createSignedUrls(paths, 3600);
  if (signed) {
    signed.forEach((item, idx) => {
      if (item.signedUrl && attachments[idx]) {
        signedUrlMap.set(attachments[idx].id, item.signedUrl);
      }
    });
  }
  return signedUrlMap;
}

async function loadSiblingCardsMap(
  db: SupabaseClient,
  rawCards: Record<string, unknown>[]
): Promise<Map<string, SiblingCardSummary[]>> {
  const slugs = [
    ...new Set(
      rawCards
        .map((c) => (typeof c.excerpt_slug === "string" ? c.excerpt_slug.trim() : ""))
        .filter(Boolean)
    ),
  ];
  const map = new Map<string, SiblingCardSummary[]>();
  if (slugs.length === 0) return map;

  const { data: siblingRows } = await db
    .from("cards")
    .select(
      "id, title, board_id, column_id, swimlane_id, platform, status, published_url, excerpt_slug"
    )
    .in("excerpt_slug", slugs)
    .eq("is_archived", false);

  for (const row of siblingRows ?? []) {
    const slug = typeof row.excerpt_slug === "string" ? row.excerpt_slug : null;
    if (!slug) continue;
    const list = map.get(slug) ?? [];
    list.push({
      id: String(row.id),
      title: String(row.title ?? ""),
      board_id: String(row.board_id),
      column_id: String(row.column_id),
      swimlane_id: (row.swimlane_id as string | null) ?? null,
      platform: (row.platform as string | null) ?? null,
      status: ((row.status as CardWorkflowStatus) ?? "draft"),
      published_url: (row.published_url as string | null) ?? null,
      excerpt_slug: slug,
    });
    map.set(slug, list);
  }
  return map;
}

function buildHydratedCard(params: {
  raw: Record<string, unknown>;
  assignees: Profile[];
  labels: Label[];
  categories: Category[];
  copyFields: CopyField[];
  checklists: Checklist[];
  links: CardLink[];
  attachments: CardAttachment[];
  comments: CardComment[];
  agentMap: Map<string, AgentIdentity>;
  siblingMap: Map<string, SiblingCardSummary[]>;
  signCoverUrlsOnly?: boolean;
}): CardFull {
  const c = params.raw;
  const cid = String(c.id);
  const coverAttachmentId = (c.cover_attachment_id as string | null) ?? null;
  const coverImageUrl = (c.cover_image_url as string | null | undefined) ?? null;
  const storedCoverUrl = (c.cover_url as string | null | undefined) ?? null;
  const coverImageWidth = (c.cover_image_width as number | null | undefined) ?? null;
  const coverImageHeight = (c.cover_image_height as number | null | undefined) ?? null;
  const showCoverPreview =
    c.show_cover_preview === undefined || c.show_cover_preview === null
      ? true
      : Boolean(c.show_cover_preview);

  const resolvedCover = resolveCardCover({
    attachments: params.attachments,
    coverAttachmentId,
    coverImageUrl,
    coverUrl: storedCoverUrl,
    coverImageWidth,
    coverImageHeight,
  });

  const defaults = buildEmptyWorkflowCardFields();
  const status = ((c.status as CardWorkflowStatus | null | undefined) ?? defaults.status);
  const publishAt = (c.publish_at as string | null | undefined) ?? null;
  const isArchived = Boolean(c.is_archived);
  const completedAt = (c.completed_at as string | null | undefined) ?? null;
  const hashtags = Array.isArray(c.hashtags) ? (c.hashtags as string[]) : [];
  const rawMentions = Array.isArray(c.mentions) ? (c.mentions as string[]) : [];
  let mentions = rawMentions;
  try {
    if (rawMentions.length > 0) mentions = normalizeMentions(rawMentions);
  } catch {
    mentions = rawMentions;
  }

  const excerptSlug = (c.excerpt_slug as string | null | undefined) ?? null;
  const siblings = excerptSlug
    ? (params.siblingMap.get(excerptSlug) ?? []).filter((s) => s.id !== cid)
    : [];

  const igCaptionField = params.copyFields.find((f) => f.field_key === "ig_caption");
  const finalCaption = (c.final_caption as string | null | undefined) ?? null;
  const captionText = igCaptionField?.content ?? finalCaption ?? null;
  const captionValidation =
    captionText !== null && captionText !== ""
      ? validateInstagramCaption({ caption: captionText, hashtags, mentions })
      : undefined;

  const effectiveCoverUrl =
    params.signCoverUrlsOnly === false ? storedCoverUrl : resolvedCover.url ?? storedCoverUrl;

  return {
    ...defaults,
    ...(c as unknown as CardFull),
    status,
    cover_image_url: coverImageUrl,
    cover_image_width: coverImageWidth,
    cover_image_height: coverImageHeight,
    show_cover_preview: showCoverPreview,
    cover_metadata: (c.cover_metadata as ArtifactMetadata | null | undefined) ?? null,
    video_url: (c.video_url as string | null | undefined) ?? null,
    video_metadata: (c.video_metadata as ArtifactMetadata | null | undefined) ?? null,
    transcript_url: (c.transcript_url as string | null | undefined) ?? null,
    transcript_text: (c.transcript_text as string | null | undefined) ?? null,
    transcript_metadata: (c.transcript_metadata as ArtifactMetadata | null | undefined) ?? null,
    source_youtube_url: (c.source_youtube_url as string | null | undefined) ?? null,
    source_youtube_metadata:
      (c.source_youtube_metadata as ArtifactMetadata | null | undefined) ?? null,
    publish_at: publishAt,
    publish_at_is_hard_deadline: Boolean(c.publish_at_is_hard_deadline),
    is_overdue: computeIsCardOverdue({
      publish_at: publishAt,
      status,
      is_archived: isArchived,
      completed_at: completedAt,
    }),
    approval_requested_at: (c.approval_requested_at as string | null | undefined) ?? null,
    approved_at: (c.approved_at as string | null | undefined) ?? null,
    approved_by: (c.approved_by as string | null | undefined) ?? null,
    approval_note: (c.approval_note as string | null | undefined) ?? null,
    claimed_by_agent_id: (c.claimed_by_agent_id as string | null | undefined) ?? null,
    claimed_at: (c.claimed_at as string | null | undefined) ?? null,
    claim_expires_at: (c.claim_expires_at as string | null | undefined) ?? null,
    claimed_by_agent: c.claimed_by_agent_id
      ? params.agentMap.get(String(c.claimed_by_agent_id)) ?? null
      : null,
    published_url: (c.published_url as string | null | undefined) ?? null,
    published_at: (c.published_at as string | null | undefined) ?? null,
    platform: (c.platform as string | null | undefined) ?? null,
    platform_account: (c.platform_account as string | null | undefined) ?? null,
    excerpt_slug: excerptSlug,
    music_title: (c.music_title as string | null | undefined) ?? null,
    music_artist: (c.music_artist as string | null | undefined) ?? null,
    music_source_url: (c.music_source_url as string | null | undefined) ?? null,
    music_licence: (c.music_licence as string | null | undefined) ?? null,
    music_checked_at: (c.music_checked_at as string | null | undefined) ?? null,
    music_mood: (c.music_mood as string | null | undefined) ?? null,
    music_avoid: (c.music_avoid as string | null | undefined) ?? null,
    final_caption: finalCaption,
    hashtags,
    mentions,
    sibling_cards: siblings,
    ...(captionValidation ? { caption_validation: captionValidation } : {}),
    assignees: params.assignees,
    assigned_agent: c.assigned_agent_id
      ? params.agentMap.get(String(c.assigned_agent_id)) ?? null
      : null,
    created_by_agent: c.created_by_agent_id
      ? params.agentMap.get(String(c.created_by_agent_id)) ?? null
      : null,
    labels: params.labels,
    categories: params.categories,
    copy_fields: params.copyFields,
    checklists: params.checklists,
    links: params.links,
    attachments: params.attachments,
    comments: params.comments,
    cover_url: effectiveCoverUrl,
  };
}

export async function hydrateCardsForBoard(
  db: SupabaseClient,
  rawCards: Record<string, unknown>[],
  members: GroupMember[],
  agents: AgentIdentity[],
  labels: Label[],
  categories: Category[] = []
): Promise<CardFull[]> {
  if (rawCards.length === 0) return [];
  const cardIds = rawCards.map((c) => String(c.id));

  const [
    assigneesRes,
    cardLabelsRes,
    cardCategoriesRes,
    copyFieldsRes,
    checklistsRes,
    linksRes,
    attachmentsRes,
    commentsRes,
  ] = await Promise.all([
    db.from("card_assignees").select("card_id, user_id").in("card_id", cardIds),
    db.from("card_labels").select("card_id, label_id").in("card_id", cardIds),
    db.from("card_categories").select("card_id, category_id").in("card_id", cardIds),
    db
      .from("card_copy_fields")
      .select("*")
      .in("card_id", cardIds)
      .order("position", { ascending: true }),
    db
      .from("checklists")
      .select("*, checklist_items(*)")
      .in("card_id", cardIds)
      .order("position", { ascending: true }),
    db
      .from("card_links")
      .select("*")
      .in("card_id", cardIds)
      .order("position", { ascending: true }),
    db
      .from("card_attachments")
      .select("*")
      .in("card_id", cardIds)
      .order("created_at", { ascending: true }),
    db
      .from("card_comments")
      .select("*")
      .in("card_id", cardIds)
      .order("created_at", { ascending: true }),
  ]);

  const { profileMap, agentMap, labelMap, categoryMap } = buildLookupMaps(
    members,
    agents,
    labels,
    categories
  );

  // Generate short-lived signed URLs for attachments
  const attachmentRows = (attachmentsRes.data ?? []) as CardAttachment[];
  const [signedUrlMap, siblingMap] = await Promise.all([
    signSelectedAttachmentUrls(db, attachmentRows),
    loadSiblingCardsMap(db, rawCards),
  ]);

  return rawCards.map((c) => {
    const cid = String(c.id);
    const cardAssignees = (assigneesRes.data ?? [])
      .filter((a) => a.card_id === cid)
      .map((a) => profileMap.get(a.user_id))
      .filter((p): p is Profile => Boolean(p));

    const cardLabels = (cardLabelsRes.data ?? [])
      .filter((l) => l.card_id === cid)
      .map((l) => labelMap.get(l.label_id))
      .filter((l): l is Label => Boolean(l));

    const cardCategories = (cardCategoriesRes.data ?? [])
      .filter((cat) => cat.card_id === cid)
      .map((cat) => categoryMap.get(cat.category_id))
      .filter((cat): cat is Category => Boolean(cat));

    const copyFields = ((copyFieldsRes.data ?? []) as CopyField[]).filter(
      (cf) => cf.card_id === cid
    );

    const checklists = ((checklistsRes.data ?? []) as Array<Checklist & { checklist_items?: ChecklistItem[] }>)
      .filter((cl) => cl.card_id === cid)
      .map((cl) => ({
        ...cl,
        items: [...(cl.checklist_items ?? [])].sort((a, b) => a.position - b.position),
      }));

    const links = ((linksRes.data ?? []) as CardLink[]).filter((l) => l.card_id === cid);

    const attachments = attachmentRows
      .filter((a) => a.card_id === cid)
      .map((a) => ({
        ...a,
        signed_url: signedUrlMap.get(a.id) ?? null,
      }));

    const comments = mapComments(
      ((commentsRes.data ?? []) as CardComment[]).filter((cm) => cm.card_id === cid),
      profileMap,
      agentMap
    );

    return buildHydratedCard({
      raw: c,
      assignees: cardAssignees,
      labels: cardLabels,
      categories: cardCategories,
      copyFields,
      checklists,
      links,
      attachments,
      comments,
      agentMap,
      siblingMap,
    });
  });
}

export async function getGroupDirectory(
  db: SupabaseClient,
  groupId: string
): Promise<{
  members: GroupMember[];
  agents: AgentIdentity[];
  labels: Label[];
  categories: Category[];
}> {
  const [membersRes, agentsRes, labelsRes, categoriesRes] = await Promise.all([
    db
      .from("group_members")
      .select("group_id, user_id, role, joined_at, profile:profiles(*)")
      .eq("group_id", groupId),
    db
      .from("group_agents")
      .select("*")
      .eq("group_id", groupId)
      .is("revoked_at", null)
      .order("created_at", { ascending: true }),
    db
      .from("labels")
      .select("*")
      .eq("group_id", groupId)
      .order("name", { ascending: true }),
    db
      .from("categories")
      .select("*")
      .eq("group_id", groupId)
      .order("name", { ascending: true }),
  ]);

  const members: GroupMember[] = (membersRes.data ?? []).map((m) => ({
    group_id: m.group_id,
    user_id: m.user_id,
    role: m.role,
    joined_at: m.joined_at,
    profile: Array.isArray(m.profile) ? m.profile[0] : m.profile,
  }));

  return {
    members,
    agents: (agentsRes.data ?? []) as AgentIdentity[],
    labels: (labelsRes.data ?? []) as Label[],
    categories: (categoriesRes.data ?? []) as Category[],
  };
}

const EMBEDDED_BOARD_CARDS_SELECT =
  "*, card_assignees(user_id), card_labels(label_id), card_categories(category_id), card_copy_fields(*), checklists(*, checklist_items(*)), card_links(*), card_attachments!card_attachments_card_id_fkey(*), card_comments(*)";

const EMBEDDED_CALENDAR_CARDS_SELECT =
  "id, board_id, column_id, swimlane_id, position, title, description, priority, scheduled_at, has_specific_time, cover_attachment_id, is_archived, completed_at, archived_at, created_by_user_id, created_by_agent_id, assigned_agent_id, created_at, updated_at, card_assignees(user_id), card_labels(label_id), card_categories(category_id), boards!inner(group_id)";

function buildDirectoryMaps(
  members: GroupMember[],
  agents: AgentIdentity[],
  labels: Label[],
  categories: Category[]
) {
  const profileMap = new Map<string, Profile>();
  for (const m of members) {
    if (m.profile) profileMap.set(m.user_id, m.profile);
  }
  const agentMap = new Map<string, AgentIdentity>();
  for (const a of agents) agentMap.set(a.id, a);
  const labelMap = new Map<string, Label>();
  for (const l of labels) labelMap.set(l.id, l);
  const categoryMap = new Map<string, Category>();
  for (const cat of categories) categoryMap.set(cat.id, cat);
  return { profileMap, agentMap, labelMap, categoryMap };
}

function findCoverAttachment(
  attachments: CardAttachment[],
  coverAttachmentId: string | null
): CardAttachment | undefined {
  return coverAttachmentId
    ? attachments.find((a) => a.id === coverAttachmentId)
    : attachments.find((a) => a.mime_type.startsWith("image/"));
}

async function hydrateEmbeddedCardRows(
  db: SupabaseClient,
  rawRows: Record<string, unknown>[],
  members: GroupMember[],
  agents: AgentIdentity[],
  labels: Label[],
  categories: Category[] = [],
  options?: { signCoverUrlsOnly?: boolean }
): Promise<CardFull[]> {
  if (rawRows.length === 0) return [];

  const { profileMap, agentMap, labelMap, categoryMap } = buildDirectoryMaps(
    members,
    agents,
    labels,
    categories
  );

  // Collect attachment IDs needing signed URLs (cover-only on board grid avoids signing non-cover files).
  const attachmentsToSign: CardAttachment[] = [];
  if (options?.signCoverUrlsOnly !== false) {
    for (const row of rawRows) {
      const rawAtts = (row.card_attachments as CardAttachment[] | undefined) ?? [];
      const coverId = (row.cover_attachment_id as string | null) ?? null;
      const cover = findCoverAttachment(rawAtts, coverId);
      if (cover) attachmentsToSign.push(cover);
    }
  }

  const [siblingMap, signedUrlMap] = await Promise.all([
    loadSiblingCardsMap(db, rawRows),
    (async () => {
      const map = new Map<string, string>();
      if (attachmentsToSign.length > 0) {
        const paths = attachmentsToSign.map((a) => a.storage_path);
        const { data: signed } = await db.storage.from("card-assets").createSignedUrls(paths, 3600);
        if (signed) {
          signed.forEach((item, idx) => {
            if (item.signedUrl && attachmentsToSign[idx]) {
              map.set(attachmentsToSign[idx].id, item.signedUrl);
            }
          });
        }
      }
      return map;
    })(),
  ]);

  return rawRows.map((raw) => {
    const {
      card_assignees: rawAssignees,
      card_labels: rawLabels,
      card_categories: rawCategories,
      card_copy_fields: rawCopyFields,
      checklists: rawChecklists,
      card_links: rawLinks,
      card_attachments: rawAttachments,
      card_comments: rawComments,
      boards: _joinedBoard,
      ...cardBase
    } = raw;
    void _joinedBoard;

    const assignees = ((rawAssignees as Array<{ user_id: string }> | undefined) ?? [])
      .map((a) => profileMap.get(a.user_id))
      .filter((p): p is Profile => Boolean(p));

    const cardLabels = ((rawLabels as Array<{ label_id: string }> | undefined) ?? [])
      .map((l) => labelMap.get(l.label_id))
      .filter((l): l is Label => Boolean(l));

    const cardCategories = ((rawCategories as Array<{ category_id: string }> | undefined) ?? [])
      .map((cat) => categoryMap.get(cat.category_id))
      .filter((cat): cat is Category => Boolean(cat));

    const copyFields = [...((rawCopyFields as CopyField[] | undefined) ?? [])].sort(
      (a, b) => a.position - b.position
    );

    const checklists = [
      ...((rawChecklists as Array<Checklist & { checklist_items?: ChecklistItem[] }> | undefined) ??
        []),
    ]
      .sort((a, b) => a.position - b.position)
      .map((cl) => ({
        ...cl,
        items: [...(cl.checklist_items ?? [])].sort((a, b) => a.position - b.position),
      }));

    const links = [...((rawLinks as CardLink[] | undefined) ?? [])].sort(
      (a, b) => a.position - b.position
    );

    const attachments = [...((rawAttachments as CardAttachment[] | undefined) ?? [])]
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((a) => ({
        ...a,
        signed_url: signedUrlMap.get(a.id) ?? null,
      }));

    const comments = [...((rawComments as CardComment[] | undefined) ?? [])]
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((cm) => {
        if (cm.author_agent_id) {
          const ag = agentMap.get(cm.author_agent_id);
          return { ...cm, author_name: ag ? ag.name : "AI Agent", is_agent: true };
        }
        const pr = cm.author_user_id ? profileMap.get(cm.author_user_id) : undefined;
        return { ...cm, author_name: pr ? pr.display_name : "Member", is_agent: false };
      });

    return buildHydratedCard({
      raw: cardBase,
      assignees,
      labels: cardLabels,
      categories: cardCategories,
      copyFields,
      checklists,
      links,
      attachments,
      comments,
      agentMap,
      siblingMap,
      signCoverUrlsOnly: options?.signCoverUrlsOnly,
    });
  });
}

function mapGroupsFromMemberships(
  memberships: Array<{ group_id: string; groups: unknown }> | null
): Group[] {
  return (memberships ?? [])
    .map((m) => (Array.isArray(m.groups) ? m.groups[0] : m.groups) as Group | null)
    .filter((g): g is Group => Boolean(g));
}

export async function getDefaultBoardIdForUser(
  db: SupabaseClient,
  userId: string,
  groupId?: string
): Promise<string | null> {
  const { data: memberships } = await db
    .from("group_members")
    .select("group_id, groups(*)")
    .eq("user_id", userId);

  const groups = mapGroupsFromMemberships(
    memberships as Array<{ group_id: string; groups: unknown }> | null
  );
  if (groups.length === 0) return null;

  const activeGroup = (groupId ? groups.find((g) => g.id === groupId) : null) ?? groups[0];
  const { data: boardRows } = await db
    .from("boards")
    .select("id")
    .eq("group_id", activeGroup.id)
    .eq("is_archived", false)
    .order("position", { ascending: true })
    .limit(1);

  if (boardRows && boardRows[0]) {
    return String(boardRows[0].id);
  }

  const { data: created } = await db
    .from("boards")
    .insert({ group_id: activeGroup.id, name: "Content Pipeline", position: 1000 })
    .select("id")
    .single();

  return created ? String(created.id) : null;
}

export async function loadBoardPageBundle(
  db: SupabaseClient,
  user: VerifiedAuthUser,
  boardId: string
): Promise<{
  profile: Profile;
  notifications: NotificationItem[];
  workspace: BoardWorkspaceData;
} | null> {
  // Roundtrip 1: profile, notifications, memberships, and board-scoped data all in parallel.
  const [
    profileRes,
    notificationsRes,
    membershipsRes,
    boardRes,
    colsRes,
    lanesRes,
    tplRes,
    cardsRes,
  ] = await Promise.all([
    db.from("profiles").select("*").eq("id", user.id).maybeSingle(),
    db
      .from("notifications")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(20),
    db.from("group_members").select("group_id, groups(*)").eq("user_id", user.id),
    db.from("boards").select("*").eq("id", boardId).maybeSingle(),
    db.from("columns").select("*").eq("board_id", boardId).order("position", { ascending: true }),
    db.from("swimlanes").select("*").eq("board_id", boardId).order("position", { ascending: true }),
    db
      .from("card_templates")
      .select("*")
      .eq("board_id", boardId)
      .order("created_at", { ascending: true }),
    db
      .from("cards")
      .select(EMBEDDED_BOARD_CARDS_SELECT)
      .eq("board_id", boardId)
      .eq("is_archived", false)
      .order("position", { ascending: true }),
  ]);

  const groups = mapGroupsFromMemberships(
    membershipsRes.data as Array<{ group_id: string; groups: unknown }> | null
  );
  const activeBoard = boardRes.data as Board | null;
  if (!activeBoard || groups.length === 0) return null;

  const activeGroup = groups.find((g) => g.id === activeBoard.group_id);
  if (!activeGroup) return null;

  // Roundtrip 2: group boards + directory + cover-only signed URLs in parallel.
  const [boardsRes, directory] = await Promise.all([
    db
      .from("boards")
      .select("*")
      .eq("group_id", activeGroup.id)
      .eq("is_archived", false)
      .order("position", { ascending: true }),
    getGroupDirectory(db, activeGroup.id),
  ]);

  const rawCardRows = (cardsRes.data ?? []) as Record<string, unknown>[];
  const expiredRows = rawCardRows.filter((row) =>
    isCardDueForAutoArchive({
      is_archived: Boolean(row.is_archived),
      completed_at: (row.completed_at as string | null | undefined) ?? null,
    })
  );
  if (expiredRows.length > 0) {
    await autoArchiveExpiredCardRows(
      db,
      expiredRows.map((row) => ({
        id: String(row.id),
        board_id: String(row.board_id),
        title: typeof row.title === "string" ? row.title : undefined,
      })),
      activeGroup.id
    );
  }
  const expiredIdSet = new Set(expiredRows.map((row) => String(row.id)));
  const activeCardRows =
    expiredIdSet.size > 0
      ? rawCardRows.filter((row) => !expiredIdSet.has(String(row.id)))
      : rawCardRows;

  const cards = await hydrateEmbeddedCardRows(
    db,
    activeCardRows,
    directory.members,
    directory.agents,
    directory.labels,
    directory.categories,
    { signCoverUrlsOnly: true }
  );

  return {
    profile: (profileRes.data as Profile | null) ?? buildFallbackProfile(user),
    notifications: (notificationsRes.data ?? []) as NotificationItem[],
    workspace: {
      group: activeGroup,
      groups,
      board: activeBoard,
      boards: (boardsRes.data ?? []) as Board[],
      members: directory.members,
      agents: directory.agents,
      columns: (colsRes.data ?? []) as Column[],
      swimlanes: (lanesRes.data ?? []) as Swimlane[],
      labels: directory.labels,
      categories: directory.categories,
      templates: (tplRes.data ?? []) as CardTemplate[],
      cards,
      storageBytesUsed: 0,
      autoArchivedCount: expiredRows.length,
    },
  };
}

async function loadUserBootstrap(db: SupabaseClient, user: VerifiedAuthUser) {
  const [profileRes, notificationsRes, membershipsRes] = await Promise.all([
    db.from("profiles").select("*").eq("id", user.id).maybeSingle(),
    db
      .from("notifications")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(20),
    db.from("group_members").select("group_id, groups(*)").eq("user_id", user.id),
  ]);

  return {
    profile: (profileRes.data as Profile | null) ?? buildFallbackProfile(user),
    notifications: (notificationsRes.data ?? []) as NotificationItem[],
    groups: mapGroupsFromMemberships(
      membershipsRes.data as Array<{ group_id: string; groups: unknown }> | null
    ),
  };
}

export async function loadCalendarPageBundle(
  db: SupabaseClient,
  user: VerifiedAuthUser,
  groupId?: string
): Promise<{
  profile: Profile;
  notifications: NotificationItem[];
  groups: Group[];
  activeGroup: Group;
  boards: Board[];
  columns: Column[];
  swimlanes: Swimlane[];
  members: GroupMember[];
  agents: AgentIdentity[];
  labels: Label[];
  categories: Category[];
  cards: CardFull[];
} | null> {
  const { profile, notifications, groups } = await loadUserBootstrap(db, user);
  if (groups.length === 0) return null;

  const activeGroup = (groupId ? groups.find((g) => g.id === groupId) : null) ?? groups[0];

  // Roundtrip 2: boards, group directory, columns, swimlanes, and lightweight calendar cards in parallel.
  const [boardsRes, directory, colsRes, lanesRes, cardsRes] = await Promise.all([
    db
      .from("boards")
      .select("*")
      .eq("group_id", activeGroup.id)
      .eq("is_archived", false)
      .order("position", { ascending: true }),
    getGroupDirectory(db, activeGroup.id),
    db
      .from("columns")
      .select("*, boards!inner(group_id)")
      .eq("boards.group_id", activeGroup.id)
      .order("position", { ascending: true }),
    db
      .from("swimlanes")
      .select("*, boards!inner(group_id)")
      .eq("boards.group_id", activeGroup.id)
      .order("position", { ascending: true }),
    db
      .from("cards")
      .select(EMBEDDED_CALENDAR_CARDS_SELECT)
      .eq("boards.group_id", activeGroup.id)
      .eq("is_archived", false)
      .order("position", { ascending: true }),
  ]);

  const columns = ((colsRes.data ?? []) as Array<Column & { boards?: unknown }>).map(
    ({ boards: _b, ...col }) => {
      void _b;
      return col as Column;
    }
  );
  const swimlanes = ((lanesRes.data ?? []) as Array<Swimlane & { boards?: unknown }>).map(
    ({ boards: _b, ...lane }) => {
      void _b;
      return lane as Swimlane;
    }
  );

  const rawCalRows = (cardsRes.data ?? []) as Record<string, unknown>[];
  const expiredCalRows = rawCalRows.filter((row) =>
    isCardDueForAutoArchive({
      is_archived: Boolean(row.is_archived),
      completed_at: (row.completed_at as string | null | undefined) ?? null,
    })
  );
  if (expiredCalRows.length > 0) {
    await autoArchiveExpiredCardRows(
      db,
      expiredCalRows.map((row) => ({
        id: String(row.id),
        board_id: String(row.board_id),
        title: typeof row.title === "string" ? row.title : undefined,
      })),
      activeGroup.id
    );
  }
  const expiredCalIdSet = new Set(expiredCalRows.map((row) => String(row.id)));
  const activeCalRows =
    expiredCalIdSet.size > 0
      ? rawCalRows.filter((row) => !expiredCalIdSet.has(String(row.id)))
      : rawCalRows;

  const cards = await hydrateEmbeddedCardRows(
    db,
    activeCalRows,
    directory.members,
    directory.agents,
    directory.labels,
    directory.categories,
    { signCoverUrlsOnly: false }
  );

  return {
    profile,
    notifications,
    groups,
    activeGroup,
    boards: (boardsRes.data ?? []) as Board[],
    columns,
    swimlanes,
    members: directory.members,
    agents: directory.agents,
    labels: directory.labels,
    categories: directory.categories,
    cards,
  };
}

export async function loadSettingsPageBundle(
  db: SupabaseClient,
  user: VerifiedAuthUser,
  groupId?: string
): Promise<{
  profile: Profile;
  notifications: NotificationItem[];
  groups: Group[];
  activeGroup: Group;
  boards: Board[];
  members: GroupMember[];
  agents: AgentIdentity[];
  labels: Label[];
  categories: Category[];
  templates: CardTemplate[];
  storageBytesUsed: number;
} | null> {
  const { profile, notifications, groups } = await loadUserBootstrap(db, user);
  if (groups.length === 0) return null;

  const activeGroup = (groupId ? groups.find((g) => g.id === groupId) : null) ?? groups[0];

  // Roundtrip 2: only Settings metadata (zero cards, zero columns, zero signed URLs).
  const [boardsRes, directory, tplRes, storageRes] = await Promise.all([
    db
      .from("boards")
      .select("*")
      .eq("group_id", activeGroup.id)
      .eq("is_archived", false)
      .order("position", { ascending: true }),
    getGroupDirectory(db, activeGroup.id),
    db
      .from("card_templates")
      .select("*, boards!inner(group_id)")
      .eq("boards.group_id", activeGroup.id)
      .order("created_at", { ascending: true }),
    db
      .from("card_attachments")
      .select("size_bytes, cards!inner(board_id, boards!inner(group_id))")
      .eq("cards.boards.group_id", activeGroup.id),
  ]);

  const templates = ((tplRes.data ?? []) as Array<CardTemplate & { boards?: unknown }>).map(
    ({ boards: _b, ...tpl }) => {
      void _b;
      return tpl as CardTemplate;
    }
  );

  const storageBytesUsed = (storageRes.data ?? []).reduce(
    (sum, r) => sum + Number((r as { size_bytes: number }).size_bytes || 0),
    0
  );

  return {
    profile,
    notifications,
    groups,
    activeGroup,
    boards: (boardsRes.data ?? []) as Board[],
    members: directory.members,
    agents: directory.agents,
    labels: directory.labels,
    categories: directory.categories,
    templates,
    storageBytesUsed,
  };
}

export async function loadArchivePageBundle(
  db: SupabaseClient,
  user: VerifiedAuthUser,
  groupId?: string
): Promise<ArchiveWorkspaceData | null> {
  const { profile, notifications, groups } = await loadUserBootstrap(db, user);
  if (groups.length === 0) return null;

  const activeGroup = (groupId ? groups.find((g) => g.id === groupId) : null) ?? groups[0];

  await autoArchiveExpiredCardsForGroup(db, activeGroup.id);

  const [boardsRes, directory, colsRes, lanesRes, archivedRes] = await Promise.all([
    db
      .from("boards")
      .select("*")
      .eq("group_id", activeGroup.id)
      .eq("is_archived", false)
      .order("position", { ascending: true }),
    getGroupDirectory(db, activeGroup.id),
    db
      .from("columns")
      .select("*, boards!inner(group_id)")
      .eq("boards.group_id", activeGroup.id)
      .order("position", { ascending: true }),
    db
      .from("swimlanes")
      .select("*, boards!inner(group_id)")
      .eq("boards.group_id", activeGroup.id)
      .order("position", { ascending: true }),
    db
      .from("cards")
      .select(`${EMBEDDED_BOARD_CARDS_SELECT}, boards!inner(group_id, is_archived)`)
      .eq("boards.group_id", activeGroup.id)
      .eq("boards.is_archived", false)
      .eq("is_archived", true)
      .order("archived_at", { ascending: false })
      .order("updated_at", { ascending: false })
      .limit(250),
  ]);

  const columns = ((colsRes.data ?? []) as Array<Column & { boards?: unknown }>).map(
    ({ boards: _b, ...col }) => {
      void _b;
      return col as Column;
    }
  );
  const swimlanes = ((lanesRes.data ?? []) as Array<Swimlane & { boards?: unknown }>).map(
    ({ boards: _b, ...lane }) => {
      void _b;
      return lane as Swimlane;
    }
  );

  const archivedCards = await hydrateEmbeddedCardRows(
    db,
    (archivedRes.data ?? []) as Record<string, unknown>[],
    directory.members,
    directory.agents,
    directory.labels,
    directory.categories,
    { signCoverUrlsOnly: true }
  );

  return {
    profile,
    notifications,
    groups,
    activeGroup,
    boards: (boardsRes.data ?? []) as Board[],
    columns,
    swimlanes,
    members: directory.members,
    agents: directory.agents,
    labels: directory.labels,
    categories: directory.categories,
    archivedCards,
  };
}

export async function getBoardWorkspaceData(
  db: SupabaseClient,
  userId: string,
  options?: { groupId?: string; boardId?: string }
): Promise<BoardWorkspaceData | null> {
  const { data: memberships } = await db
    .from("group_members")
    .select("group_id, groups(*)")
    .eq("user_id", userId);

  const groups: Group[] = (memberships ?? [])
    .map((m) => (Array.isArray(m.groups) ? m.groups[0] : m.groups) as Group | null)
    .filter((g): g is Group => Boolean(g));

  if (groups.length === 0) return null;

  let activeBoard: Board | null = null;
  let activeGroup: Group | null = null;

  if (options?.boardId) {
    const { data: boardRow } = await db
      .from("boards")
      .select("*")
      .eq("id", options.boardId)
      .maybeSingle();
    if (boardRow) {
      activeBoard = boardRow as Board;
      activeGroup = groups.find((g) => g.id === boardRow.group_id) ?? null;
    }
  }

  if (!activeGroup) {
    activeGroup =
      (options?.groupId ? groups.find((g) => g.id === options.groupId) : null) ?? groups[0];
  }

  const { data: boardRows } = await db
    .from("boards")
    .select("*")
    .eq("group_id", activeGroup.id)
    .eq("is_archived", false)
    .order("position", { ascending: true });

  const boards = (boardRows ?? []) as Board[];
  if (!activeBoard) {
    activeBoard = boards[0] ?? null;
  }

  if (!activeBoard) {
    // Auto-create an empty board if the group somehow has none
    const { data: created } = await db
      .from("boards")
      .insert({ group_id: activeGroup.id, name: "Content Pipeline", position: 1000 })
      .select("*")
      .single();
    activeBoard = created as Board;
    boards.push(activeBoard);
  }

  const [{ members, agents, labels, categories }, colsRes, lanesRes, tplRes, cardsRes, storageRes] =
    await Promise.all([
      getGroupDirectory(db, activeGroup.id),
      db
        .from("columns")
        .select("*")
        .eq("board_id", activeBoard.id)
        .order("position", { ascending: true }),
      db
        .from("swimlanes")
        .select("*")
        .eq("board_id", activeBoard.id)
        .order("position", { ascending: true }),
      db
        .from("card_templates")
        .select("*")
        .eq("board_id", activeBoard.id)
        .order("created_at", { ascending: true }),
      db
        .from("cards")
        .select("*")
        .eq("board_id", activeBoard.id)
        .eq("is_archived", false)
        .order("position", { ascending: true }),
      db
        .from("card_attachments")
        .select("size_bytes, cards!inner(board_id, boards!inner(group_id))")
        .eq("cards.boards.group_id", activeGroup.id),
    ]);

  const rawBoardRows = (cardsRes.data ?? []) as Record<string, unknown>[];
  const expiredBoardRows = rawBoardRows.filter((row) =>
    isCardDueForAutoArchive({
      is_archived: Boolean(row.is_archived),
      completed_at: (row.completed_at as string | null | undefined) ?? null,
    })
  );
  if (expiredBoardRows.length > 0) {
    await autoArchiveExpiredCardRows(
      db,
      expiredBoardRows.map((row) => ({
        id: String(row.id),
        board_id: String(row.board_id),
        title: typeof row.title === "string" ? row.title : undefined,
      })),
      activeGroup.id
    );
  }
  const expiredBoardIdSet = new Set(expiredBoardRows.map((row) => String(row.id)));
  const activeBoardRows =
    expiredBoardIdSet.size > 0
      ? rawBoardRows.filter((row) => !expiredBoardIdSet.has(String(row.id)))
      : rawBoardRows;

  const cards = await hydrateCardsForBoard(
    db,
    activeBoardRows,
    members,
    agents,
    labels,
    categories
  );

  const storageBytesUsed = (storageRes.data ?? []).reduce(
    (sum, r) => sum + Number((r as { size_bytes: number }).size_bytes || 0),
    0
  );

  return {
    group: activeGroup,
    groups,
    board: activeBoard,
    boards,
    members,
    agents,
    columns: (colsRes.data ?? []) as Column[],
    swimlanes: (lanesRes.data ?? []) as Swimlane[],
    labels,
    categories,
    templates: (tplRes.data ?? []) as CardTemplate[],
    cards,
    storageBytesUsed,
    autoArchivedCount: expiredBoardRows.length,
  };
}

export async function getWorkspaceContextForGroup(
  db: SupabaseClient,
  groupId: string,
  boardId?: string
) {
  const [{ data: group }, { data: boards }, directory] = await Promise.all([
    db.from("groups").select("*").eq("id", groupId).single(),
    db
      .from("boards")
      .select("*")
      .eq("group_id", groupId)
      .eq("is_archived", false)
      .order("position", { ascending: true }),
    getGroupDirectory(db, groupId),
  ]);

  const boardList = (boards ?? []) as Board[];
  const sanitizedBoards = boardList.map((b) => redactSecretsForMcp(b) as Omit<Board, "calendar_ics_token">);
  const targetBoard =
    (boardId ? boardList.find((b) => b.id === boardId) : boardList[0]) ?? null;
  const sanitizedActiveBoard = targetBoard
    ? (redactSecretsForMcp(targetBoard) as Omit<Board, "calendar_ics_token">)
    : null;

  let columns: Column[] = [];
  let swimlanes: Swimlane[] = [];
  let templates: CardTemplate[] = [];
  let overdueCards: SlimCardSummary[] = [];
  let readyForMusicCount = 0;

  if (targetBoard) {
    const [colsRes, lanesRes, tplRes, boardCardsRes] = await Promise.all([
      db.from("columns").select("*").eq("board_id", targetBoard.id).order("position"),
      db.from("swimlanes").select("*").eq("board_id", targetBoard.id).order("position"),
      db.from("card_templates").select("*").eq("board_id", targetBoard.id).order("created_at"),
      db
        .from("cards")
        .select(
          "id, title, status, column_id, swimlane_id, publish_at, publish_at_is_hard_deadline, assigned_agent_id, claimed_by_agent_id, claim_expires_at, excerpt_slug, updated_at, is_archived, completed_at, video_url, cover_url, cover_image_url, transcript_url, transcript_text, source_youtube_url, video_metadata, cover_metadata, source_youtube_metadata"
        )
        .eq("board_id", targetBoard.id)
        .eq("is_archived", false),
    ]);
    columns = (colsRes.data ?? []) as Column[];
    swimlanes = (lanesRes.data ?? []) as Swimlane[];
    templates = (tplRes.data ?? []) as CardTemplate[];

    const colMap = new Map(columns.map((c) => [c.id, c]));
    const laneMap = new Map(swimlanes.map((l) => [l.id, l]));
    const agentMap = new Map(directory.agents.map((a) => [a.id, a]));
    const activeRows = (boardCardsRes.data ?? []) as Record<string, unknown>[];
    readyForMusicCount = activeRows.filter((r) => r.status === "ready_for_music").length;
    overdueCards = activeRows
      .filter((r) =>
        computeIsCardOverdue({
          publish_at: (r.publish_at as string | null) ?? null,
          status: (r.status as string | null) ?? "draft",
          is_archived: Boolean(r.is_archived),
          completed_at: (r.completed_at as string | null) ?? null,
        })
      )
      .map((r) => {
        const col = colMap.get(String(r.column_id)) ?? null;
        const lane = r.swimlane_id ? laneMap.get(String(r.swimlane_id)) ?? null : null;
        const ag = r.assigned_agent_id ? agentMap.get(String(r.assigned_agent_id)) ?? null : null;
        const hasVideo = Boolean(r.video_url);
        const hasCover = Boolean(r.cover_url || r.cover_image_url);
        const hasSourceYt = Boolean(r.source_youtube_url);
        const vMeta = r.video_metadata as ArtifactMetadata | null | undefined;
        const cMeta = r.cover_metadata as ArtifactMetadata | null | undefined;
        const sMeta = r.source_youtube_metadata as ArtifactMetadata | null | undefined;
        return {
          id: String(r.id),
          title: String(r.title ?? ""),
          status: ((r.status as CardWorkflowStatus) ?? "draft"),
          column: col ? { id: col.id, name: col.name } : null,
          swimlane: lane ? { id: lane.id, name: lane.name } : null,
          publish_at: (r.publish_at as string | null) ?? null,
          publish_at_is_hard_deadline: Boolean(r.publish_at_is_hard_deadline),
          is_overdue: true,
          assigned_agent: ag ? { id: ag.id, name: ag.name } : null,
          claimed_by_agent_id: (r.claimed_by_agent_id as string | null) ?? null,
          claim_expires_at: (r.claim_expires_at as string | null) ?? null,
          excerpt_slug: (r.excerpt_slug as string | null) ?? null,
          updated_at: String(r.updated_at ?? ""),
          artifacts: {
            has_video: hasVideo,
            has_cover: hasCover,
            has_transcript: Boolean(r.transcript_url || r.transcript_text),
            has_source_youtube: hasSourceYt,
            has_ig_caption: false,
            all_required_present: false,
            all_required_validated: Boolean(
              hasVideo && hasCover && hasSourceYt && vMeta?.reachable && cMeta?.reachable && sMeta?.reachable
            ),
          },
        };
      });
  }

  return redactSecretsForMcp({
    group: group as Group,
    boards: sanitizedBoards,
    active_board: sanitizedActiveBoard,
    columns,
    swimlanes,
    members: directory.members.map((m) => ({
      user_id: m.user_id,
      role: m.role,
      display_name: m.profile?.display_name ?? "",
      email: m.profile?.email ?? "",
    })),
    agents: directory.agents.map((a) => ({
      id: a.id,
      name: a.name,
      role: a.role,
    })),
    labels: directory.labels,
    categories: directory.categories,
    templates,
    ready_for_music_count: readyForMusicCount,
    overdue_cards: overdueCards,
  });
}

export async function assertUniqueBoardName(
  db: SupabaseClient,
  groupId: string,
  candidateName: string,
  excludeBoardId?: string
): Promise<string> {
  const trimmed = candidateName.trim();
  if (!trimmed) {
    throw new Error("Board name is required.");
  }

  const { data: existingBoards } = await db
    .from("boards")
    .select("id, name")
    .eq("group_id", groupId)
    .eq("is_archived", false);

  const duplicate = (existingBoards ?? []).some(
    (b) =>
      b.id !== excludeBoardId &&
      String(b.name).trim().toLowerCase() === trimmed.toLowerCase()
  );

  if (duplicate) {
    throw new Error(`A board named "${trimmed}" already exists in this group.`);
  }
  return trimmed;
}

export async function createGroup(db: SupabaseClient, userId: string, name: string) {
  const baseSlug = slugify(name);
  const uniqueSlug = `${baseSlug}-${Math.random().toString(36).slice(2, 6)}`;

  const { data: group, error } = await db
    .from("groups")
    .insert({ name: name.trim(), slug: uniqueSlug, created_by: userId })
    .select("*")
    .single();

  if (error || !group) throw new Error(error?.message ?? "Failed to create group");

  await db.from("group_members").insert({
    group_id: group.id,
    user_id: userId,
    role: "owner",
  });

  // Create one empty board (zero columns by default per user requirement)
  const { data: board } = await db
    .from("boards")
    .insert({ group_id: group.id, name: "Content Pipeline", position: 1000 })
    .select("*")
    .single();

  return { group: group as Group, board: board as Board };
}

async function assertGroupAdmin(
  callerDb: SupabaseClient,
  callerUserId: string,
  groupId: string
) {
  const { data: membership } = await callerDb
    .from("group_members")
    .select("role")
    .eq("group_id", groupId)
    .eq("user_id", callerUserId)
    .maybeSingle();

  if (!membership || !["owner", "admin"].includes(membership.role)) {
    throw new Error("Only group owners or admins can manage members");
  }
}

export async function addGroupMemberByEmail(
  callerDb: SupabaseClient,
  callerUserId: string,
  groupId: string,
  email: string,
  role: "admin" | "member" = "member",
  telegramUsername?: string | null
) {
  await assertGroupAdmin(callerDb, callerUserId, groupId);

  const admin = createAdminClient();
  const { data: targetProfile } = await admin
    .from("profiles")
    .select("id, email, display_name, telegram_username")
    .ilike("email", email.trim())
    .maybeSingle();

  if (!targetProfile) {
    throw new Error(
      "No user found with that email. Use 'Create New User' or add the user in Supabase Auth first."
    );
  }

  const normalizedHandle = normalizeTelegramUsername(telegramUsername);
  if (normalizedHandle) {
    await admin
      .from("profiles")
      .update({ telegram_username: normalizedHandle })
      .eq("id", targetProfile.id);
  }

  const { error } = await admin.from("group_members").upsert(
    {
      group_id: groupId,
      user_id: targetProfile.id,
      role,
    },
    { onConflict: "group_id,user_id" }
  );

  if (error) throw new Error(error.message);
  return {
    ...targetProfile,
    telegram_username: normalizedHandle ?? targetProfile.telegram_username ?? null,
  };
}

export async function createGroupUserAndAddMember(
  callerDb: SupabaseClient,
  callerUserId: string,
  groupId: string,
  input: {
    email: string;
    password: string;
    displayName: string;
    telegramUsername?: string | null;
    role?: "admin" | "member";
  }
) {
  await assertGroupAdmin(callerDb, callerUserId, groupId);

  const email = input.email.trim().toLowerCase();
  const displayName = input.displayName.trim();
  const password = input.password;
  const tgUsername = normalizeTelegramUsername(input.telegramUsername);
  const role = input.role ?? "member";

  if (!email) throw new Error("Email is required.");
  if (password.length < 6) throw new Error("Password must be at least 6 characters.");
  if (!displayName) throw new Error("Display name is required.");

  const admin = createAdminClient();
  const { data: existingProfile } = await admin
    .from("profiles")
    .select("id")
    .ilike("email", email)
    .maybeSingle();

  if (existingProfile) {
    throw new Error(
      "A user with that email already exists. Switch to 'Add Existing' to add them to this group."
    );
  }

  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      display_name: displayName,
      ...(tgUsername ? { telegram_username: tgUsername } : {}),
    },
  });

  if (createError || !created.user) {
    throw new Error(createError?.message || "Failed to create user");
  }

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .upsert(
      {
        id: created.user.id,
        email,
        display_name: displayName,
        ...(tgUsername ? { telegram_username: tgUsername } : {}),
      },
      { onConflict: "id" }
    )
    .select("id, email, display_name, telegram_username")
    .single();

  if (profileError) throw new Error(profileError.message);

  const { error: memberError } = await admin.from("group_members").upsert(
    {
      group_id: groupId,
      user_id: created.user.id,
      role,
    },
    { onConflict: "group_id,user_id" }
  );

  if (memberError) throw new Error(memberError.message);
  return profile;
}

async function assertAdminAndTargetMembership(
  callerDb: SupabaseClient,
  callerUserId: string,
  groupId: string,
  targetUserId: string
) {
  await assertGroupAdmin(callerDb, callerUserId, groupId);

  const admin = createAdminClient();
  const { data: targetMembership } = await admin
    .from("group_members")
    .select("user_id")
    .eq("group_id", groupId)
    .eq("user_id", targetUserId)
    .maybeSingle();

  if (!targetMembership) {
    throw new Error("Target user is not a member of this group.");
  }
  return admin;
}

export async function updateGroupMemberTelegramUsername(
  callerDb: SupabaseClient,
  callerUserId: string,
  groupId: string,
  targetUserId: string,
  telegramUsername: string | null
) {
  const admin = await assertAdminAndTargetMembership(callerDb, callerUserId, groupId, targetUserId);
  const cleaned = normalizeTelegramUsername(telegramUsername);
  const { data, error } = await admin
    .from("profiles")
    .update({ telegram_username: cleaned })
    .eq("id", targetUserId)
    .select("id, display_name, telegram_username")
    .single();

  if (error) throw new Error(error.message);
  return data;
}

export async function updateGroupMemberCardColor(
  callerDb: SupabaseClient,
  callerUserId: string,
  groupId: string,
  targetUserId: string,
  cardColor: string | null
) {
  const admin = await assertAdminAndTargetMembership(callerDb, callerUserId, groupId, targetUserId);
  const { data: current } = await admin
    .from("profiles")
    .select("notification_prefs")
    .eq("id", targetUserId)
    .single();

  const currentPrefs = ((current?.notification_prefs as Record<string, unknown> | null) ?? {});
  const cleanedColor =
    cardColor && /^#[0-9a-fA-F]{6}$/.test(cardColor.trim()) ? cardColor.trim() : null;

  const { data, error } = await admin
    .from("profiles")
    .update({
      notification_prefs: {
        ...currentPrefs,
        card_color: cleanedColor,
      },
    })
    .eq("id", targetUserId)
    .select("*")
    .single();

  if (error) throw new Error(error.message);
  return data as Profile;
}

function findDuplicateByName(
  rows: Array<{ id: string; name: string }>,
  candidateName: string,
  excludeId?: string
): boolean {
  const normalized = candidateName.trim().toLowerCase();
  return rows.some(
    (r) => r.id !== excludeId && String(r.name).trim().toLowerCase() === normalized
  );
}

export async function createColumn(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  input: {
    boardId: string;
    name: string;
    color?: string;
    wipLimit?: number | null;
    isDoneColumn?: boolean;
    position?: number;
  }
): Promise<Column> {
  await assertBoardInGroup(db, input.boardId, groupId);
  const trimmedName = input.name.trim();
  if (!trimmedName) throw new Error("Column name is required.");

  const { data: existing } = await db
    .from("columns")
    .select("id, name, position")
    .eq("board_id", input.boardId);

  const rows = (existing ?? []) as Array<{ id: string; name: string; position: number }>;
  if (findDuplicateByName(rows, trimmedName)) {
    throw new Error(`A column named "${trimmedName}" already exists on this board.`);
  }

  const position =
    input.position !== undefined
      ? input.position
      : nextFractionalPosition(rows.map((r) => Number(r.position)));

  const { data, error } = await db
    .from("columns")
    .insert({
      board_id: input.boardId,
      name: trimmedName,
      color: input.color ?? "slate",
      wip_limit: input.wipLimit ?? null,
      is_done_column: input.isDoneColumn ?? false,
      position,
    })
    .select("*")
    .single();

  if (error || !data) {
    if (error?.code === "23505") {
      throw new Error(`A column named "${trimmedName}" already exists on this board.`);
    }
    throw new Error(error?.message ?? "Failed to create column");
  }

  await logActivity(db, {
    groupId,
    boardId: input.boardId,
    actor,
    action: "column.created",
    metadata: { column_id: data.id, name: data.name },
  });

  return data as Column;
}

export async function updateColumn(
  db: SupabaseClient,
  groupId: string,
  columnId: string,
  patch: {
    name?: string;
    color?: string;
    wipLimit?: number | null;
    isDoneColumn?: boolean;
    position?: number;
  }
): Promise<Column> {
  const { data: existing } = await db
    .from("columns")
    .select("id, board_id, is_done_column, boards!inner(group_id)")
    .eq("id", columnId)
    .eq("boards.group_id", groupId)
    .maybeSingle();

  if (!existing) throw new Error("Column not found in this group");
  const wasDoneColumn = Boolean(existing.is_done_column);

  const updatePayload: Record<string, unknown> = {};
  if (patch.name !== undefined) {
    const trimmedName = patch.name.trim();
    if (!trimmedName) throw new Error("Column name cannot be empty.");
    const { data: siblings } = await db
      .from("columns")
      .select("id, name")
      .eq("board_id", existing.board_id);
    if (findDuplicateByName((siblings ?? []) as Array<{ id: string; name: string }>, trimmedName, columnId)) {
      throw new Error(`A column named "${trimmedName}" already exists on this board.`);
    }
    updatePayload.name = trimmedName;
  }
  if (patch.color !== undefined) updatePayload.color = patch.color;
  if (patch.wipLimit !== undefined) updatePayload.wip_limit = patch.wipLimit;
  if (patch.isDoneColumn !== undefined) updatePayload.is_done_column = patch.isDoneColumn;
  if (patch.position !== undefined) updatePayload.position = patch.position;

  const { data, error } = await db
    .from("columns")
    .update(updatePayload)
    .eq("id", columnId)
    .select("*")
    .single();

  if (error || !data) {
    if (error?.code === "23505") {
      throw new Error(`A column named "${patch.name?.trim()}" already exists on this board.`);
    }
    throw new Error(error?.message ?? "Failed to update column");
  }

  if (
    patch.isDoneColumn !== undefined &&
    patch.isDoneColumn !== wasDoneColumn
  ) {
    if (patch.isDoneColumn) {
      await db
        .from("cards")
        .update({ completed_at: new Date().toISOString() })
        .eq("column_id", columnId)
        .eq("is_archived", false)
        .is("completed_at", null);
    } else {
      await db
        .from("cards")
        .update({ completed_at: null })
        .eq("column_id", columnId)
        .eq("is_archived", false);
    }
  }

  return data as Column;
}

export async function deleteColumn(db: SupabaseClient, groupId: string, columnId: string) {
  const { data: existing } = await db
    .from("columns")
    .select("id, boards!inner(group_id)")
    .eq("id", columnId)
    .eq("boards.group_id", groupId)
    .maybeSingle();

  if (!existing) throw new Error("Column not found in this group");

  const { error } = await db.from("columns").delete().eq("id", columnId);
  if (error) throw new Error(error.message);
}

export async function reorderColumns(
  db: SupabaseClient,
  groupId: string,
  boardId: string,
  orderedColumnIds: string[]
): Promise<Column[]> {
  await assertBoardInGroup(db, boardId, groupId);

  const { data: existingRows, error: fetchError } = await db
    .from("columns")
    .select("*")
    .eq("board_id", boardId)
    .order("position", { ascending: true });

  if (fetchError) throw new Error(fetchError.message);
  const existing = (existingRows ?? []) as Column[];
  if (existing.length === 0) return [];

  const existingById = new Map(existing.map((c) => [c.id, c]));
  const seen = new Set<string>();
  const ordered: Column[] = [];

  for (const id of orderedColumnIds) {
    const col = existingById.get(id);
    if (col && !seen.has(id)) {
      seen.add(id);
      ordered.push(col);
    }
  }
  for (const col of existing) {
    if (!seen.has(col.id)) {
      seen.add(col.id);
      ordered.push(col);
    }
  }

  const updates: Array<{ col: Column; nextPos: number }> = [];
  const result: Column[] = ordered.map((col, idx) => {
    const nextPos = (idx + 1) * 1000;
    if (Number(col.position) !== nextPos) {
      updates.push({ col, nextPos });
    }
    return { ...col, position: nextPos };
  });

  if (updates.length > 0) {
    const responses = await Promise.all(
      updates.map(({ col, nextPos }) =>
        db
          .from("columns")
          .update({ position: nextPos })
          .eq("id", col.id)
          .eq("board_id", boardId)
      )
    );
    const failed = responses.find((r) => r.error);
    if (failed?.error) throw new Error(failed.error.message);
  }

  return result;
}

export async function createSwimlane(
  db: SupabaseClient,
  groupId: string,
  actor: ActorContext,
  input: { boardId: string; name: string; color?: string; position?: number }
): Promise<Swimlane> {
  await assertBoardInGroup(db, input.boardId, groupId);
  const trimmedName = input.name.trim();
  if (!trimmedName) throw new Error("Swimlane name is required.");

  const { data: existing } = await db
    .from("swimlanes")
    .select("id, name, position")
    .eq("board_id", input.boardId);

  const rows = (existing ?? []) as Array<{ id: string; name: string; position: number }>;
  if (findDuplicateByName(rows, trimmedName)) {
    throw new Error(`A swimlane named "${trimmedName}" already exists on this board.`);
  }

  const position =
    input.position !== undefined
      ? input.position
      : nextFractionalPosition(rows.map((r) => Number(r.position)));

  const { data, error } = await db
    .from("swimlanes")
    .insert({
      board_id: input.boardId,
      name: trimmedName,
      color: input.color ?? "indigo",
      position,
    })
    .select("*")
    .single();

  if (error || !data) {
    if (error?.code === "23505") {
      throw new Error(`A swimlane named "${trimmedName}" already exists on this board.`);
    }
    throw new Error(error?.message ?? "Failed to create swimlane");
  }

  await logActivity(db, {
    groupId,
    boardId: input.boardId,
    actor,
    action: "swimlane.created",
    metadata: { swimlane_id: data.id, name: data.name },
  });

  return data as Swimlane;
}

export async function updateSwimlane(
  db: SupabaseClient,
  groupId: string,
  swimlaneId: string,
  patch: { name?: string; color?: string; position?: number; isCollapsed?: boolean }
): Promise<Swimlane> {
  const { data: existing } = await db
    .from("swimlanes")
    .select("id, board_id, boards!inner(group_id)")
    .eq("id", swimlaneId)
    .eq("boards.group_id", groupId)
    .maybeSingle();

  if (!existing) throw new Error("Swimlane not found in this group");

  const updatePayload: Record<string, unknown> = {};
  if (patch.name !== undefined) {
    const trimmedName = patch.name.trim();
    if (!trimmedName) throw new Error("Swimlane name cannot be empty.");
    const { data: siblings } = await db
      .from("swimlanes")
      .select("id, name")
      .eq("board_id", existing.board_id);
    if (findDuplicateByName((siblings ?? []) as Array<{ id: string; name: string }>, trimmedName, swimlaneId)) {
      throw new Error(`A swimlane named "${trimmedName}" already exists on this board.`);
    }
    updatePayload.name = trimmedName;
  }
  if (patch.color !== undefined) updatePayload.color = patch.color;
  if (patch.position !== undefined) updatePayload.position = patch.position;
  if (patch.isCollapsed !== undefined) updatePayload.is_collapsed = patch.isCollapsed;

  const { data, error } = await db
    .from("swimlanes")
    .update(updatePayload)
    .eq("id", swimlaneId)
    .select("*")
    .single();

  if (error || !data) {
    if (error?.code === "23505") {
      throw new Error(`A swimlane named "${patch.name?.trim()}" already exists on this board.`);
    }
    throw new Error(error?.message ?? "Failed to update swimlane");
  }
  return data as Swimlane;
}

export async function deleteSwimlane(db: SupabaseClient, groupId: string, swimlaneId: string) {
  const { data: existing } = await db
    .from("swimlanes")
    .select("id, boards!inner(group_id)")
    .eq("id", swimlaneId)
    .eq("boards.group_id", groupId)
    .maybeSingle();

  if (!existing) throw new Error("Swimlane not found in this group");

  const { error } = await db.from("swimlanes").delete().eq("id", swimlaneId);
  if (error) throw new Error(error.message);
}

export async function createLabel(
  db: SupabaseClient,
  groupId: string,
  name: string,
  color: string
): Promise<Label> {
  const trimmedName = name.trim();
  if (!trimmedName) throw new Error("Label name is required.");

  const { data: existingLabels } = await db
    .from("labels")
    .select("id, name")
    .eq("group_id", groupId);
  if (findDuplicateByName((existingLabels ?? []) as Array<{ id: string; name: string }>, trimmedName)) {
    throw new Error(`A label named "${trimmedName}" already exists in this group.`);
  }

  const { data, error } = await db
    .from("labels")
    .insert({ group_id: groupId, name: trimmedName, color })
    .select("*")
    .single();
  if (error || !data) {
    if (error?.code === "23505") {
      throw new Error(`A label named "${trimmedName}" already exists in this group.`);
    }
    throw new Error(error?.message ?? "Failed to create label");
  }
  return data as Label;
}

export async function createCategory(
  db: SupabaseClient,
  groupId: string,
  name: string,
  color: string
): Promise<Category> {
  const trimmedName = name.trim();
  if (!trimmedName) throw new Error("Category name is required.");

  const { data: existingCategories } = await db
    .from("categories")
    .select("id, name")
    .eq("group_id", groupId);
  if (
    findDuplicateByName(
      (existingCategories ?? []) as Array<{ id: string; name: string }>,
      trimmedName
    )
  ) {
    throw new Error(`A category named "${trimmedName}" already exists in this group.`);
  }

  const { data, error } = await db
    .from("categories")
    .insert({ group_id: groupId, name: trimmedName, color })
    .select("*")
    .single();
  if (error || !data) {
    if (error?.code === "23505") {
      throw new Error(`A category named "${trimmedName}" already exists in this group.`);
    }
    throw new Error(error?.message ?? "Failed to create category");
  }
  return data as Category;
}

async function deleteGroupTaxonomyItem(
  db: SupabaseClient,
  table: "labels" | "categories",
  templateField: "default_label_ids" | "default_category_ids",
  groupId: string,
  itemId: string
) {
  const kindLabel = table === "labels" ? "Label" : "Category";
  const { data: existing } = await db
    .from(table)
    .select("id")
    .eq("id", itemId)
    .eq("group_id", groupId)
    .maybeSingle();

  if (!existing) throw new Error(`${kindLabel} not found in this group.`);

  const { error } = await db.from(table).delete().eq("id", itemId).eq("group_id", groupId);
  if (error) throw new Error(error.message);

  // Clean deleted IDs out of any board card templates so template instantiation stays valid.
  const { data: boardRows } = await db.from("boards").select("id").eq("group_id", groupId);
  const boardIds = (boardRows ?? []).map((b) => String(b.id));
  if (boardIds.length === 0) return;

  const { data: templates } = await db
    .from("card_templates")
    .select(`id, ${templateField}`)
    .in("board_id", boardIds);

  for (const tpl of templates ?? []) {
    const row = tpl as Record<string, unknown>;
    const currentIds = Array.isArray(row[templateField]) ? (row[templateField] as string[]) : [];
    if (currentIds.includes(itemId)) {
      await db
        .from("card_templates")
        .update({ [templateField]: currentIds.filter((id) => id !== itemId) })
        .eq("id", String(row.id));
    }
  }
}

export async function deleteLabel(db: SupabaseClient, groupId: string, labelId: string) {
  await deleteGroupTaxonomyItem(db, "labels", "default_label_ids", groupId, labelId);
}

export async function deleteCategory(db: SupabaseClient, groupId: string, categoryId: string) {
  await deleteGroupTaxonomyItem(db, "categories", "default_category_ids", groupId, categoryId);
}

export async function createCardTemplate(
  db: SupabaseClient,
  groupId: string,
  input: {
    boardId: string;
    name: string;
    defaultDescription?: string;
    defaultLabelIds?: string[];
    defaultCategoryIds?: string[];
    defaultCopyFields?: unknown[];
    defaultChecklists?: unknown[];
    defaultFields?: Record<string, unknown>;
  }
): Promise<CardTemplate> {
  await assertBoardInGroup(db, input.boardId, groupId);
  const trimmedName = input.name.trim();
  if (!trimmedName) throw new Error("Template name is required.");

  const { data: existingTemplates } = await db
    .from("card_templates")
    .select("id, name")
    .eq("board_id", input.boardId);

  if (
    findDuplicateByName(
      (existingTemplates ?? []) as Array<{ id: string; name: string }>,
      trimmedName
    )
  ) {
    throw new Error(`A template named "${trimmedName}" already exists on this board.`);
  }

  const insertData: Record<string, unknown> = {
    board_id: input.boardId,
    name: trimmedName,
    default_description: input.defaultDescription ?? "",
    default_label_ids: input.defaultLabelIds ?? [],
    default_category_ids: input.defaultCategoryIds ?? [],
    default_copy_fields: input.defaultCopyFields ?? [],
    default_checklists: input.defaultChecklists ?? [],
  };
  if (input.defaultFields !== undefined) {
    insertData.default_fields = input.defaultFields;
  }

  const { data, error } = await db
    .from("card_templates")
    .insert(insertData)
    .select("*")
    .single();

  if (error || !data) {
    if (error?.code === "23505") {
      throw new Error(`A template named "${trimmedName}" already exists on this board.`);
    }
    throw new Error(error?.message ?? "Failed to create template");
  }
  return data as CardTemplate;
}

export async function ensureInstagramReelTemplate(
  db: SupabaseClient,
  groupId: string,
  boardId: string
): Promise<CardTemplate> {
  await assertBoardInGroup(db, boardId, groupId);
  const { data: existing } = await db
    .from("card_templates")
    .select("*")
    .eq("board_id", boardId);

  const matched = ((existing ?? []) as CardTemplate[]).find(
    (t) => t.name.trim().toLowerCase() === INSTAGRAM_REEL_TEMPLATE_NAME.toLowerCase()
  );
  if (matched) return matched;

  return createCardTemplate(db, groupId, {
    boardId,
    name: INSTAGRAM_REEL_TEMPLATE_PRESET.name,
    defaultDescription: INSTAGRAM_REEL_TEMPLATE_PRESET.default_description,
    defaultCopyFields: INSTAGRAM_REEL_TEMPLATE_PRESET.default_copy_fields,
    defaultChecklists: INSTAGRAM_REEL_TEMPLATE_PRESET.default_checklists,
    defaultFields: INSTAGRAM_REEL_TEMPLATE_PRESET.default_fields,
  });
}

export async function updateCardTemplate(
  db: SupabaseClient,
  groupId: string,
  templateId: string,
  patch: {
    name?: string;
    defaultDescription?: string;
    defaultLabelIds?: string[];
    defaultCategoryIds?: string[];
    defaultCopyFields?: unknown[];
    defaultChecklists?: unknown[];
  }
): Promise<CardTemplate> {
  const { data: existing } = await db
    .from("card_templates")
    .select("id, board_id, boards!inner(group_id)")
    .eq("id", templateId)
    .eq("boards.group_id", groupId)
    .maybeSingle();

  if (!existing) throw new Error("Template not found in this group");

  const updatePayload: Record<string, unknown> = {};
  if (patch.name !== undefined) {
    const trimmedName = patch.name.trim();
    if (!trimmedName) throw new Error("Template name cannot be empty.");
    const { data: siblings } = await db
      .from("card_templates")
      .select("id, name")
      .eq("board_id", existing.board_id);
    if (
      findDuplicateByName(
        (siblings ?? []) as Array<{ id: string; name: string }>,
        trimmedName,
        templateId
      )
    ) {
      throw new Error(`A template named "${trimmedName}" already exists on this board.`);
    }
    updatePayload.name = trimmedName;
  }
  if (patch.defaultDescription !== undefined) {
    updatePayload.default_description = patch.defaultDescription;
  }
  if (patch.defaultLabelIds !== undefined) {
    updatePayload.default_label_ids = patch.defaultLabelIds;
  }
  if (patch.defaultCategoryIds !== undefined) {
    updatePayload.default_category_ids = patch.defaultCategoryIds;
  }
  if (patch.defaultCopyFields !== undefined) {
    updatePayload.default_copy_fields = patch.defaultCopyFields;
  }
  if (patch.defaultChecklists !== undefined) {
    updatePayload.default_checklists = patch.defaultChecklists;
  }

  const { data, error } = await db
    .from("card_templates")
    .update(updatePayload)
    .eq("id", templateId)
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to update template");
  return data as CardTemplate;
}

export async function deleteCardTemplate(
  db: SupabaseClient,
  groupId: string,
  templateId: string
) {
  const { data: existing } = await db
    .from("card_templates")
    .select("id, boards!inner(group_id)")
    .eq("id", templateId)
    .eq("boards.group_id", groupId)
    .maybeSingle();

  if (!existing) throw new Error("Template not found in this group");
  const { error } = await db.from("card_templates").delete().eq("id", templateId);
  if (error) throw new Error(error.message);
}
