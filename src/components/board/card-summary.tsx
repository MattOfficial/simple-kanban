"use client";

import React, { useState } from "react";
import {
  Bot,
  Calendar,
  Check,
  CheckSquare,
  ChevronDown,
  Copy,
  Link2,
  Loader2,
  Paperclip,
} from "lucide-react";
import { useToast } from "@/components/ui/toast";
import { getCardTintStyle, getUserCardColor } from "@/lib/member-colors";
import { formatScheduledBadge, getInitials } from "@/lib/utils";
import type { CardFull, Column, Swimlane } from "@/types/database";

interface CardSummaryProps {
  card: CardFull;
  column?: Column;
  swimlane?: Swimlane | null;
  isMobile?: boolean;
  onOpenCard: (cardId: string) => void;
  onOpenMobileMove?: (card: CardFull) => void;
}

export function CardSummary({
  card,
  column,
  swimlane,
  isMobile = false,
  onOpenCard,
  onOpenMobileMove,
}: CardSummaryProps) {
  const { showToast } = useToast();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const totalChecklistItems = card.checklists.reduce((sum, cl) => sum + cl.items.length, 0);
  const doneChecklistItems = card.checklists.reduce(
    (sum, cl) => sum + cl.items.filter((i) => i.is_completed).length,
    0
  );

  async function handleQuickCopy(e: React.MouseEvent, label: string, fieldKey: string, text: string) {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(fieldKey);
      showToast(`Copied ${label}!`);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      showToast("Clipboard permission denied", "error");
    }
  }

  const isSaving = card.id.startsWith("temp-");
  const cardTintStyle = getCardTintStyle(card.assignees, "card");

  return (
    <div
      onClick={() => onOpenCard(card.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter") onOpenCard(card.id);
      }}
      style={cardTintStyle}
      className={`group cursor-pointer rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 space-y-2.5 hover:border-[var(--primary)] transition shadow-sm ${
        isSaving ? "opacity-80" : ""
      }`}
    >
      {/* Cover Image */}
      {card.cover_url && (
        <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface-2)] h-28">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={card.cover_url}
            alt={card.title}
            className="h-full w-full object-cover"
          />
        </div>
      )}

      {/* Top Categories, Labels + Mobile Quick Move */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          {card.categories.map((cat) => (
            <span
              key={cat.id}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold"
              style={{
                backgroundColor: `${cat.color}22`,
                color: cat.color,
                border: `1px solid ${cat.color}55`,
              }}
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: cat.color }}
              />
              {cat.name}
            </span>
          ))}
          {card.labels.map((lb) => (
            <span
              key={lb.id}
              className="px-2 py-0.5 rounded-md text-[11px] font-semibold"
              style={{
                backgroundColor: `${lb.color}22`,
                color: lb.color,
                border: `1px solid ${lb.color}55`,
              }}
            >
              {lb.name}
            </span>
          ))}
          {swimlane && (
            <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-[var(--surface-2)] border border-[var(--border)] text-[var(--muted)]">
              {swimlane.name}
            </span>
          )}
          {card.priority === "urgent" && (
            <span className="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-[var(--danger)]/15 text-[var(--danger)]">
              Urgent
            </span>
          )}
        </div>

        {isMobile && onOpenMobileMove && column && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenMobileMove(card);
            }}
            className="shrink-0 inline-flex items-center gap-1 rounded-full bg-[var(--primary)] text-[var(--primary-fg)] px-2.5 py-1 text-[11px] font-semibold"
          >
            <span className="max-w-[90px] truncate">{column.name}</span>
            <ChevronDown className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* Title */}
      <div className="text-sm font-semibold leading-snug text-[var(--fg)] group-hover:text-[var(--primary)] transition">
        {card.title}
      </div>

      {/* Quick-Copy Chips directly on Card */}
      {card.copy_fields.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {card.copy_fields.slice(0, 3).map((cf) => (
            <button
              key={cf.id}
              type="button"
              onClick={(e) => handleQuickCopy(e, cf.label, cf.field_key, cf.content)}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 text-[11px] font-medium hover:border-[var(--primary)] transition"
              title={`Copy ${cf.label}`}
            >
              {copiedKey === cf.field_key ? (
                <Check className="h-3 w-3 text-[var(--success)]" />
              ) : (
                <Copy className="h-3 w-3 text-[var(--muted)]" />
              )}
              <span className="truncate max-w-[95px]">{cf.label}</span>
            </button>
          ))}
        </div>
      )}

      {/* Footer Meta: Scheduled Date, Checklists, Links/Files, Assignees & AI */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[var(--border)]/70 text-[11px] text-[var(--muted)]">
        <div className="flex flex-wrap items-center gap-2">
          {isSaving && (
            <span className="inline-flex items-center gap-1 text-[var(--primary)] font-medium">
              <Loader2 className="h-3 w-3 animate-spin" />
              Saving...
            </span>
          )}
          {card.scheduled_at && (
            <span className="inline-flex items-center gap-1 text-[var(--fg)] font-medium">
              <Calendar className="h-3 w-3 text-[var(--primary)]" />
              {formatScheduledBadge(card.scheduled_at, card.has_specific_time)}
            </span>
          )}
          {totalChecklistItems > 0 && (
            <span
              className={`inline-flex items-center gap-1 ${
                doneChecklistItems === totalChecklistItems ? "text-[var(--success)] font-medium" : ""
              }`}
            >
              <CheckSquare className="h-3 w-3" />
              {doneChecklistItems}/{totalChecklistItems}
            </span>
          )}
          {card.links.length > 0 && (
            <span className="inline-flex items-center gap-0.5">
              <Link2 className="h-3 w-3" />
              {card.links.length}
            </span>
          )}
          {card.attachments.length > 0 && (
            <span className="inline-flex items-center gap-0.5">
              <Paperclip className="h-3 w-3" />
              {card.attachments.length}
            </span>
          )}
        </div>

        {/* Assignees + AI Agent Badge */}
        <div className="flex items-center gap-1">
          {(card.assigned_agent || card.created_by_agent) && (
            <span
              className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 text-[10px] font-medium"
              title={
                card.assigned_agent
                  ? `Assigned to AI: ${card.assigned_agent.name}`
                  : `Created by AI: ${card.created_by_agent?.name}`
              }
            >
              <Bot className="h-2.5 w-2.5 text-[var(--primary)]" />
              <span className="max-w-[70px] truncate">
                {card.assigned_agent?.name ?? card.created_by_agent?.name}
              </span>
            </span>
          )}

          {card.assignees.length > 0 ? (
            <div className="flex -space-x-1.5">
              {card.assignees.map((u) => (
                <span
                  key={u.id}
                  title={u.display_name}
                  style={{ backgroundColor: getUserCardColor(u) }}
                  className="h-5 w-5 rounded-full text-white text-[10px] font-semibold flex items-center justify-center ring-2 ring-[var(--surface)]"
                >
                  {getInitials(u.display_name)}
                </span>
              ))}
            </div>
          ) : (
            !card.assigned_agent && <span className="text-[10px] opacity-70">Unassigned</span>
          )}
        </div>
      </div>
    </div>
  );
}
