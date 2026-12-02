import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { NotificationItem, Profile } from "@/types/database";

export async function requireAuthenticatedContext(): Promise<{
  supabase: Awaited<ReturnType<typeof createClient>>;
  userId: string;
  profile: Profile;
  notifications: NotificationItem[];
}> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const [{ data: profile }, { data: notifications }] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", user.id).maybeSingle(),
    supabase
      .from("notifications")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(20),
  ]);

  const safeProfile: Profile = (profile as Profile | null) ?? {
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

  return {
    supabase,
    userId: user.id,
    profile: safeProfile,
    notifications: (notifications ?? []) as NotificationItem[],
  };
}
