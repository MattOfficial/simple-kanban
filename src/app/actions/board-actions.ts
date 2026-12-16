"use server";

import { revalidatePath } from "next/cache";
import { buildUserActor } from "@/lib/auth/session";
import { getVerifiedAuthUser } from "@/lib/auth/fast-auth";
import type { CardSessionChanges } from "@/lib/card-session-batch";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateAgentToken } from "@/lib/auth/agent-auth";
import {
  escapeHtml,
  fetchTelegramRecentChats,
  getTelegramBotDiagnostics,
  registerTelegramWebhook,
  sendTelegramDetailed,
  type DetectedTelegramChat,
} from "@/lib/notifications/dispatch";
import { normalizeTelegramUsername } from "@/lib/utils";
import * as workspaceService from "@/lib/services/workspace-service";
import * as cardService from "@/lib/services/card-service";
import type { AgentRole, CardPriority, CopyFieldType } from "@/types/database";

async function requireUserActor() {
  const supabase = await createClient();
  const user = await getVerifiedAuthUser(supabase);
  if (!user) throw new Error("Not authenticated");

  const actor = buildUserActor(user);
  return { supabase, user, actor };
}

export async function createGroupAction(name: string) {
  const { supabase, user } = await requireUserActor();
  const result = await workspaceService.createGroup(supabase, user.id, name);
  revalidatePath("/", "layout");
  return result;
}

export async function addMemberAction(
  groupId: string,
  email: string,
  role: "admin" | "member",
  telegramUsername?: string | null
) {
  const { supabase, user } = await requireUserActor();
  const member = await workspaceService.addGroupMemberByEmail(
    supabase,
    user.id,
    groupId,
    email,
    role,
    telegramUsername
  );
  revalidatePath("/", "layout");
  return member;
}

export async function createGroupUserAction(
  groupId: string,
  input: {
    email: string;
    password: string;
    displayName: string;
    telegramUsername?: string | null;
    role: "admin" | "member";
  }
) {
  const { supabase, user } = await requireUserActor();
  const profile = await workspaceService.createGroupUserAndAddMember(
    supabase,
    user.id,
    groupId,
    input
  );
  revalidatePath("/", "layout");
  return profile;
}

export async function updateMemberTelegramUsernameAction(
  groupId: string,
  targetUserId: string,
  telegramUsername: string | null
) {
  const { supabase, user } = await requireUserActor();
  const updated = await workspaceService.updateGroupMemberTelegramUsername(
    supabase,
    user.id,
    groupId,
    targetUserId,
    telegramUsername
  );
  revalidatePath("/", "layout");
  return updated;
}

export async function updateMemberCardColorAction(
  groupId: string,
  targetUserId: string,
  cardColor: string | null
) {
  const { supabase, user } = await requireUserActor();
  const updated = await workspaceService.updateGroupMemberCardColor(
    supabase,
    user.id,
    groupId,
    targetUserId,
    cardColor
  );
  revalidatePath("/", "layout");
  return updated;
}

export async function updateGroupTelegramAction(groupId: string, chatId: string | null) {
  const { supabase } = await requireUserActor();
  const { error } = await supabase
    .from("groups")
    .update({ telegram_group_chat_id: chatId || null })
    .eq("id", groupId);
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function testTelegramAction(chatId: string) {
  await requireUserActor();
  const res = await sendTelegramDetailed(
    chatId,
    "<b>Simple Kanban Connected!</b>\nTelegram notifications are active."
  );
  if (!res.ok) {
    throw new Error(
      res.error || "Could not send Telegram message. Check TELEGRAM_BOT_TOKEN and chat ID."
    );
  }
  return { ok: true };
}

export async function getTelegramDiagnosticsAction() {
  await requireUserActor();
  return getTelegramBotDiagnostics();
}

export async function syncTelegramFromBotAction(): Promise<{
  linkedChatId: string | null;
  linkedUsername: string | null;
  webhookActive: boolean;
  chats: DetectedTelegramChat[];
  error?: string;
}> {
  const { supabase, user } = await requireUserActor();
  const { data: profile } = await supabase
    .from("profiles")
    .select("display_name, telegram_link_code")
    .eq("id", user.id)
    .maybeSingle();

  const updates = await fetchTelegramRecentChats();
  if (!updates.ok) {
    return {
      linkedChatId: null,
      linkedUsername: null,
      webhookActive: updates.webhookActive,
      chats: [],
      error: updates.error,
    };
  }

  let linkedChatId: string | null = null;
  let linkedUsername: string | null = null;
  const linkCode = profile?.telegram_link_code?.trim();
  if (linkCode) {
    const match = updates.chats.find(
      (c) => c.text === `/start ${linkCode}` || c.text.startsWith(`/start ${linkCode} `)
    );
    if (match) {
      linkedUsername = normalizeTelegramUsername(match.username);
      const updatePayload: Record<string, unknown> = {
        telegram_chat_id: match.chatId,
        telegram_link_code: null,
      };
      if (linkedUsername) updatePayload.telegram_username = linkedUsername;

      await supabase.from("profiles").update(updatePayload).eq("id", user.id);

      linkedChatId = match.chatId;
      await sendTelegramDetailed(
        match.chatId,
        `Linked! Hi <b>${escapeHtml(profile?.display_name || "there")}</b>, you will now receive ticket alerts here.`
      );
      revalidatePath("/settings");
    }
  }

  // Deduplicate chats by chatId (keeping the latest update per chat)
  const seen = new Set<string>();
  const uniqueChats: DetectedTelegramChat[] = [];
  for (const chat of updates.chats) {
    if (!seen.has(chat.chatId)) {
      seen.add(chat.chatId);
      uniqueChats.push(chat);
    }
  }

  return {
    linkedChatId,
    linkedUsername,
    webhookActive: false,
    chats: uniqueChats,
  };
}

export async function registerTelegramWebhookAction(groupId: string, originUrl?: string) {
  const { supabase, user } = await requireUserActor();
  const { data: member } = await supabase
    .from("group_members")
    .select("role")
    .eq("group_id", groupId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!member || (member.role !== "owner" && member.role !== "admin")) {
    throw new Error("Only group admins can register the Telegram webhook.");
  }

  return registerTelegramWebhook(originUrl);
}

export async function createBoardAction(groupId: string, name: string, description = "") {
  const { supabase } = await requireUserActor();
  const trimmed = await workspaceService.assertUniqueBoardName(supabase, groupId, name);

  const { data, error } = await supabase
    .from("boards")
    .insert({ group_id: groupId, name: trimmed, description: description.trim(), position: Date.now() })
    .select("*")
    .single();
  if (error || !data) {
    if (error?.code === "23505") {
      throw new Error(`A board named "${trimmed}" already exists in this group.`);
    }
    throw new Error(error?.message ?? "Failed to create board");
  }
  revalidatePath("/", "layout");
  return data;
}

export async function renameBoardAction(groupId: string, boardId: string, name: string) {
  const { supabase } = await requireUserActor();
  const trimmed = await workspaceService.assertUniqueBoardName(supabase, groupId, name, boardId);

  const { data, error } = await supabase
    .from("boards")
    .update({ name: trimmed })
    .eq("id", boardId)
    .eq("group_id", groupId)
    .select("*")
    .single();
  if (error || !data) {
    if (error?.code === "23505") {
      throw new Error(`A board named "${trimmed}" already exists in this group.`);
    }
    throw new Error(error?.message ?? "Failed to rename board");
  }
  revalidatePath("/", "layout");
  return data;
}

export async function deleteBoardAction(groupId: string, boardId: string) {
  const { supabase } = await requireUserActor();
  const { data: boards } = await supabase
    .from("boards")
    .select("id")
    .eq("group_id", groupId)
    .eq("is_archived", false);

  if ((boards ?? []).length <= 1) {
    throw new Error("Cannot delete the last remaining board in a group.");
  }

  const { error } = await supabase
    .from("boards")
    .delete()
    .eq("id", boardId)
    .eq("group_id", groupId);
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
}

export async function createColumnAction(
  groupId: string,
  boardId: string,
  name: string,
  color = "slate",
  wipLimit: number | null = null,
  isDoneColumn = false
) {
  const { supabase, actor } = await requireUserActor();
  return workspaceService.createColumn(supabase, groupId, actor, {
    boardId,
    name,
    color,
    wipLimit,
    isDoneColumn,
  });
}

export async function updateColumnAction(
  groupId: string,
  _boardId: string,
  columnId: string,
  patch: {
    name?: string;
    color?: string;
    wipLimit?: number | null;
    isDoneColumn?: boolean;
    position?: number;
  }
) {
  const { supabase } = await requireUserActor();
  return workspaceService.updateColumn(supabase, groupId, columnId, patch);
}

export async function deleteColumnAction(groupId: string, _boardId: string, columnId: string) {
  const { supabase } = await requireUserActor();
  await workspaceService.deleteColumn(supabase, groupId, columnId);
}

export async function reorderColumnsAction(
  groupId: string,
  boardId: string,
  orderedColumnIds: string[]
) {
  const { supabase } = await requireUserActor();
  return workspaceService.reorderColumns(supabase, groupId, boardId, orderedColumnIds);
}

export async function createSwimlaneAction(
  groupId: string,
  boardId: string,
  name: string,
  color = "indigo"
) {
  const { supabase, actor } = await requireUserActor();
  return workspaceService.createSwimlane(supabase, groupId, actor, {
    boardId,
    name,
    color,
  });
}

export async function updateSwimlaneAction(
  groupId: string,
  _boardId: string,
  swimlaneId: string,
  patch: { name?: string; color?: string; position?: number; isCollapsed?: boolean }
) {
  const { supabase } = await requireUserActor();
  return workspaceService.updateSwimlane(supabase, groupId, swimlaneId, patch);
}

export async function deleteSwimlaneAction(groupId: string, _boardId: string, swimlaneId: string) {
  const { supabase } = await requireUserActor();
  await workspaceService.deleteSwimlane(supabase, groupId, swimlaneId);
}

export async function createLabelAction(groupId: string, name: string, color: string) {
  const { supabase } = await requireUserActor();
  const label = await workspaceService.createLabel(supabase, groupId, name, color);
  revalidatePath("/", "layout");
  return label;
}

export async function deleteLabelAction(groupId: string, labelId: string) {
  const { supabase } = await requireUserActor();
  await workspaceService.deleteLabel(supabase, groupId, labelId);
  revalidatePath("/", "layout");
}

export async function createCategoryAction(groupId: string, name: string, color: string) {
  const { supabase } = await requireUserActor();
  const category = await workspaceService.createCategory(supabase, groupId, name, color);
  revalidatePath("/", "layout");
  return category;
}

export async function deleteCategoryAction(groupId: string, categoryId: string) {
  const { supabase } = await requireUserActor();
  await workspaceService.deleteCategory(supabase, groupId, categoryId);
  revalidatePath("/", "layout");
}

export async function createTemplateAction(
  groupId: string,
  input: {
    boardId: string;
    name: string;
    defaultDescription?: string;
    defaultLabelIds?: string[];
    defaultCategoryIds?: string[];
    defaultCopyFields?: Array<{
      field_key: string;
      label: string;
      field_type: CopyFieldType;
      char_limit: number | null;
      default_value?: string;
    }>;
    defaultChecklists?: Array<{ title: string; items: string[] }>;
  }
) {
  const { supabase } = await requireUserActor();
  const tpl = await workspaceService.createCardTemplate(supabase, groupId, input);
  revalidatePath("/settings");
  return tpl;
}

export async function updateTemplateAction(
  groupId: string,
  templateId: string,
  patch: {
    name?: string;
    defaultDescription?: string;
    defaultLabelIds?: string[];
    defaultCategoryIds?: string[];
    defaultCopyFields?: Array<{
      field_key: string;
      label: string;
      field_type: CopyFieldType;
      char_limit: number | null;
      default_value?: string;
    }>;
    defaultChecklists?: Array<{ title: string; items: string[] }>;
  }
) {
  const { supabase } = await requireUserActor();
  const tpl = await workspaceService.updateCardTemplate(supabase, groupId, templateId, patch);
  revalidatePath("/settings");
  return tpl;
}

export async function deleteTemplateAction(groupId: string, templateId: string) {
  const { supabase } = await requireUserActor();
  await workspaceService.deleteCardTemplate(supabase, groupId, templateId);
  revalidatePath("/settings");
}

export async function saveCardAsTemplateAction(
  groupId: string,
  cardId: string,
  templateName: string
) {
  const { supabase } = await requireUserActor();
  const tpl = await cardService.saveCardAsTemplate(supabase, groupId, cardId, templateName);
  revalidatePath("/settings");
  return tpl;
}

export async function createCardAction(
  groupId: string,
  input: cardService.CreateCardInput
) {
  const { supabase, actor } = await requireUserActor();
  return cardService.createCard(supabase, groupId, actor, input);
}

export async function updateCardAction(
  groupId: string,
  _boardId: string,
  cardId: string,
  patch: {
    title?: string;
    description?: string;
    priority?: CardPriority;
    columnId?: string;
    swimlaneId?: string | null;
    position?: number;
    scheduledAt?: string | null;
    hasSpecificTime?: boolean;
    coverAttachmentId?: string | null;
    coverImageUrl?: string | null;
    coverImageWidth?: number | null;
    coverImageHeight?: number | null;
    showCoverPreview?: boolean;
    isCompleted?: boolean;
    isArchived?: boolean;
    assigneeIds?: string[];
    assignedAgentId?: string | null;
    labelIds?: string[];
    categoryIds?: string[];
  },
  options?: { notify?: boolean }
) {
  const { supabase, actor } = await requireUserActor();
  return cardService.updateCard(supabase, groupId, actor, cardId, patch, options);
}

export async function archiveFinishedCardsAction(
  groupId: string,
  boardId: string,
  columnId?: string
) {
  const { supabase, actor } = await requireUserActor();
  const res = await cardService.archiveFinishedCards(supabase, groupId, actor, {
    boardId,
    columnId,
  });
  revalidatePath(`/boards/${boardId}`);
  revalidatePath("/archive");
  return res;
}

export async function restoreCardAction(
  groupId: string,
  cardId: string,
  target?: { boardId?: string; columnId?: string; swimlaneId?: string | null }
) {
  const { supabase, actor } = await requireUserActor();
  const card = await cardService.restoreCard(supabase, groupId, actor, cardId, target);
  revalidatePath(`/boards/${card.board_id}`);
  revalidatePath("/archive");
  return card;
}

export async function deleteCardPermanentlyAction(groupId: string, cardId: string) {
  const { supabase, actor } = await requireUserActor();
  await cardService.deleteCardPermanently(supabase, groupId, actor, cardId);
  revalidatePath("/archive");
}

export async function getCardDetailsAction(groupId: string, cardId: string) {
  const { supabase } = await requireUserActor();
  return cardService.getCardFull(supabase, groupId, cardId);
}

export async function getBoardMoveTargetsAction(groupId: string, boardId: string) {
  const { supabase } = await requireUserActor();
  const { data: board } = await supabase
    .from("boards")
    .select("id")
    .eq("id", boardId)
    .eq("group_id", groupId)
    .eq("is_archived", false)
    .maybeSingle();
  if (!board) throw new Error("Board not found in this group.");

  const [colsRes, lanesRes] = await Promise.all([
    supabase
      .from("columns")
      .select("*")
      .eq("board_id", boardId)
      .order("position", { ascending: true }),
    supabase
      .from("swimlanes")
      .select("*")
      .eq("board_id", boardId)
      .order("position", { ascending: true }),
  ]);
  if (colsRes.error) throw new Error(colsRes.error.message);
  if (lanesRes.error) throw new Error(lanesRes.error.message);
  return {
    columns: colsRes.data ?? [],
    swimlanes: lanesRes.data ?? [],
  };
}

export async function moveCardAction(
  groupId: string,
  _boardId: string,
  cardId: string,
  target: {
    boardId?: string;
    columnId?: string;
    swimlaneId?: string | null;
    position?: number | "top" | "bottom";
  },
  options?: { notify?: boolean }
) {
  const { supabase, actor } = await requireUserActor();
  return cardService.moveCard(supabase, groupId, actor, cardId, target, options);
}

export async function upsertCopyFieldsAction(
  groupId: string,
  _boardId: string,
  cardId: string,
  fields: Array<{
    field_key: string;
    label?: string;
    content: string;
    field_type?: CopyFieldType;
    char_limit?: number | null;
  }>
) {
  const { supabase, actor } = await requireUserActor();
  return cardService.upsertCopyFields(supabase, groupId, actor, cardId, fields);
}

export async function deleteCopyFieldAction(
  groupId: string,
  _boardId: string,
  cardId: string,
  fieldKey: string
) {
  const { supabase } = await requireUserActor();
  await cardService.deleteCopyField(supabase, groupId, cardId, fieldKey);
}

export async function addChecklistAction(
  groupId: string,
  _boardId: string,
  cardId: string,
  title: string
) {
  const { supabase } = await requireUserActor();
  return cardService.addChecklist(supabase, groupId, cardId, title);
}

export async function addChecklistItemAction(
  groupId: string,
  _boardId: string,
  checklistId: string,
  text: string
) {
  const { supabase } = await requireUserActor();
  return cardService.addChecklistItem(supabase, groupId, checklistId, text);
}

export async function toggleChecklistItemAction(
  groupId: string,
  _boardId: string,
  itemId: string,
  isCompleted: boolean
) {
  const { supabase, actor } = await requireUserActor();
  return cardService.toggleChecklistItem(
    supabase,
    groupId,
    actor,
    itemId,
    isCompleted
  );
}

export async function deleteChecklistAction(groupId: string, _boardId: string, checklistId: string) {
  const { supabase } = await requireUserActor();
  await cardService.deleteChecklist(supabase, groupId, checklistId);
}

export async function deleteChecklistItemAction(groupId: string, _boardId: string, itemId: string) {
  const { supabase } = await requireUserActor();
  await cardService.deleteChecklistItem(supabase, groupId, itemId);
}

export async function addCardLinkAction(
  groupId: string,
  _boardId: string,
  cardId: string,
  label: string,
  url: string
) {
  const { supabase } = await requireUserActor();
  return cardService.addCardLink(supabase, groupId, cardId, label, url);
}

export async function deleteCardLinkAction(groupId: string, _boardId: string, linkId: string) {
  const { supabase } = await requireUserActor();
  await cardService.deleteCardLink(supabase, groupId, linkId);
}

export async function registerAttachmentAction(
  groupId: string,
  _boardId: string,
  cardId: string,
  input: {
    storagePath: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    setAsCover?: boolean;
  }
) {
  const { supabase, user } = await requireUserActor();
  const { data, error } = await supabase
    .from("card_attachments")
    .insert({
      card_id: cardId,
      storage_path: input.storagePath,
      file_name: input.fileName,
      mime_type: input.mimeType,
      size_bytes: input.sizeBytes,
      uploaded_by: user.id,
    })
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to save attachment metadata");

  const { data: signed } = await supabase.storage
    .from("card-assets")
    .createSignedUrl(input.storagePath, 3600);

  let coverUrl: string | null = null;
  let coverAttachmentId: string | null = null;
  if (input.mimeType.startsWith("image/")) {
    const { data: cardRow } = await supabase
      .from("cards")
      .select("cover_attachment_id, cover_image_url, cover_url")
      .eq("id", cardId)
      .maybeSingle();

    const shouldPopulateCover =
      input.setAsCover ||
      (cardRow && !cardRow.cover_attachment_id && !cardRow.cover_image_url && !cardRow.cover_url);

    if (shouldPopulateCover) {
      const synced = await cardService.syncCoverFromAttachment(supabase, groupId, cardId, data.id);
      coverUrl = synced.coverUrl;
      coverAttachmentId = data.id;
    }
  }

  return {
    ...data,
    signed_url: signed?.signedUrl ?? null,
    auto_cover_url: coverUrl,
    auto_cover_attachment_id: coverAttachmentId,
  };
}

export async function deleteAttachmentAction(
  _groupId: string,
  _boardId: string,
  attachmentId: string,
  storagePath: string
) {
  const { supabase } = await requireUserActor();
  await supabase.storage.from("card-assets").remove([storagePath]);
  const { error } = await supabase.from("card_attachments").delete().eq("id", attachmentId);
  if (error) throw new Error(error.message);
}

export async function addCommentAction(
  groupId: string,
  _boardId: string,
  cardId: string,
  body: string,
  options?: { notify?: boolean }
) {
  const { supabase, actor } = await requireUserActor();
  const comment = await cardService.addCardComment(
    supabase,
    groupId,
    actor,
    cardId,
    body,
    options
  );
  return {
    ...comment,
    author_name: actor.displayName,
    is_agent: false,
  };
}

export async function flushCardBatchNotificationsAction(
  groupId: string,
  cardId: string,
  changes: CardSessionChanges
) {
  const { supabase, actor } = await requireUserActor();
  return cardService.dispatchCardBatchNotification(supabase, groupId, actor, cardId, changes);
}

export async function createAgentTokenAction(groupId: string, name: string, role: AgentRole) {
  const { supabase, user } = await requireUserActor();
  const { data: member } = await supabase
    .from("group_members")
    .select("role")
    .eq("group_id", groupId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!member || !["owner", "admin"].includes(member.role)) {
    throw new Error("Only group owners or admins can create AI agent tokens");
  }

  const { rawToken, prefix, hash } = generateAgentToken();
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("agent_tokens")
    .insert({
      group_id: groupId,
      name: name.trim(),
      token_prefix: prefix,
      token_hash: hash,
      role,
      created_by: user.id,
    })
    .select("id, group_id, name, token_prefix, role, last_used_at, revoked_at, created_by, created_at")
    .single();

  if (error || !data) throw new Error(error?.message ?? "Failed to create AI agent token");
  revalidatePath("/settings");
  return { agent: data, rawToken };
}

export async function revokeAgentTokenAction(groupId: string, agentId: string) {
  const { supabase, user } = await requireUserActor();
  const { data: member } = await supabase
    .from("group_members")
    .select("role")
    .eq("group_id", groupId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!member || !["owner", "admin"].includes(member.role)) {
    throw new Error("Only group owners or admins can revoke AI agent tokens");
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from("agent_tokens")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", agentId)
    .eq("group_id", groupId);

  if (error) throw new Error(error.message);
  revalidatePath("/settings");
}

export async function markNotificationReadAction(notificationId: string) {
  const { supabase, user } = await requireUserActor();
  await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("id", notificationId)
    .eq("user_id", user.id);
  revalidatePath("/", "layout");
}

export async function markAllNotificationsReadAction() {
  const { supabase, user } = await requireUserActor();
  await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("user_id", user.id)
    .eq("is_read", false);
  revalidatePath("/", "layout");
}
