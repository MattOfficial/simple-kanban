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
  const bgMix = strength === "compact" ? "14%" : "9%";
  const borderMix = strength === "compact" ? "40%" : "34%";

  return {
    backgroundColor: `color-mix(in srgb, ${primaryColor} ${bgMix}, var(--surface))`,
    borderColor: `color-mix(in srgb, ${primaryColor} ${borderMix}, var(--border))`,
    borderLeftWidth: "3px",
    borderLeftColor: primaryColor,
  };
}
