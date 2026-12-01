import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { upsertCopyFields } from "@/lib/services/card-service";
import { requireAgentApiAuth } from "../../../_auth";
import type { CopyFieldType } from "@/types/database";

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ cardId: string }> }
) {
  const gate = await requireAgentApiAuth(request, "write");
  if (!gate.ok) return gate.response;

  try {
    const { cardId } = await context.params;
    const body = (await request.json()) as {
      fields: Array<{
        field_key: string;
        label?: string;
        content: string;
        field_type?: CopyFieldType;
        char_limit?: number | null;
      }>;
    };
    const db = createAdminClient();
    const fields = await upsertCopyFields(
      db,
      gate.auth.groupId,
      gate.actor,
      cardId,
      body.fields || []
    );
    return NextResponse.json({ fields });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update copy fields" },
      { status: 400 }
    );
  }
}
