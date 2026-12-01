import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

function formatIcsDate(iso: string, hasSpecificTime: boolean): string {
  const d = new Date(iso);
  if (!hasSpecificTime) {
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, "0");
    const day = String(d.getUTCDate()).padStart(2, "0");
    return `${y}${m}${day}`;
  }
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function escapeIcs(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const admin = createAdminClient();

  const { data: board } = await admin
    .from("boards")
    .select("id, name")
    .eq("calendar_ics_token", token)
    .maybeSingle();

  if (!board) {
    return new NextResponse("Calendar feed not found", { status: 404 });
  }

  const { data: cards } = await admin
    .from("cards")
    .select("id, title, description, scheduled_at, has_specific_time, updated_at")
    .eq("board_id", board.id)
    .eq("is_archived", false)
    .not("scheduled_at", "is", null);

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//SimpleKanban//CreatorSchedule//EN",
    `X-WR-CALNAME:${escapeIcs(board.name)}`,
  ];

  for (const card of cards ?? []) {
    if (!card.scheduled_at) continue;
    const dtStart = formatIcsDate(card.scheduled_at, Boolean(card.has_specific_time));
    const dtStamp = formatIcsDate(card.updated_at || card.scheduled_at, true);

    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${card.id}@simple-kanban`);
    lines.push(`DTSTAMP:${dtStamp}`);
    lines.push(
      card.has_specific_time ? `DTSTART:${dtStart}` : `DTSTART;VALUE=DATE:${dtStart}`
    );
    lines.push(`SUMMARY:${escapeIcs(card.title)}`);
    if (card.description) {
      lines.push(`DESCRIPTION:${escapeIcs(card.description.slice(0, 500))}`);
    }
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");

  return new NextResponse(lines.join("\r\n"), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `inline; filename="${board.id}.ics"`,
    },
  });
}
