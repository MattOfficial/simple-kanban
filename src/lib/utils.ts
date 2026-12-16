import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "group";
}

export function detectLinkProvider(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.includes("drive.google.com") || host.includes("docs.google.com")) return "gdrive";
    if (host.includes("youtube.com") || host.includes("youtu.be")) return "youtube";
    if (host.includes("instagram.com")) return "instagram";
    if (host.includes("frame.io")) return "frameio";
    if (host.includes("dropbox.com")) return "dropbox";
    if (host.includes("figma.com")) return "figma";
    if (host.includes("notion.so") || host.includes("notion.site")) return "notion";
    return "link";
  } catch {
    return "link";
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function getInitials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("") || "?";
}

export function toLocalDateKey(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function isValidTimeZone(timeZone?: string | null): timeZone is string {
  if (!timeZone || typeof timeZone !== "string") return false;
  const trimmed = timeZone.trim();
  if (!trimmed) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export function normalizeTimeZone(timeZone?: string | null): string | null {
  if (!timeZone || typeof timeZone !== "string") return null;
  const trimmed = timeZone.trim();
  return isValidTimeZone(trimmed) ? trimmed : null;
}

export function getBrowserTimeZone(): string | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return normalizeTimeZone(tz);
  } catch {
    return null;
  }
}

export function formatScheduledBadge(
  iso: string | null,
  hasSpecificTime: boolean,
  timeZone?: string | null
): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const validTz = normalizeTimeZone(timeZone);
  const datePart = d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(validTz ? { timeZone: validTz } : {}),
  });
  if (!hasSpecificTime) return datePart;
  const timePart = d
    .toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      ...(validTz ? { timeZone: validTz } : {}),
    })
    .replace(/[\u202f\u00a0]/g, " ");
  return `${datePart} · ${timePart}`;
}

export function formatDateTimeLabel(
  iso: string | null,
  timeZone?: string | null
): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const validTz = normalizeTimeZone(timeZone) ?? "UTC";
  return d
    .toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: validTz,
    })
    .replace(/[\u202f\u00a0]/g, " ");
}

export function normalizeTelegramUsername(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^@+/, "");
  if (!cleaned) return null;
  if (!/^[A-Za-z0-9_]{1,64}$/.test(cleaned)) return null;
  return cleaned;
}
