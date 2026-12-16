import { z } from "zod";
import type {
  ArtifactMetadata,
  CaptionValidationResult,
  CardFull,
  CardWorkflowStatus,
  TemplateChecklistDef,
  TemplateCopyFieldDef,
} from "@/types/database";

export type ArtifactKind = "video" | "cover" | "transcript" | "source_youtube";

export const CARD_WORKFLOW_STATUSES: readonly CardWorkflowStatus[] = [
  "draft",
  "waiting_on_assets",
  "ready_for_music",
  "awaiting_approval",
  "approved",
  "scheduled",
  "published",
  "failed",
] as const;

export const ALLOWED_STATUS_TRANSITIONS: Record<CardWorkflowStatus, readonly CardWorkflowStatus[]> = {
  draft: ["draft", "waiting_on_assets", "ready_for_music", "failed"],
  waiting_on_assets: ["draft", "waiting_on_assets", "ready_for_music", "failed"],
  ready_for_music: ["draft", "waiting_on_assets", "ready_for_music", "awaiting_approval", "failed"],
  awaiting_approval: [
    "draft",
    "waiting_on_assets",
    "ready_for_music",
    "awaiting_approval",
    "approved",
    "failed",
  ],
  approved: ["ready_for_music", "awaiting_approval", "approved", "scheduled", "published", "failed"],
  scheduled: [
    "ready_for_music",
    "awaiting_approval",
    "approved",
    "scheduled",
    "published",
    "failed",
  ],
  published: ["published"],
  failed: [
    "draft",
    "waiting_on_assets",
    "ready_for_music",
    "awaiting_approval",
    "approved",
    "scheduled",
    "failed",
  ],
};

export function isValidStatusTransition(
  from: CardWorkflowStatus,
  to: CardWorkflowStatus
): boolean {
  return ALLOWED_STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}

export const INSTAGRAM_REEL_TEMPLATE_NAME = "Instagram Reel";

export const INSTAGRAM_REEL_TEMPLATE_PRESET: {
  name: string;
  default_description: string;
  default_copy_fields: TemplateCopyFieldDef[];
  default_checklists: TemplateChecklistDef[];
  default_fields: {
    status: CardWorkflowStatus;
    platform: string;
    platform_account: string;
    publish_at_is_hard_deadline: boolean;
  };
} = {
  name: INSTAGRAM_REEL_TEMPLATE_NAME,
  default_description:
    "Autonomous Instagram Reel publishing brief for @mattonfiction. Attach video_url, cover_url, source_youtube_url, transcript, and ig_caption before moving to ready_for_music.",
  default_copy_fields: [
    {
      field_key: "ig_caption",
      label: "Instagram Caption",
      field_type: "multiline",
      char_limit: 2200,
      default_value: "",
    },
    {
      field_key: "hashtags",
      label: "Hashtags",
      field_type: "hashtags",
      char_limit: null,
      default_value: "",
    },
    {
      field_key: "transcript",
      label: "Transcript",
      field_type: "multiline",
      char_limit: null,
      default_value: "",
    },
    {
      field_key: "music_mood",
      label: "Music Mood",
      field_type: "short_text",
      char_limit: 300,
      default_value: "",
    },
  ],
  default_checklists: [
    {
      title: "Instagram Reel Checklist",
      items: [
        "video uploaded",
        "cover uploaded",
        "caption written",
        "transcript added",
        "music added",
        "approved",
        "published",
      ],
    },
  ],
  default_fields: {
    status: "draft",
    platform: "instagram_reels",
    platform_account: "@mattonfiction",
    publish_at_is_hard_deadline: false,
  },
};

export function buildEmptyWorkflowCardFields() {
  return {
    status: "draft" as CardWorkflowStatus,
    video_url: null,
    video_metadata: null,
    cover_metadata: null,
    transcript_url: null,
    transcript_text: null,
    transcript_metadata: null,
    source_youtube_url: null,
    source_youtube_metadata: null,
    publish_at: null,
    publish_at_is_hard_deadline: false,
    is_overdue: false,
    approval_requested_at: null,
    approved_at: null,
    approved_by: null,
    approval_note: null,
    claimed_by_agent_id: null,
    claimed_at: null,
    claim_expires_at: null,
    claimed_by_agent: null,
    published_url: null,
    published_at: null,
    platform: null,
    platform_account: null,
    excerpt_slug: null,
    music_title: null,
    music_artist: null,
    music_source_url: null,
    music_licence: null,
    music_checked_at: null,
    music_mood: null,
    music_avoid: null,
    final_caption: null,
    hashtags: [] as string[],
    mentions: [] as string[],
    sibling_cards: [],
  };
}

const rfc3339WithTzSchema = z.string().datetime({ offset: true });

export function normalizeRfc3339WithTimezone(raw: string, fieldName = "publish_at"): string {
  const trimmed = raw.trim();
  const parsed = rfc3339WithTzSchema.safeParse(trimmed);
  if (!parsed.success) {
    throw new Error(
      `${fieldName} must be an RFC 3339 timestamp with an explicit timezone offset (e.g. 2026-12-18T18:00:00+05:30 or 2026-12-18T12:30:00Z).`
    );
  }
  return trimmed;
}

export function normalizeExcerptSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
  if (!cleaned) {
    throw new Error("excerpt_slug must contain at least one alphanumeric character.");
  }
  return cleaned;
}

export function normalizePublishedUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("published_url must be a valid http(s) URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("published_url must use http or https.");
  }
  parsed.hostname = parsed.hostname.toLowerCase();
  if (parsed.pathname.length > 1) {
    parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/";
  }
  return parsed.toString();
}

export function normalizeHashtags(input: string[] | string): string[] {
  const rawList = Array.isArray(input)
    ? input
    : input
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean);

  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of rawList) {
    const cleaned = item.trim().replace(/^#+/, "");
    if (!cleaned) continue;
    if (!/^[A-Za-z0-9_]+$/.test(cleaned)) {
      throw new Error(`Invalid hashtag "${item}". Use letters, numbers, and underscores only.`);
    }
    const normalized = `#${cleaned}`;
    const key = normalized.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(normalized);
    }
  }
  return result;
}

export function normalizeMentions(input: string[] | string): string[] {
  const rawList = Array.isArray(input)
    ? input
    : input
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean);

  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of rawList) {
    const username = item.trim().replace(/^@+/, "");
    if (!username) continue;
    if (!/^[A-Za-z0-9._]{1,30}$/.test(username)) {
      throw new Error(
        `Invalid mention username "${item}". Instagram usernames must be 1-30 characters (letters, numbers, periods, underscores).`
      );
    }
    const key = username.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(username);
    }
  }
  return result;
}

export function validateInstagramCaption(params: {
  caption: string;
  hashtags?: string[];
  mentions?: string[];
}): CaptionValidationResult {
  const caption = params.caption ?? "";
  const length = caption.length;
  const warningThreshold = 2000;
  const maxLength = 2200;
  const warnings: string[] = [];
  const errors: string[] = [];

  if (length > maxLength) {
    errors.push(
      `ig_caption is ${length} characters, exceeding Instagram's ${maxLength}-character limit.`
    );
  } else if (length > warningThreshold) {
    warnings.push(
      `ig_caption is ${length} characters (over ${warningThreshold}); only ${maxLength - length} characters remain for music attribution within Instagram's ${maxLength}-character limit.`
    );
  }

  if (/#[A-Za-z0-9_]+/.test(caption)) {
    warnings.push(
      "Inline #hashtags detected inside ig_caption body; store hashtags separately in the hashtags field."
    );
  }

  return {
    valid: errors.length === 0,
    length,
    warning_threshold: warningThreshold,
    max_length: maxLength,
    remaining_for_attribution: Math.max(0, maxLength - length),
    warnings,
    errors,
    hashtags_count: params.hashtags?.length ?? 0,
    mentions_count: params.mentions?.length ?? 0,
  };
}

function isDisallowedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "::"
  ) {
    return true;
  }

  // IPv6 private / link-local ranges
  if (host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")) {
    return true;
  }

  // IPv4 private, loopback, or link-local ranges
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }

  return false;
}

export function validatePublicHttpUrl(
  rawUrl: string
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: "URL is empty" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Invalid URL format (local file paths and relative paths are not reachable)" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: `Unsupported protocol "${parsed.protocol}" (must be http or https)` };
  }
  if (!parsed.hostname || isDisallowedHostname(parsed.hostname)) {
    return {
      ok: false,
      error: `Host "${parsed.hostname || "(missing)"}" is local/private and not externally reachable`,
    };
  }
  return { ok: true, url: parsed.toString() };
}

function isLikelyLoginRedirect(finalUrl: string): boolean {
  try {
    const parsed = new URL(finalUrl);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    if (
      host === "accounts.google.com" ||
      host === "login.microsoftonline.com" ||
      host === "login.live.com" ||
      host.startsWith("auth.") ||
      host.startsWith("login.")
    ) {
      return true;
    }
    return /^\/(login|signin|sign-in|auth\/|oauth|sso\/)/i.test(path);
  } catch {
    return false;
  }
}

function parseContentDispositionFilename(header: string | null): string | null {
  if (!header) return null;
  const utf8Match = header.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim().replace(/^"|"$/g, ""));
    } catch {
      return utf8Match[1].trim();
    }
  }
  const plainMatch = header.match(/filename\s*=\s*"?([^";]+)"?/i);
  return plainMatch?.[1]?.trim() || null;
}

function inferFilenameFromUrl(urlStr: string): string | null {
  try {
    const parsed = new URL(urlStr);
    const seg = parsed.pathname.split("/").filter(Boolean).pop();
    return seg ? decodeURIComponent(seg) : null;
  } catch {
    return null;
  }
}

function parseResponseSizeBytes(res: Response): number | null {
  const contentRange = res.headers.get("content-range");
  if (res.status === 206 && contentRange) {
    const totalMatch = contentRange.match(/\/\s*(\d+)\s*$/);
    if (totalMatch?.[1]) {
      const total = Number.parseInt(totalMatch[1], 10);
      if (Number.isFinite(total) && total >= 0) return total;
    }
  }
  const lenHeader = res.headers.get("content-length");
  if (lenHeader) {
    const len = Number.parseInt(lenHeader, 10);
    if (Number.isFinite(len) && len >= 0) return len;
  }
  return null;
}

export interface ArtifactReachabilityResult {
  kind: ArtifactKind;
  url: string;
  reachable: boolean;
  status_code: number | null;
  mime_type: string | null;
  size_bytes: number | null;
  file_name: string | null;
  checked_at: string;
  error: string | null;
}

export async function checkArtifactUrlReachability(
  kind: ArtifactKind,
  rawUrl: string,
  options?: { fetchImpl?: typeof fetch; timeoutMs?: number }
): Promise<ArtifactReachabilityResult> {
  const checkedAt = new Date().toISOString();
  const validated = validatePublicHttpUrl(rawUrl);
  if (!validated.ok) {
    return {
      kind,
      url: rawUrl,
      reachable: false,
      status_code: null,
      mime_type: null,
      size_bytes: null,
      file_name: null,
      checked_at: checkedAt,
      error: validated.error,
    };
  }

  const targetUrl = validated.url;
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options?.timeoutMs ?? 10_000;

  async function doProbe(method: "HEAD" | "GET"): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(targetUrl, {
        method,
        redirect: "follow",
        credentials: "omit",
        headers: method === "GET" ? { Range: "bytes=0-0" } : undefined,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  let res: Response | null = null;
  try {
    res = await doProbe("HEAD");
    const headMime = res.headers.get("content-type");
    const headLen = res.headers.get("content-length");
    if (
      res.status === 405 ||
      res.status === 501 ||
      res.status === 403 ||
      (res.ok && (!headMime || !headLen))
    ) {
      await res.body?.cancel?.().catch(() => {});
      const getRes = await doProbe("GET");
      // Prefer GET response if HEAD was rejected or GET returned headers
      if (getRes.ok || !res.ok) {
        res = getRes;
      } else {
        await getRes.body?.cancel?.().catch(() => {});
      }
    }
  } catch (err) {
    if (res) {
      await res.body?.cancel?.().catch(() => {});
    }
    try {
      res = await doProbe("GET");
    } catch (getErr) {
      const msg =
        getErr instanceof Error
          ? getErr.message
          : err instanceof Error
          ? err.message
          : "Network error";
      return {
        kind,
        url: validated.url,
        reachable: false,
        status_code: null,
        mime_type: null,
        size_bytes: null,
        file_name: null,
        checked_at: checkedAt,
        error: `Fetch failed: ${msg}`,
      };
    }
  }

  const statusCode = res.status;
  const finalUrl = res.url || validated.url;
  const rawMime = res.headers.get("content-type");
  const mimeType = rawMime ? rawMime.split(";")[0].trim().toLowerCase() : null;
  const sizeBytes = parseResponseSizeBytes(res);
  const fileName =
    parseContentDispositionFilename(res.headers.get("content-disposition")) ??
    inferFilenameFromUrl(finalUrl);

  await res.body?.cancel?.().catch(() => {});

  if (statusCode === 401 || statusCode === 403) {
    return {
      kind,
      url: validated.url,
      reachable: false,
      status_code: statusCode,
      mime_type: mimeType,
      size_bytes: sizeBytes,
      file_name: fileName,
      checked_at: checkedAt,
      error: `HTTP ${statusCode}: unauthenticated access rejected (login-walled or expired link)`,
    };
  }

  if (statusCode >= 400 || statusCode < 200) {
    return {
      kind,
      url: validated.url,
      reachable: false,
      status_code: statusCode,
      mime_type: mimeType,
      size_bytes: sizeBytes,
      file_name: fileName,
      checked_at: checkedAt,
      error: `HTTP ${statusCode}${res.statusText ? ` ${res.statusText}` : ""}`,
    };
  }

  if (isLikelyLoginRedirect(finalUrl)) {
    return {
      kind,
      url: validated.url,
      reachable: false,
      status_code: statusCode,
      mime_type: mimeType,
      size_bytes: sizeBytes,
      file_name: fileName,
      checked_at: checkedAt,
      error: `Redirected to login/authentication URL (${finalUrl})`,
    };
  }

  if (
    (kind === "video" || kind === "cover" || kind === "transcript") &&
    mimeType &&
    (mimeType === "text/html" || mimeType === "application/xhtml+xml")
  ) {
    return {
      kind,
      url: validated.url,
      reachable: false,
      status_code: statusCode,
      mime_type: mimeType,
      size_bytes: sizeBytes,
      file_name: fileName,
      checked_at: checkedAt,
      error: `Returned ${mimeType} instead of a direct ${kind} file (likely a share/login webpage)`,
    };
  }

  if (kind === "cover" && mimeType && !mimeType.startsWith("image/") && mimeType !== "application/octet-stream") {
    return {
      kind,
      url: validated.url,
      reachable: false,
      status_code: statusCode,
      mime_type: mimeType,
      size_bytes: sizeBytes,
      file_name: fileName,
      checked_at: checkedAt,
      error: `Unexpected cover content-type "${mimeType}" (expected image/*)`,
    };
  }

  if (
    kind === "video" &&
    mimeType &&
    !mimeType.startsWith("video/") &&
    mimeType !== "application/octet-stream"
  ) {
    return {
      kind,
      url: validated.url,
      reachable: false,
      status_code: statusCode,
      mime_type: mimeType,
      size_bytes: sizeBytes,
      file_name: fileName,
      checked_at: checkedAt,
      error: `Unexpected video content-type "${mimeType}" (expected video/*)`,
    };
  }

  return {
    kind,
    url: validated.url,
    reachable: true,
    status_code: statusCode,
    mime_type: mimeType,
    size_bytes: sizeBytes,
    file_name: fileName,
    checked_at: checkedAt,
    error: null,
  };
}

export function mergeArtifactMetadata(
  existing: ArtifactMetadata | null | undefined,
  report: ArtifactReachabilityResult
): ArtifactMetadata {
  return {
    ...(existing ?? {}),
    file_name: existing?.file_name || report.file_name || null,
    size_bytes: report.size_bytes ?? existing?.size_bytes ?? null,
    mime_type: report.mime_type ?? existing?.mime_type ?? null,
    reachable: report.reachable,
    status_code: report.status_code,
    checked_at: report.checked_at,
    error: report.error,
  };
}

export function clearReachabilityOnMetadata(
  existing: ArtifactMetadata | null | undefined
): ArtifactMetadata | null {
  if (!existing) return null;
  return {
    ...existing,
    reachable: null,
    status_code: null,
    checked_at: null,
    error: null,
  };
}

export function computeIsCardOverdue(
  card: {
    publish_at?: string | null;
    status?: string | null;
    is_archived?: boolean | null;
    completed_at?: string | null;
  },
  nowMs = Date.now()
): boolean {
  if (!card.publish_at || card.is_archived || card.status === "published" || card.completed_at) {
    return false;
  }
  const publishMs = Date.parse(card.publish_at);
  return Number.isFinite(publishMs) && publishMs < nowMs;
}

export function getEffectiveCoverUrl(card: Pick<CardFull, "cover_url" | "cover_image_url">): string | null {
  return card.cover_url || card.cover_image_url || null;
}

const SECRET_FIELD_NAMES = new Set([
  "calendar_ics_token",
  "token_hash",
  "telegram_link_code",
  "raw_token",
  "rawToken",
  "access_token",
  "refresh_token",
  "api_key",
  "apiKey",
  "secret",
  "password",
]);

function isSecretFieldName(key: string): boolean {
  if (key === "token_prefix" || key === "idempotency_key") return false;
  if (SECRET_FIELD_NAMES.has(key)) return true;
  return /(?:_secret|_password|_token)$/i.test(key);
}

/**
 * Recursively strips secret fields (such as board `calendar_ics_token` or `token_hash`)
 * from objects returned by MCP tools.
 */
export function redactSecretsForMcp<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => redactSecretsForMcp(item)) as unknown as T;
  }
  if (value && typeof value === "object") {
    if (value instanceof Date) return value;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (isSecretFieldName(k)) continue;
      out[k] = redactSecretsForMcp(v);
    }
    return out as T;
  }
  return value;
}
