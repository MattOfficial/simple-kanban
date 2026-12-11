import type React from "react";
import type { Profile } from "@/types/database";

export const USER_COLOR_PALETTE = [
  "#6366f1", // Indigo
  "#10b981", // Emerald
  "#f59e0b", // Amber
  "#ec4899", // Pink
  "#06b6d4", // Cyan
  "#8b5cf6", // Violet
  "#f97316", // Orange
  "#14b8a6", // Teal
  "#ef4444", // Rose
  "#0ea5e9", // Sky
] as const;

export function isValidHexColor(color?: string | null): color is string {
  return typeof color === "string" && /^#[0-9a-fA-F]{6}$/.test(color.trim());
}

/**
 * Picks crisp black or white foreground ink for any 6-digit hex color
 * using WCAG relative luminance so user-picked category/avatar colors stay readable.
 */
export function getContrastTextColor(hex: string): "#000000" | "#ffffff" {
  if (!isValidHexColor(hex)) return "#ffffff";
  const clean = hex.trim().slice(1);
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.34 ? "#000000" : "#ffffff";
}

/**
 * Resolves a member's configured card tint color or falls back to a stable,
 * deterministic palette color derived from their user ID.
 */
export function getUserCardColor(
  profile: Pick<Profile, "id" | "notification_prefs">
): string {
  const configured = profile.notification_prefs?.card_color;
  if (isValidHexColor(configured)) {
    return configured.trim();
  }

  let hash = 2166136261;
  for (let i = 0; i < profile.id.length; i++) {
    hash ^= profile.id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const index = (hash >>> 0) % USER_COLOR_PALETTE.length;
  return USER_COLOR_PALETTE[index];
}

export function getCardTintStyle(
  assignees: Array<Pick<Profile, "id" | "notification_prefs">>,
  strength: "card" | "compact" = "card"
): React.CSSProperties | undefined {
  if (assignees.length === 0) return undefined;
  const primaryColor = getUserCardColor(assignees[0]);
  const bgMix = strength === "compact" ? "16%" : "11%";

  return {
    backgroundColor: `color-mix(in srgb, ${primaryColor} ${bgMix}, var(--surface))`,
    borderLeftWidth: strength === "compact" ? "5px" : "6px",
    borderLeftColor: primaryColor,
  };
}
