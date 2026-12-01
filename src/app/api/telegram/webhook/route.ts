import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendTelegramTestMessage } from "@/lib/notifications/dispatch";

interface TelegramUpdate {
  message?: {
    chat?: { id: number | string; type?: string; title?: string };
    text?: string;
    from?: { first_name?: string; username?: string };
  };
}

export async function POST(request: NextRequest) {
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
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

  if (text.startsWith("/start ")) {
    const code = text.slice("/start ".length).trim();
    if (code) {
      const { data: profile } = await admin
        .from("profiles")
        .select("id, display_name")
        .eq("telegram_link_code", code)
        .maybeSingle();

      if (profile) {
        await admin
          .from("profiles")
          .update({ telegram_chat_id: chatId, telegram_link_code: null })
          .eq("id", profile.id);

        await sendTelegramTestMessage(
          chatId,
          `Linked! Hi <b>${profile.display_name}</b>, you will now receive ticket alerts here.`
        );
      } else {
        await sendTelegramTestMessage(
          chatId,
          "That link code expired or was not found. Generate a fresh code in Settings -> Notifications."
        );
      }
    }
  } else if (text === "/chatid") {
    await sendTelegramTestMessage(
      chatId,
      `Your Telegram Chat ID is:\n<code>${chatId}</code>\nPaste this in Settings -> Notifications or Group Telegram settings.`
    );
  }

  return NextResponse.json({ ok: true });
}
