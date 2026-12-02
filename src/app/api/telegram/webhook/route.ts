import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { escapeHtml, sendTelegramTestMessage } from "@/lib/notifications/dispatch";
import { normalizeTelegramUsername } from "@/lib/utils";

interface TelegramUpdate {
  message?: {
    chat?: { id: number | string; type?: string; title?: string };
    text?: string;
    from?: { first_name?: string; username?: string };
  };
}

export async function POST(request: NextRequest) {
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (expectedSecret) {
    const provided = request.headers.get("x-telegram-bot-api-secret-token");
    if (provided !== expectedSecret) {
      return NextResponse.json({ ok: false }, { status: 401 });
    }
  }

  let update: TelegramUpdate;
  try {
    update = (await request.json()) as TelegramUpdate;
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  const chatId = update.message?.chat?.id ? String(update.message.chat.id) : null;
  const text = (update.message?.text ?? "").trim();
  if (!chatId || !text) {
    return NextResponse.json({ ok: true });
  }

  const admin = createAdminClient();
  const cmd = text.split(/\s+/)[0]?.toLowerCase() ?? "";

  if (text.startsWith("/start ")) {
    const code = text.slice("/start ".length).trim();
    if (code) {
      const { data: profile } = await admin
        .from("profiles")
        .select("id, display_name")
        .eq("telegram_link_code", code)
        .maybeSingle();

      if (profile) {
        const tgUsername = normalizeTelegramUsername(update.message?.from?.username);
        const updatePayload: Record<string, unknown> = {
          telegram_chat_id: chatId,
          telegram_link_code: null,
        };
        if (tgUsername) updatePayload.telegram_username = tgUsername;

        await admin
          .from("profiles")
          .update(updatePayload)
          .eq("id", profile.id);

        await sendTelegramTestMessage(
          chatId,
          `Linked! Hi <b>${escapeHtml(profile.display_name || "there")}</b>, you will now receive ticket alerts here.`
        );
      } else {
        await sendTelegramTestMessage(
          chatId,
          `That link code expired or was not found.\n\nYour Telegram Chat ID is <code>${escapeHtml(chatId)}</code> — generate a fresh Link Code or paste this ID in Settings -> Notifications.`
        );
      }
    }
  } else if (cmd === "/start" || cmd.startsWith("/start@")) {
    await sendTelegramTestMessage(
      chatId,
      `Welcome! Your Telegram Chat ID is:\n<code>${escapeHtml(chatId)}</code>\nPaste this in Settings -> Notifications (or generate a Link Code in Settings and send <code>/start CODE</code>).`
    );
  } else if (cmd === "/chatid" || cmd.startsWith("/chatid@")) {
    await sendTelegramTestMessage(
      chatId,
      `Your Telegram Chat ID is:\n<code>${escapeHtml(chatId)}</code>\nPaste this in Settings -> Notifications or Group Telegram settings.`
    );
  }

  return NextResponse.json({ ok: true });
}
