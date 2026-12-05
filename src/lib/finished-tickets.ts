import type { CardFull, Column } from "@/types/database";

export const AUTO_ARCHIVE_DAYS = 7;
export const AUTO_ARCHIVE_MS = AUTO_ARCHIVE_DAYS * 24 * 60 * 60 * 1000;

export interface AutoArchiveInfo {
  isExpired: boolean;
  msRemaining: number;
  daysRemaining: number;
  shortLabel: string;
  fullLabel: string;
}

export function isCardFinished(
  card: Pick<CardFull, "completed_at">,
  column?: Pick<Column, "is_done_column"> | null
): boolean {
  return Boolean(card.completed_at || column?.is_done_column);
}

export function getAutoArchiveCutoffIso(now: Date = new Date()): string {
  return new Date(now.getTime() - AUTO_ARCHIVE_MS).toISOString();
}

export function getAutoArchiveInfo(
  completedAt: string | null | undefined,
  now: Date = new Date()
): AutoArchiveInfo | null {
  if (!completedAt) return null;
  const completedMs = new Date(completedAt).getTime();
  if (Number.isNaN(completedMs)) return null;

  const deadlineMs = completedMs + AUTO_ARCHIVE_MS;
  const msRemaining = deadlineMs - now.getTime();
  if (msRemaining <= 0) {
    return {
      isExpired: true,
      msRemaining: 0,
      daysRemaining: 0,
      shortLabel: "Archiving",
      fullLabel: "Eligible for auto-archive now",
    };
  }

  const hoursRemaining = Math.max(1, Math.ceil(msRemaining / (60 * 60 * 1000)));
  const daysRemaining = Math.max(1, Math.ceil(msRemaining / (24 * 60 * 60 * 1000)));

  if (msRemaining < 24 * 60 * 60 * 1000) {
    return {
      isExpired: false,
      msRemaining,
      daysRemaining: 1,
      shortLabel: `${hoursRemaining}h left`,
      fullLabel: `Auto-archives in ${hoursRemaining} hour${hoursRemaining === 1 ? "" : "s"}`,
    };
  }

  return {
    isExpired: false,
    msRemaining,
    daysRemaining,
    shortLabel: `${daysRemaining}d left`,
    fullLabel: `Auto-archives in ${daysRemaining} day${daysRemaining === 1 ? "" : "s"}`,
  };
}

export function isCardDueForAutoArchive(
  card: { is_archived?: boolean | null; completed_at?: string | null },
  now: Date = new Date()
): boolean {
  if (card.is_archived) return false;
  if (!card.completed_at) return false;
  return getAutoArchiveInfo(card.completed_at, now)?.isExpired === true;
}
