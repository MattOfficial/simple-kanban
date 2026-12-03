import { cache } from "react";
import { redirect } from "next/navigation";
import { getVerifiedAuthUser, type VerifiedAuthUser } from "@/lib/auth/fast-auth";
import { createClient } from "@/lib/supabase/server";
import type { NotificationItem, Profile } from "@/types/database";

export function buildFallbackProfile(user: Pick<VerifiedAuthUser, "id" | "email">): Profile {
  return {
    id: user.id,
    email: user.email ?? "",
    display_name: user.email?.split("@")[0] ?? "User",
    avatar_url: null,
    telegram_chat_id: null,
    telegram_username: null,
    telegram_link_code: null,
    notification_prefs: {
      in_app: true,
      telegram: true,
      email_on_assign: true,
      email_on_mention: true,
      daily_digest: false,
    },
    created_at: new Date().toISOString(),
  };
}

/**
 * Verifies the user session using cached JWKS without querying profile/notifications yet,
 * so pages can start all data queries concurrently in a single parallel batch.
 */
export const requireFastAuth = cache(async () => {
  const supabase = await createClient();
  const user = await getVerifiedAuthUser(supabase);
  if (!user) {
    redirect("/login");
  }
  return { supabase, userId: user.id, authUser: user };
});

export async function requireAuthenticatedContext(): Promise<{
  supabase: Awaited<ReturnType<typeof createClient>>;
  userId: string;
  profile: Profile;
  notifications: NotificationItem[];
}> {
  const { supabase, userId, authUser } = await requireFastAuth();

  const [{ data: profile }, { data: notifications }] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", userId).maybeSingle(),
    supabase
      .from("notifications")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(20),
  ]);

  return {
    supabase,
    userId,
    profile: (profile as Profile | null) ?? buildFallbackProfile(authUser),
    notifications: (notifications ?? []) as NotificationItem[],
  };
}
