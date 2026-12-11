"use client";

import React, { useState } from "react";
import {
  ArrowRightLeft,
  Bot,
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Copy,
  Image as ImageIcon,
  Link2,
  Loader2,
  Paperclip,
} from "lucide-react";
import { useToast } from "@/components/ui/toast";
import { getAutoArchiveInfo } from "@/lib/finished-tickets";
import { detectImageOrientation } from "@/lib/hosted-image";
import { getCardTintStyle, getContrastTextColor, getUserCardColor } from "@/lib/member-colors";
import { formatScheduledBadge, getInitials } from "@/lib/utils";
import type { CardFull, Column, Swimlane } from "@/types/database";

interface CardSummaryProps {
  card: CardFull;
  column?: Column;
  swimlane?: Swimlane | null;
  isMobile?: boolean;
  isFinished?: boolean;
  showImagePreview?: boolean;
  onOpenCard: (cardId: string) => void;
  onOpenMobileMove?: (card: CardFull) => void;
  onToggleFinished?: (card: CardFull, nextFinished: boolean) => void;
}

export function CardSummary({
  card,
  column,
  swimlane,
  isMobile = false,
  isFinished = false,
  showImagePreview = true,
  onOpenCard,
  onOpenMobileMove,
  onToggleFinished,
}: CardSummaryProps) {
  const { showToast } = useToast();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [loadedImageDims, setLoadedImageDims] = useState<{
    src: string;
    width: number;
    height: number;
  } | null>(null);
  const [failedPreviewSrc, setFailedPreviewSrc] = useState<string | null>(null);

  const previewSrc =
    showImagePreview && card.show_cover_preview !== false ? card.cover_url ?? null : null;
  const activeDims =
    previewSrc && loadedImageDims?.src === previewSrc
      ? { width: loadedImageDims.width, height: loadedImageDims.height }
      : { width: card.cover_image_width ?? null, height: card.cover_image_height ?? null };
  const previewOrientation = detectImageOrientation(activeDims.width, activeDims.height);
  const previewFailed = Boolean(previewSrc && failedPreviewSrc === previewSrc);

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
  const autoArchive = isFinished ? getAutoArchiveInfo(card.completed_at) : null;

  // Collapsed compact strip for finished tickets so Done/Published and other columns stay short
  if (isFinished && !expanded) {
    const firstAssignee = card.assignees[0];
    return (
      <div
        onClick={() => onOpenCard(card.id)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter") onOpenCard(card.id);
        }}
        style={cardTintStyle}
        className={`nb-card-sm group cursor-pointer px-2.5 py-2 hover:-translate-x-[1px] hover:-translate-y-[1px] transition ${
          isSaving ? "opacity-60" : "opacity-90 hover:opacity-100"
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {onToggleFinished && !column?.is_done_column ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleFinished(card, false);
                }}
                title="Finished — click to reopen"
                aria-label="Reopen finished ticket"
                className="shrink-0 text-[var(--success)] hover:scale-110 transition-transform"
              >
                <CheckCircle2 className="h-4 w-4 stroke-[2.5]" />
              </button>
            ) : (
              <CheckCircle2 className="h-4 w-4 stroke-[2.5] text-[var(--success)] shrink-0" />
            )}

            <span className="text-xs font-bold text-[var(--fg)] truncate group-hover:underline">
              {card.title}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {firstAssignee && (() => {
              const bgHex = getUserCardColor(firstAssignee);
              return (
                <span
                  title={card.assignees.map((a) => a.display_name).join(", ")}
                  style={{ backgroundColor: bgHex, color: getContrastTextColor(bgHex) }}
                  className="h-5 w-5 rounded-[4px] border-2 border-[var(--border)] text-[9px] font-extrabold flex items-center justify-center"
                >
                  {getInitials(firstAssignee.display_name)}
                </span>
              );
            })()}

            {autoArchive && (
              <span
                title={autoArchive.fullLabel}
                className="rounded-[4px] bg-[var(--surface-2)] border border-[var(--border)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--muted)]"
              >
                {autoArchive.shortLabel}
              </span>
            )}

            {isMobile && onOpenMobileMove && column && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenMobileMove(card);
                }}
                title="Move ticket"
                aria-label="Move ticket"
                className="p-1 rounded-[4px] bg-[var(--surface-2)] border-2 border-[var(--border)] text-[var(--fg)]"
              >
                <ArrowRightLeft className="h-3 w-3" />
              </button>
            )}

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setExpanded(true);
              }}
              title="Expand ticket preview"
              aria-label="Expand ticket preview"
              className="p-1 rounded-[4px] border border-transparent hover:border-[var(--border)] text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-2)]"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      onClick={() => onOpenCard(card.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter") onOpenCard(card.id);
      }}
      style={cardTintStyle}
      className={`nb-card-interactive group cursor-pointer p-3 space-y-2.5 ${
        isSaving ? "opacity-80" : ""
      }`}
    >
      {/* Expanded Finished Header Strip */}
      {isFinished && (
        <div className="flex items-center justify-between gap-2 pb-1.5 border-b-2 border-[var(--border-subtle)]">
          <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-[var(--success)]">
            <CheckCircle2 className="h-3.5 w-3.5 stroke-[2.5]" />
            <span>FINISHED</span>
            {autoArchive && (
              <span
                className="font-mono text-[10px] font-bold text-[var(--muted)]"
                title={autoArchive.fullLabel}
              >
                · {autoArchive.shortLabel}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setExpanded(false);
            }}
            className="inline-flex items-center gap-0.5 rounded-[4px] border-2 border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--fg)]"
            title="Collapse finished ticket"
          >
            <ChevronUp className="h-3 w-3" /> Collapse
          </button>
        </div>
      )}

      {/* Cover Image Preview (Board only, adapts portrait vs landscape) */}
      {previewSrc && (
        previewFailed ? (
          <div className="flex items-center gap-1.5 rounded-[var(--radius-base)] border-2 border-dashed border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-2 text-[11px] font-bold text-[var(--muted)]">
            <ImageIcon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Image preview unavailable</span>
          </div>
        ) : previewOrientation === "portrait" ? (
          <div className="flex items-center justify-center overflow-hidden rounded-[var(--radius-base)] border-2 border-[var(--border)] bg-[var(--surface-2)] p-1.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewSrc}
              alt={card.title}
              loading="lazy"
              draggable={false}
              onLoad={(e) => {
                const { naturalWidth, naturalHeight } = e.currentTarget;
                if (naturalWidth > 0 && naturalHeight > 0) {
                  setLoadedImageDims({
                    src: previewSrc,
                    width: naturalWidth,
                    height: naturalHeight,
                  });
                }
              }}
              onError={() => setFailedPreviewSrc(previewSrc)}
              className="max-h-56 w-auto max-w-full rounded-[3px] border border-[var(--border)] object-contain shadow-[var(--shadow-sm)]"
            />
          </div>
        ) : previewOrientation === "landscape" ? (
          <div className="overflow-hidden rounded-[var(--radius-base)] border-2 border-[var(--border)] bg-[var(--surface-2)] aspect-video max-h-36">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewSrc}
              alt={card.title}
              loading="lazy"
              draggable={false}
              onLoad={(e) => {
                const { naturalWidth, naturalHeight } = e.currentTarget;
                if (naturalWidth > 0 && naturalHeight > 0) {
                  setLoadedImageDims({
                    src: previewSrc,
                    width: naturalWidth,
                    height: naturalHeight,
                  });
                }
              }}
              onError={() => setFailedPreviewSrc(previewSrc)}
              className="h-full w-full object-cover"
            />
          </div>
        ) : (
          <div className="flex items-center justify-center overflow-hidden rounded-[var(--radius-base)] border-2 border-[var(--border)] bg-[var(--surface-2)] max-h-44">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewSrc}
              alt={card.title}
              loading="lazy"
              draggable={false}
              onLoad={(e) => {
                const { naturalWidth, naturalHeight } = e.currentTarget;
                if (naturalWidth > 0 && naturalHeight > 0) {
                  setLoadedImageDims({
                    src: previewSrc,
                    width: naturalWidth,
                    height: naturalHeight,
                  });
                }
              }}
              onError={() => setFailedPreviewSrc(previewSrc)}
              className={
                previewOrientation === "square"
                  ? "max-h-44 w-auto object-contain"
                  : "max-h-44 w-auto max-w-full object-contain"
              }
            />
          </div>
        )
      )}

      {/* Top Categories, Labels + Mobile Quick Move / Quick Finish */}
      {(card.categories.length > 0 ||
        card.labels.length > 0 ||
        swimlane ||
        card.priority === "urgent" ||
        (!isFinished && onToggleFinished && !isMobile) ||
        (isMobile && onOpenMobileMove && column)) && (
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            {card.categories.map((cat) => (
              <span
                key={cat.id}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border-2 border-[var(--border)] text-[10px] font-extrabold text-[var(--fg)]"
                style={{
                  backgroundColor: `color-mix(in srgb, ${cat.color} 24%, var(--surface))`,
                }}
              >
                <span
                  className="h-2 w-2 rounded-[2px] border border-black shrink-0"
                  style={{ backgroundColor: cat.color }}
                />
                {cat.name}
              </span>
            ))}
            {card.labels.map((lb) => (
              <span
                key={lb.id}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border-2 border-[var(--border)] text-[10px] font-extrabold text-[var(--fg)]"
                style={{
                  backgroundColor: `color-mix(in srgb, ${lb.color} 24%, var(--surface))`,
                }}
              >
                <span
                  className="h-1.5 w-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: lb.color }}
                />
                {lb.name}
              </span>
            ))}
            {swimlane && (
              <span className="px-2 py-0.5 rounded-[4px] text-[10px] font-bold bg-[var(--surface-2)] border-2 border-[var(--border)] text-[var(--muted)]">
                {swimlane.name}
              </span>
            )}
            {card.priority === "urgent" && (
              <span className="px-1.5 py-0.5 rounded-[4px] border-2 border-[var(--border)] text-[10px] font-extrabold uppercase tracking-wider bg-[var(--danger)] text-black">
                Urgent
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {!isFinished && onToggleFinished && !isMobile && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleFinished(card, true);
                }}
                title="Mark ticket finished"
                aria-label="Mark ticket finished"
                className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded-[4px] border-2 border-[var(--border)] bg-[var(--surface-2)] text-[var(--fg)] hover:bg-[var(--success)] hover:text-black transition"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
              </button>
            )}

            {isMobile && onOpenMobileMove && column && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenMobileMove(card);
                }}
                className="nb-btn-sm shrink-0 inline-flex items-center gap-1 bg-[var(--primary)] text-[var(--primary-fg)] px-2.5 py-1 text-[11px]"
              >
                <span className="max-w-[90px] truncate">{column.name}</span>
                <ChevronDown className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Title */}
      <div className="font-display text-sm font-bold leading-snug text-[var(--fg)] group-hover:underline">
        {card.title}
      </div>

      {/* Quick-Copy Chips directly on Card */}
      {card.copy_fields.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {card.copy_fields.slice(0, 3).map((cf) => {
            const copied = copiedKey === cf.field_key;
            return (
              <button
                key={cf.id}
                type="button"
                onClick={(e) => handleQuickCopy(e, cf.label, cf.field_key, cf.content)}
                className={`nb-btn-sm inline-flex items-center gap-1 px-2 py-1 text-[11px] ${
                  copied
                    ? "bg-[var(--success)] text-black"
                    : "bg-[var(--surface-2)] text-[var(--fg)]"
                }`}
                title={`Copy ${cf.label}`}
              >
                {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                <span className="truncate max-w-[95px]">{cf.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Footer Meta: Scheduled Date, Checklists, Links/Files, Assignees & AI */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t-2 border-[var(--border-subtle)] text-[11px] text-[var(--muted)]">
        <div className="flex flex-wrap items-center gap-2 font-mono font-bold">
          {isSaving && (
            <span className="inline-flex items-center gap-1 text-[var(--primary)]">
              <Loader2 className="h-3 w-3 animate-spin" />
              Saving...
            </span>
          )}
          {card.scheduled_at && (
            <span className="inline-flex items-center gap-1 text-[var(--fg)]">
              <Calendar className="h-3 w-3 text-[var(--primary)]" />
              {formatScheduledBadge(card.scheduled_at, card.has_specific_time)}
            </span>
          )}
          {totalChecklistItems > 0 && (
            <span
              className={`inline-flex items-center gap-1 ${
                doneChecklistItems === totalChecklistItems ? "text-[var(--success)]" : ""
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
        <div className="flex items-center gap-1.5">
          {(card.assigned_agent || card.created_by_agent) && (
            <span
              className="inline-flex items-center gap-1 rounded-[4px] border-2 border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--fg)]"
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
            <div className="flex -space-x-1">
              {card.assignees.map((u) => {
                const bgHex = getUserCardColor(u);
                return (
                  <span
                    key={u.id}
                    title={u.display_name}
                    style={{ backgroundColor: bgHex, color: getContrastTextColor(bgHex) }}
                    className="h-5.5 w-5.5 rounded-[4px] border-2 border-[var(--border)] text-[10px] font-extrabold flex items-center justify-center"
                  >
                    {getInitials(u.display_name)}
                  </span>
                );
              })}
            </div>
          ) : (
            !card.assigned_agent && (
              <span className="text-[10px] font-bold uppercase tracking-wider opacity-70">
                Open
              </span>
            )
          )}
        </div>
      </div>
    </div>
  );
}
