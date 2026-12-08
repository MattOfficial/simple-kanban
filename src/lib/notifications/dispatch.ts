import type { SupabaseClient } from "@supabase/supabase-js";
import nodemailer from "nodemailer";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizeTelegramUsername } from "@/lib/utils";
import type { NotificationPrefs } from "@/types/database";

export interface NotifyPayload {
  groupId: string;
  cardId?: string | null;
  recipientUserIds: string[];
  type: "assigned" | "moved" | "mentioned" | "agent_update" | "scheduled";
  title: string;
  body: string;
  perRecipient?: Record<
    string,
    {
      type?: "assigned" | "moved" | "mentioned" | "agent_update" | "scheduled";
      title?: string;
      body: string;
    }
  >;
  emailTriggers?: {
    assignedUserIds?: string[];
    mentionedUserIds?: string[];
  };
  groupTitle?: string;
  /** Optional text template containing {{mentions}} for shared group Telegram alerts */
  groupBodyTemplate?: string;
  /** User IDs to render as clickable Telegram @mentions in place of {{mentions}} */
  mentionUserIds?: string[];
  actionPath?: string;
  db?: SupabaseClient;
}

function getAppBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "");
}

export function getNormalizedBotUsername(): string | null {
  const raw = process.env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@+/, "");
  return raw || null;
}

export function isValidTelegramButtonUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host !== "localhost" && host !== "127.0.0.1" && !host.endsWith(".local");
  } catch {
    return false;
  }
}

export interface TelegramSendResult {
  ok: boolean;
  error?: string;
}

interface TelegramApiResponse<T> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
}

async function callTelegramApi<T>(
  method: string,
  body?: Record<string, unknown>
): Promise<{ ok: boolean; result?: T; error?: string; errorCode?: number }> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) {
    return { ok: false, error: "TELEGRAM_BOT_TOKEN is not configured in environment variables." };
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: body ? "POST" : "GET",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });

    const data = (await res.json().catch(() => null)) as TelegramApiResponse<T> | null;
    if (!res.ok || !data?.ok) {
      const desc = data?.description || `Telegram API HTTP ${res.status}`;
      console.error(`[telegram] ${method} failed:`, desc);
      return { ok: false, error: desc, errorCode: data?.error_code ?? res.status };
    }

    return { ok: true, result: data.result };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Network error reaching Telegram API";
    console.error(`[telegram] ${method} error:`, msg);
    return { ok: false, error: msg };
  }
}

export async function sendTelegramDetailed(
  chatId: string,
  text: string,
  buttonUrl?: string,
  fallbackText?: string
): Promise<TelegramSendResult> {
  if (!chatId.trim()) {
    return { ok: false, error: "Telegram chat ID is empty." };
  }

  const basePayload: Record<string, unknown> = {
    chat_id: chatId.trim(),
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  };

  if (buttonUrl && isValidTelegramButtonUrl(buttonUrl)) {
    basePayload.reply_markup = {
      inline_keyboard: [[{ text: "Open Ticket", url: buttonUrl }]],
    };
  }

  const res = await callTelegramApi("sendMessage", basePayload);
  if (
    !res.ok &&
    fallbackText &&
    fallbackText !== text &&
    res.errorCode === 400 &&
    !(res.error ?? "").toLowerCase().includes("chat not found")
  ) {
    const retryRes = await callTelegramApi("sendMessage", {
      ...basePayload,
      text: fallbackText,
    });
    return { ok: retryRes.ok, error: retryRes.error };
  }
  return { ok: res.ok, error: res.error };
}

async function sendTelegramMessage(
  chatId: string,
  text: string,
  buttonUrl?: string,
  fallbackText?: string
) {
  const res = await sendTelegramDetailed(chatId, text, buttonUrl, fallbackText);
  return res.ok;
}

async function sendGmailEmail(to: string, subject: string, html: string) {
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!user || !pass || !to) return false;

  try {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || "smtp.gmail.com",
      port: Number(process.env.SMTP_PORT || 465),
      secure: Number(process.env.SMTP_PORT || 465) === 465,
      auth: { user, pass },
    });

    await transporter.sendMail({
      from: process.env.SMTP_FROM || `"Simple Kanban" <${user}>`,
      to,
      subject,
      html,
    });
    return true;
  } catch {
    return false;
  }
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function formatTelegramUserMention(
  profile: {
    display_name: string;
    telegram_chat_id?: string | null;
    telegram_username?: string | null;
  },
  useNativeLink = true
): string {
  const tgUsername = normalizeTelegramUsername(profile.telegram_username);
  if (tgUsername) {
    return `@${escapeHtml(tgUsername)}`;
  }
  const safeName = escapeHtml(profile.display_name || "Teammate");
  const chatId = profile.telegram_chat_id?.trim() ?? "";
  if (useNativeLink && /^\d+$/.test(chatId)) {
    return `<a href="tg://user?id=${chatId}">@${safeName}</a>`;
  }
  return `<b>@${safeName}</b>`;
}

export function buildGroupTelegramMessages(params: {
  title: string;
  body: string;
  groupTitle?: string;
  groupBodyTemplate?: string;
  mentionProfiles?: Array<{
    display_name: string;
    telegram_chat_id?: string | null;
    telegram_username?: string | null;
  }>;
}): { html: string; fallbackHtml: string } {
  const titleHtml = `<b>${escapeHtml(params.groupTitle || params.title)}</b>`;
  if (!params.groupBodyTemplate || !params.groupBodyTemplate.includes("{{mentions}}")) {
    const plain = `${titleHtml}\n${escapeHtml(params.body)}`;
    return { html: plain, fallbackHtml: plain };
  }

  const profiles = params.mentionProfiles ?? [];
  const parts = params.groupBodyTemplate.split("{{mentions}}").map(escapeHtml);
  const nativeMentions =
    profiles.length > 0
      ? profiles.map((p) => formatTelegramUserMention(p, true)).join(", ")
      : "teammates";
  const plainMentions =
    profiles.length > 0
      ? profiles.map((p) => formatTelegramUserMention(p, false)).join(", ")
      : "teammates";

  return {
    html: `${titleHtml}\n${parts.join(nativeMentions)}`,
    fallbackHtml: `${titleHtml}\n${parts.join(plainMentions)}`,
  };
}

/**
 * Dispatches in-app notifications (always on) plus optional Telegram & Gmail SMTP alerts
 * based on each recipient's notification preferences and configured env credentials.
 */
export async function dispatchNotifications(payload: NotifyPayload): Promise<void> {
  const uniqueUsers = [...new Set(payload.recipientUserIds.filter(Boolean))];
  const uniqueUserSet = new Set(uniqueUsers);
  const mentionUserIds = [...new Set((payload.mentionUserIds ?? []).filter(Boolean))];
  const allUserIds = [...new Set([...uniqueUsers, ...mentionUserIds])];

  const admin =
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
      ? createAdminClient()
      : payload.db;
  if (!admin) return;
  const actionUrl = payload.actionPath ? `${getAppBaseUrl()}${payload.actionPath}` : getAppBaseUrl();

  const [profilesRes, groupRes] = await Promise.all([
    allUserIds.length > 0
      ? admin
          .from("profiles")
          .select("id, email, display_name, telegram_chat_id, telegram_username, notification_prefs")
          .in("id", allUserIds)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
    admin
      .from("groups")
      .select("id, name, telegram_group_chat_id")
      .eq("id", payload.groupId)
      .maybeSingle(),
  ]);

  const allProfiles = (profilesRes.data ?? []) as Array<{
    id: string;
    email: string;
    display_name: string;
    telegram_chat_id: string | null;
    telegram_username: string | null;
    notification_prefs: Partial<NotificationPrefs> | null;
  }>;
  const profileById = new Map(allProfiles.map((p) => [p.id, p]));
  const profiles = allProfiles.filter((p) => uniqueUserSet.has(p.id));
  const group = groupRes.data;

  for (const profile of profiles) {
    const prefs = (profile.notification_prefs || {}) as Partial<NotificationPrefs>;
    const custom = payload.perRecipient?.[profile.id];
    const effectiveType = custom?.type ?? payload.type;
    const effectiveTitle = custom?.title ?? payload.title;
    const effectiveBody = custom?.body ?? payload.body;

    const inAppEnabled = prefs.in_app !== false;
    const telegramEnabled = prefs.telegram !== false;
    const wasAssigned = payload.emailTriggers
      ? payload.emailTriggers.assignedUserIds?.includes(profile.id) ?? false
      : effectiveType === "assigned";
    const wasMentioned = payload.emailTriggers
      ? payload.emailTriggers.mentionedUserIds?.includes(profile.id) ?? false
      : effectiveType === "mentioned";
    const emailWanted =
      (wasAssigned && prefs.email_on_assign !== false) ||
      (wasMentioned && prefs.email_on_mention !== false);

    let emailedAt: string | null = null;
    let telegramSentAt: string | null = null;

    if (telegramEnabled && profile.telegram_chat_id) {
      const msg = `<b>${escapeHtml(effectiveTitle)}</b>\n${escapeHtml(effectiveBody)}${group ? `\n<i>${escapeHtml(group.name)}</i>` : ""}`;
      const ok = await sendTelegramMessage(profile.telegram_chat_id, msg, actionUrl);
      if (ok) telegramSentAt = new Date().toISOString();
    }

    if (emailWanted && profile.email) {
      const html = `
        <div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:16px">
          <h2 style="margin:0 0 8px 0">${escapeHtml(effectiveTitle)}</h2>
          <p style="color:#444;margin:0 0 16px 0">${escapeHtml(effectiveBody).replace(/\n/g, "<br/>")}</p>
          <a href="${actionUrl}" style="display:inline-block;padding:10px 16px;background:#4f46e5;color:#fff;text-decoration:none;border-radius:8px">Open in Kanban</a>
        </div>
      `;
      const ok = await sendGmailEmail(profile.email, effectiveTitle, html);
      if (ok) emailedAt = new Date().toISOString();
    }

    if (inAppEnabled) {
      await admin.from("notifications").insert({
        user_id: profile.id,
        group_id: payload.groupId,
        card_id: payload.cardId ?? null,
        type: effectiveType,
        title: effectiveTitle,
        body: effectiveBody,
        emailed_at: emailedAt,
        telegram_sent_at: telegramSentAt,
      });
    }
  }

  // Optional shared group Telegram notification when configured
  if (group?.telegram_group_chat_id) {
    const mentionProfiles = mentionUserIds
      .map((uid) => profileById.get(uid))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));

    const { html, fallbackHtml } = buildGroupTelegramMessages({
      title: payload.title,
      body: payload.body,
      groupTitle: payload.groupTitle,
      groupBodyTemplate: payload.groupBodyTemplate,
      mentionProfiles,
    });
    await sendTelegramMessage(group.telegram_group_chat_id, html, actionUrl, fallbackHtml);
  }
}

export async function sendTelegramTestMessage(chatId: string, text: string): Promise<boolean> {
  return sendTelegramMessage(chatId, text);
}

export interface TelegramDiagnostics {
  tokenConfigured: boolean;
  webhookSecretConfigured: boolean;
  envBotUsername: string | null;
  appUrl: string;
  isPublicHttpsUrl: boolean;
  botInfo: { id: number; username: string; first_name: string } | null;
  botError: string | null;
  webhookUrl: string | null;
  webhookPendingCount: number;
  webhookLastError: string | null;
}

export async function getTelegramBotDiagnostics(): Promise<TelegramDiagnostics> {
  const tokenConfigured = Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim());
  const webhookSecretConfigured = Boolean(process.env.TELEGRAM_WEBHOOK_SECRET?.trim());
  const envBotUsername = getNormalizedBotUsername();
  const appUrl = getAppBaseUrl();
  const isPublicHttpsUrl = isValidTelegramButtonUrl(appUrl);

  if (!tokenConfigured) {
    return {
      tokenConfigured: false,
      webhookSecretConfigured,
      envBotUsername,
      appUrl,
      isPublicHttpsUrl,
      botInfo: null,
      botError: "TELEGRAM_BOT_TOKEN is not set in environment variables.",
      webhookUrl: null,
      webhookPendingCount: 0,
      webhookLastError: null,
    };
  }

  const [meRes, whRes] = await Promise.all([
    callTelegramApi<{ id: number; username: string; first_name: string }>("getMe"),
    callTelegramApi<{
      url?: string;
      pending_update_count?: number;
      last_error_message?: string;
    }>("getWebhookInfo"),
  ]);

  return {
    tokenConfigured: true,
    webhookSecretConfigured,
    envBotUsername,
    appUrl,
    isPublicHttpsUrl,
    botInfo: meRes.ok ? (meRes.result ?? null) : null,
    botError: meRes.ok ? null : (meRes.error ?? "Failed to verify bot token"),
    webhookUrl: whRes.ok ? whRes.result?.url || null : null,
    webhookPendingCount: whRes.ok ? whRes.result?.pending_update_count ?? 0 : 0,
    webhookLastError: whRes.ok ? whRes.result?.last_error_message || null : whRes.error ?? null,
  };
}

export interface DetectedTelegramChat {
  chatId: string;
  chatType: string;
  title: string;
  username: string | null;
  text: string;
  date: number;
}

interface TelegramGetUpdateItem {
  update_id: number;
  message?: {
    chat?: { id: number | string; type?: string; title?: string; first_name?: string; username?: string };
    text?: string;
    date?: number;
    from?: { first_name?: string; username?: string };
  };
  my_chat_member?: {
    chat?: { id: number | string; type?: string; title?: string; first_name?: string; username?: string };
    date?: number;
  };
}

export async function fetchTelegramRecentChats(): Promise<{
  ok: boolean;
  webhookActive: boolean;
  chats: DetectedTelegramChat[];
  error?: string;
}> {
  const res = await callTelegramApi<TelegramGetUpdateItem[]>("getUpdates", {
    limit: 30,
    timeout: 0,
    allowed_updates: ["message", "my_chat_member"],
  });

  if (!res.ok) {
    const isWebhookConflict =
      res.errorCode === 409 || (res.error ?? "").toLowerCase().includes("webhook");
    return {
      ok: false,
      webhookActive: isWebhookConflict,
      chats: [],
      error: res.error,
    };
  }

  const items = res.result ?? [];
  const chats: DetectedTelegramChat[] = [];
  for (const item of items) {
    const msg = item.message;
    const memberChat = item.my_chat_member?.chat;
    const chat = msg?.chat ?? memberChat;
    if (!chat?.id) continue;

    const chatId = String(chat.id);
    const label =
      chat.title ||
      [chat.first_name, msg?.from?.first_name].find(Boolean) ||
      (chat.username ? `@${chat.username}` : `Chat ${chatId}`);

    chats.push({
      chatId,
      chatType: chat.type ?? "private",
      title: label,
      username: chat.username ?? msg?.from?.username ?? null,
      text: (msg?.text ?? "").trim(),
      date: msg?.date ?? item.my_chat_member?.date ?? 0,
    });
  }

  return { ok: true, webhookActive: false, chats: chats.reverse() };
}

export async function registerTelegramWebhook(
  baseUrl?: string
): Promise<{ ok: boolean; webhookUrl?: string; error?: string }> {
  const targetBase = (baseUrl || getAppBaseUrl()).trim().replace(/\/+$/, "");
  if (!isValidTelegramButtonUrl(targetBase)) {
    return {
      ok: false,
      error:
        "Telegram webhooks require a public HTTPS URL (not localhost). Deploy to Vercel first, or test locally using the 'Verify / Sync from Bot' button.",
    };
  }

  const webhookUrl = `${targetBase}/api/telegram/webhook`;
  const payload: Record<string, unknown> = {
    url: webhookUrl,
    allowed_updates: ["message", "my_chat_member"],
  };

  const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (secret) {
    payload.secret_token = secret;
  }

  const res = await callTelegramApi("setWebhook", payload);
  return res.ok ? { ok: true, webhookUrl } : { ok: false, error: res.error };
}
