import type { CardAttachment } from "@/types/database";

export type ImageOrientation = "portrait" | "landscape" | "square" | null;

export interface ParsedHostedImageInput {
  url: string;
  label: string | null;
  width: number | null;
  height: number | null;
  orientation: ImageOrientation;
}

export interface ResolvedCardCover {
  url: string | null;
  source: "attachment" | "hosted" | null;
  width: number | null;
  height: number | null;
  orientation: ImageOrientation;
}

const MAX_HOSTED_IMAGE_URL_LENGTH = 2048;

/**
 * Determine portrait, landscape, or square orientation from pixel dimensions.
 */
export function detectImageOrientation(
  width?: number | null,
  height?: number | null
): ImageOrientation {
  if (
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }

  if (height > width) return "portrait";
  if (width > height) return "landscape";
  return "square";
}

/**
 * Validate and normalize an external HTTP/HTTPS image URL.
 */
export function normalizeHostedImageUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim().replace(/^<(.+)>$/, "$1").trim();
  if (!trimmed || trimmed.length > MAX_HOSTED_IMAGE_URL_LENGTH) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (!parsed.hostname) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function parsePositiveDimension(raw: string): number | null {
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value <= 0 || value > 100_000) {
    return null;
  }
  return value;
}

function extractDimensionsFromLabel(label: string): {
  width: number | null;
  height: number | null;
} {
  // Prefer parenthesized dimensions like "(230×337)" or "(1920x1080)".
  const parenMatch = label.match(/\((\d{1,5})\s*[×xX*]\s*(\d{1,5})\)/);
  const fallbackMatch = parenMatch ?? label.match(/\b(\d{2,5})\s*[×xX*]\s*(\d{2,5})\b/);

  if (!fallbackMatch) {
    return { width: null, height: null };
  }

  const width = parsePositiveDimension(fallbackMatch[1]);
  const height = parsePositiveDimension(fallbackMatch[2]);
  if (!width || !height) {
    return { width: null, height: null };
  }

  return { width, height };
}

function extractMarkdownTargetUrl(rawTarget: string): string | null {
  const trimmed = rawTarget.trim();
  if (!trimmed) return null;

  const angleMatch = trimmed.match(/^<([^>\s]+)>(?:\s+["'][^"']*["'])?$/);
  if (angleMatch) {
    return normalizeHostedImageUrl(angleMatch[1]);
  }

  const bareMatch = trimmed.match(/^(\S+?)(?:\s+["'][^"']*["'])?$/);
  if (bareMatch) {
    return normalizeHostedImageUrl(bareMatch[1]);
  }

  return null;
}

/**
 * Parse a user-pasted image URL, Markdown link (`[label (W×H)](url)`),
 * or Markdown image (`![alt](url)`) into a normalized URL and optional metadata.
 */
export function parseHostedImageInput(raw: string): ParsedHostedImageInput | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const markdownMatch = trimmed.match(/^!?\[([^\]]*)\]\((.+)\)$/);
  if (markdownMatch) {
    const labelText = markdownMatch[1].trim();
    const url = extractMarkdownTargetUrl(markdownMatch[2]);
    if (!url) return null;

    const dims = labelText
      ? extractDimensionsFromLabel(labelText)
      : { width: null, height: null };

    return {
      url,
      label: labelText || null,
      width: dims.width,
      height: dims.height,
      orientation: detectImageOrientation(dims.width, dims.height),
    };
  }

  // Also allow "https://... (230×337)" or bare "https://..."
  const urlWithDims = trimmed.match(/^(<[^>]+>|\S+)\s+\((\d{1,5})\s*[×xX*]\s*(\d{1,5})\)$/);
  if (urlWithDims) {
    const url = normalizeHostedImageUrl(urlWithDims[1]);
    if (!url) return null;
    const width = parsePositiveDimension(urlWithDims[2]);
    const height = parsePositiveDimension(urlWithDims[3]);
    return {
      url,
      label: null,
      width,
      height,
      orientation: detectImageOrientation(width, height),
    };
  }

  const directUrl = normalizeHostedImageUrl(trimmed);
  if (!directUrl) return null;

  return {
    url: directUrl,
    label: null,
    width: null,
    height: null,
    orientation: null,
  };
}

/**
 * Resolve the card's effective cover image and dimensions across attachments and hosted URLs.
 * Priority: explicit cover attachment -> hosted cover_image_url -> first image attachment.
 */
export function resolveCardCover(params: {
  attachments: CardAttachment[];
  coverAttachmentId: string | null;
  coverImageUrl: string | null | undefined;
  coverUrl?: string | null;
  coverImageWidth?: number | null;
  coverImageHeight?: number | null;
}): ResolvedCardCover {
  const normalizedHostedUrl = params.coverImageUrl
    ? normalizeHostedImageUrl(params.coverImageUrl)
    : null;
  const normalizedStoredCoverUrl = params.coverUrl
    ? normalizeHostedImageUrl(params.coverUrl)
    : null;

  if (params.coverAttachmentId) {
    const explicit = params.attachments.find((a) => a.id === params.coverAttachmentId);
    if (explicit?.signed_url) {
      return {
        url: explicit.signed_url,
        source: "attachment",
        width: null,
        height: null,
        orientation: null,
      };
    }
  }

  const effectiveHostedUrl = normalizedHostedUrl ?? normalizedStoredCoverUrl;
  if (effectiveHostedUrl) {
    const width = params.coverImageWidth ?? null;
    const height = params.coverImageHeight ?? null;
    return {
      url: effectiveHostedUrl,
      source: "hosted",
      width,
      height,
      orientation: detectImageOrientation(width, height),
    };
  }

  const fallbackImg = params.attachments.find((a) => a.mime_type.startsWith("image/"));
  if (fallbackImg?.signed_url) {
    return {
      url: fallbackImg.signed_url,
      source: "attachment",
      width: null,
      height: null,
      orientation: null,
    };
  }

  return {
    url: null,
    source: null,
    width: null,
    height: null,
    orientation: null,
  };
}
