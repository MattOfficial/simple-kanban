import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { autoArchiveExpiredCardsGlobal } from "@/lib/services/archive-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    let autoArchivedCount = 0;
    if (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
      const admin = createAdminClient();
      const { error } = await admin.from("groups").select("id").limit(1);
      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
      }
      autoArchivedCount = await autoArchiveExpiredCardsGlobal(admin);
    }
    return NextResponse.json({
      ok: true,
      autoArchivedCount,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Health check error" },
      { status: 500 }
    );
  }
}
