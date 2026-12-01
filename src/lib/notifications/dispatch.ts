import nodemailer from "nodemailer";
import { createAdminClient } from "@/lib/supabase/admin";
import type { NotificationPrefs } from "@/types/database";

export interface NotifyPayload {
  groupId: string;
  cardId?: string | null;
  recipientUserIds: string[];
  type: "assigned" | "mentioned" | "moved" | "agent_update" | "scheduled";
  title: string;
  body: string;
  actionPath?: string;
}

function getAppBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "");
}

async function sendTelegramMessage(chatId: string, text: string, buttonUrl?: string) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !chatId) return false;

  try {
    const payload: Record<string, unknown> = {
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    };

    if (buttonUrl) {
      payload.reply_markup = {
        inline_keyboard: [[{ text: "Open Ticket", url: buttonUrl }]],
      };
    }

    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    return res.ok;
  } catch {
    return false;
  }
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

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Dispatches in-app notifications (always on) plus optional Telegram & Gmail SMTP alerts
 * based on each recipient's notification preferences and configured env credentials.
 */
export async function dispatchNotifications(payload: NotifyPayload): Promise<void> {
  const uniqueUsers = [...new Set(payload.recipientUserIds.filter(Boolean))];
  if (uniqueUsers.length === 0) return;

  const admin = createAdminClient();
  const actionUrl = payload.actionPath ? `${getAppBaseUrl()}${payload.actionPath}` : getAppBaseUrl();

  const [{ data: profiles }, { data: group }] = await Promise.all([
    admin
      .from("profiles")
      .select("id, email, display_name, telegram_chat_id, notification_prefs")
      .in("id", uniqueUsers),
    admin
      .from("groups")
      .select("id, name, telegram_group_chat_id")
      .eq("id", payload.groupId)
      .maybeSingle(),
  ]);

  if (!profiles || profiles.length === 0) return;

  for (const profile of profiles) {
    const prefs = (profile.notification_prefs || {}) as Partial<NotificationPrefs>;
    const inAppEnabled = prefs.in_app !== false;
    const telegramEnabled = prefs.telegram !== false;
    const emailWanted =
      (payload.type === "assigned" && prefs.email_on_assign !== false) ||
      (payload.type === "mentioned" && prefs.email_on_mention !== false);

    let emailedAt: string | null = null;
    let telegramSentAt: string | null = null;

    if (telegramEnabled && profile.telegram_chat_id) {
      const msg = `<b>${escapeHtml(payload.title)}</b>\n${escapeHtml(payload.body)}${group ? `\n<i>${escapeHtml(group.name)}</i>` : ""}`;
      const ok = await sendTelegramMessage(profile.telegram_chat_id, msg, actionUrl);
      if (ok) telegramSentAt = new Date().toISOString();
    }

    if (emailWanted && profile.email) {
      const html = `
        <div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:16px">
          <h2 style="margin:0 0 8px 0">${escapeHtml(payload.title)}</h2>
          <p style="color:#444;margin:0 0 16px 0">${escapeHtml(payload.body)}</p>
          <a href="${actionUrl}" style="display:inline-block;padding:10px 16px;background:#4f46e5;color:#fff;text-decoration:none;border-radius:8px">Open in Kanban</a>
        </div>
      `;
      const ok = await sendGmailEmail(profile.email, payload.title, html);
      if (ok) emailedAt = new Date().toISOString();
    }

    if (inAppEnabled) {
      await admin.from("notifications").insert({
        user_id: profile.id,
        group_id: payload.groupId,
        card_id: payload.cardId ?? null,
        type: payload.type,
        title: payload.title,
        body: payload.body,
        emailed_at: emailedAt,
        telegram_sent_at: telegramSentAt,
      });
    }
  }

  // Optional shared group Telegram notification when configured
  if (group?.telegram_group_chat_id) {
    const msg = `<b>${escapeHtml(payload.title)}</b>\n${escapeHtml(payload.body)}`;
    await sendTelegramMessage(group.telegram_group_chat_id, msg, actionUrl);
  }
}

export async function sendTelegramTestMessage(chatId: string, text: string): Promise<boolean> {
  return sendTelegramMessage(chatId, text);
}
