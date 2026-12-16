"use server";

import crypto from "crypto";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getVerifiedAuthUser } from "@/lib/auth/fast-auth";
import { getNormalizedBotUsername } from "@/lib/notifications/dispatch";
import { createClient } from "@/lib/supabase/server";
import { normalizeTelegramUsername, normalizeTimeZone } from "@/lib/utils";
import type { NotificationPrefs } from "@/types/database";

export async function loginWithEmail(formData: FormData): Promise<{ error?: string }> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const nextPath = String(formData.get("next") ?? "/");

  if (!email || !password) {
    return { error: "Please enter both email and password." };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    return { error: "Invalid email or password." };
  }

  const safeNext = nextPath.startsWith("/") && !nextPath.startsWith("//") ? nextPath : "/";
  redirect(safeNext);
}

export async function signOutAction() {
  const supabase = await createClient();
  try {
    await supabase.auth.signOut({ scope: "local" });
  } finally {
    const cookieStore = await cookies();
    for (const cookie of cookieStore.getAll()) {
      if (cookie.name.startsWith("sb-") && cookie.name.includes("auth-token")) {
        cookieStore.delete(cookie.name);
      }
    }
  }
  redirect("/login");
}

export async function updateProfileAction(input: {
  displayName?: string;
  telegramChatId?: string | null;
  telegramUsername?: string | null;
  notificationPrefs?: NotificationPrefs;
}) {
  const supabase = await createClient();
  const user = await getVerifiedAuthUser(supabase);
  if (!user) throw new Error("Not authenticated");

  const payload: Record<string, unknown> = {};
  if (input.displayName !== undefined) payload.display_name = input.displayName.trim();
  if (input.telegramChatId !== undefined) payload.telegram_chat_id = input.telegramChatId || null;
  if (input.telegramUsername !== undefined) {
    payload.telegram_username = normalizeTelegramUsername(input.telegramUsername);
  }
  if (input.notificationPrefs !== undefined) {
    payload.notification_prefs = {
      ...input.notificationPrefs,
      timezone: normalizeTimeZone(input.notificationPrefs.timezone),
    };
  }

  const { error } = await supabase.from("profiles").update(payload).eq("id", user.id);
  if (error) throw new Error(error.message);

  if (input.displayName !== undefined || input.telegramUsername !== undefined) {
    const metadata: Record<string, unknown> = {};
    if (input.displayName !== undefined) metadata.display_name = input.displayName.trim();
    if (input.telegramUsername !== undefined) {
      metadata.telegram_username = normalizeTelegramUsername(input.telegramUsername);
    }
    await supabase.auth.updateUser({ data: metadata });
  }

  revalidatePath("/", "layout");
  return { ok: true };
}

export async function createTelegramLinkCodeAction(): Promise<{ code: string; botUsername: string | null }> {
  const supabase = await createClient();
  const user = await getVerifiedAuthUser(supabase);
  if (!user) throw new Error("Not authenticated");

  const code = crypto.randomBytes(6).toString("hex");
  const { error } = await supabase
    .from("profiles")
    .update({ telegram_link_code: code })
    .eq("id", user.id);
  if (error) throw new Error(error.message);

  return {
    code,
    botUsername: getNormalizedBotUsername(),
  };
}
