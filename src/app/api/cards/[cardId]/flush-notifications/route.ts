import { NextResponse, type NextRequest } from "next/server";
import { getVerifiedAuthUser } from "@/lib/auth/fast-auth";
import { buildUserActor } from "@/lib/auth/session";
import { dispatchCardBatchNotification } from "@/lib/services/card-service";
import { createClient } from "@/lib/supabase/server";
import { cardSessionFlushSchema } from "@/lib/validation/schemas";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ cardId: string }> }
) {
  try {
    const { cardId } = await context.params;
    const supabase = await createClient();
    const user = await getVerifiedAuthUser(supabase);
    if (!user) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    const rawBody = await request.json().catch(() => null);
    const parsed = cardSessionFlushSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid notification payload" },
        { status: 400 }
      );
    }

    const actor = buildUserActor(user);
    const result = await dispatchCardBatchNotification(
      supabase,
      parsed.data.groupId,
      actor,
      cardId,
      parsed.data.changes
    );

    return NextResponse.json({ ok: true, sent: result.sent });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to send notifications" },
      { status: 400 }
    );
  }
}
