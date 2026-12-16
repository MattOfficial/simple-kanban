import { z } from "zod";

export const createColumnSchema = z.object({
  boardId: z.string().uuid(),
  name: z.string().trim().min(1).max(80),
  color: z.string().trim().min(1).max(32).default("slate"),
  wipLimit: z.number().int().positive().nullable().optional(),
  isDoneColumn: z.boolean().optional().default(false),
  position: z.number().optional(),
});

export const updateColumnSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  color: z.string().trim().min(1).max(32).optional(),
  wipLimit: z.number().int().positive().nullable().optional(),
  isDoneColumn: z.boolean().optional(),
  position: z.number().optional(),
});

export const createSwimlaneSchema = z.object({
  boardId: z.string().uuid(),
  name: z.string().trim().min(1).max(80),
  color: z.string().trim().min(1).max(32).default("indigo"),
  position: z.number().optional(),
});

export const updateSwimlaneSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  color: z.string().trim().min(1).max(32).optional(),
  position: z.number().optional(),
  isCollapsed: z.boolean().optional(),
});

export const copyFieldInputSchema = z.object({
  field_key: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[a-z0-9_]+$/i, "Use letters, numbers, or underscores"),
  label: z.string().trim().min(1).max(80),
  content: z.string().max(25000).default(""),
  field_type: z
    .enum(["short_text", "multiline", "hashtags", "tags_csv"])
    .default("multiline"),
  char_limit: z.number().int().positive().nullable().optional(),
});

export const workflowStatusSchema = z.enum([
  "draft",
  "waiting_on_assets",
  "ready_for_music",
  "awaiting_approval",
  "approved",
  "scheduled",
  "published",
  "failed",
]);

export const artifactMetadataSchema = z.object({
  file_name: z.string().trim().max(300).nullable().optional(),
  size_bytes: z.number().int().nonnegative().nullable().optional(),
  duration_seconds: z.number().nonnegative().nullable().optional(),
  width: z.number().int().positive().max(100000).nullable().optional(),
  height: z.number().int().positive().max(100000).nullable().optional(),
  mime_type: z.string().trim().max(200).nullable().optional(),
  sha256: z
    .string()
    .trim()
    .regex(/^[0-9a-f]{64}$/i, "sha256 must be a 64-char hex digest")
    .nullable()
    .optional(),
  reachable: z.boolean().nullable().optional(),
  status_code: z.number().int().nullable().optional(),
  checked_at: z.string().datetime({ offset: true }).nullable().optional(),
  error: z.string().max(1000).nullable().optional(),
});

export const createCardSchema = z.object({
  boardId: z.string().uuid(),
  columnId: z.string().uuid(),
  swimlaneId: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(25000).optional().default(""),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional().default("medium"),
  status: workflowStatusSchema.optional(),
  scheduledAt: z.string().datetime({ offset: true }).nullable().optional(),
  hasSpecificTime: z.boolean().optional().default(false),
  publishAt: z.string().datetime({ offset: true }).nullable().optional(),
  publishAtIsHardDeadline: z.boolean().optional(),
  assigneeIds: z.array(z.string().uuid()).optional().default([]),
  assignedAgentId: z.string().uuid().nullable().optional(),
  labelIds: z.array(z.string().uuid()).optional().default([]),
  categoryIds: z.array(z.string().uuid()).optional().default([]),
  templateId: z.string().uuid().nullable().optional(),
  isCompleted: z.boolean().optional(),
  coverImageUrl: z.string().trim().max(2500).nullable().optional(),
  coverImageWidth: z.number().int().positive().max(100000).nullable().optional(),
  coverImageHeight: z.number().int().positive().max(100000).nullable().optional(),
  showCoverPreview: z.boolean().optional(),
  videoUrl: z.string().trim().max(2500).nullable().optional(),
  videoMetadata: artifactMetadataSchema.nullable().optional(),
  coverUrl: z.string().trim().max(2500).nullable().optional(),
  coverMetadata: artifactMetadataSchema.nullable().optional(),
  transcriptUrl: z.string().trim().max(2500).nullable().optional(),
  transcriptText: z.string().max(100000).nullable().optional(),
  transcriptMetadata: artifactMetadataSchema.nullable().optional(),
  sourceYoutubeUrl: z.string().trim().max(2500).nullable().optional(),
  sourceYoutubeMetadata: artifactMetadataSchema.nullable().optional(),
  excerptSlug: z.string().trim().max(120).nullable().optional(),
  platform: z.string().trim().max(60).nullable().optional(),
  platformAccount: z.string().trim().max(100).nullable().optional(),
  musicMood: z.string().trim().max(500).nullable().optional(),
  musicAvoid: z.string().trim().max(500).nullable().optional(),
  hashtags: z.array(z.string().trim().max(100)).max(50).optional(),
  mentions: z.array(z.string().trim().max(60)).max(50).optional(),
  copyFields: z.array(copyFieldInputSchema).optional().default([]),
  checklists: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(120),
        items: z.array(z.string().trim().min(1).max(300)).default([]),
      })
    )
    .optional()
    .default([]),
  links: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(120),
        url: z.string().url(),
      })
    )
    .optional()
    .default([]),
});

export const updateCardSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(25000).optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  status: workflowStatusSchema.optional(),
  columnId: z.string().uuid().optional(),
  swimlaneId: z.string().uuid().nullable().optional(),
  position: z.number().optional(),
  scheduledAt: z.string().datetime({ offset: true }).nullable().optional(),
  hasSpecificTime: z.boolean().optional(),
  publishAt: z.string().datetime({ offset: true }).nullable().optional(),
  publishAtIsHardDeadline: z.boolean().optional(),
  coverAttachmentId: z.string().uuid().nullable().optional(),
  coverImageUrl: z.string().trim().max(2500).nullable().optional(),
  coverImageWidth: z.number().int().positive().max(100000).nullable().optional(),
  coverImageHeight: z.number().int().positive().max(100000).nullable().optional(),
  showCoverPreview: z.boolean().optional(),
  videoUrl: z.string().trim().max(2500).nullable().optional(),
  videoMetadata: artifactMetadataSchema.nullable().optional(),
  coverUrl: z.string().trim().max(2500).nullable().optional(),
  coverMetadata: artifactMetadataSchema.nullable().optional(),
  transcriptUrl: z.string().trim().max(2500).nullable().optional(),
  transcriptText: z.string().max(100000).nullable().optional(),
  transcriptMetadata: artifactMetadataSchema.nullable().optional(),
  sourceYoutubeUrl: z.string().trim().max(2500).nullable().optional(),
  sourceYoutubeMetadata: artifactMetadataSchema.nullable().optional(),
  approvalNote: z.string().max(2000).nullable().optional(),
  approvedBy: z.string().max(120).nullable().optional(),
  excerptSlug: z.string().trim().max(120).nullable().optional(),
  platform: z.string().trim().max(60).nullable().optional(),
  platformAccount: z.string().trim().max(100).nullable().optional(),
  musicMood: z.string().trim().max(500).nullable().optional(),
  musicAvoid: z.string().trim().max(500).nullable().optional(),
  hashtags: z.array(z.string().trim().max(100)).max(50).optional(),
  mentions: z.array(z.string().trim().max(60)).max(50).optional(),
  isCompleted: z.boolean().optional(),
  isArchived: z.boolean().optional(),
  assigneeIds: z.array(z.string().uuid()).optional(),
  assignedAgentId: z.string().uuid().nullable().optional(),
  labelIds: z.array(z.string().uuid()).optional(),
  categoryIds: z.array(z.string().uuid()).optional(),
});

export const createLinkSchema = z.object({
  label: z.string().trim().min(1).max(120),
  url: z.string().url().refine((u) => /^https?:\/\//i.test(u), "Must be http or https"),
});

export const createLabelSchema = z.object({
  groupId: z.string().uuid(),
  name: z.string().trim().min(1).max(40),
  color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, "Must be a 6-digit hex color"),
});

export const createCategorySchema = z.object({
  groupId: z.string().uuid(),
  name: z.string().trim().min(1).max(40),
  color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, "Must be a 6-digit hex color"),
});

export const createTemplateSchema = z.object({
  boardId: z.string().uuid(),
  name: z.string().trim().min(1).max(80),
  defaultDescription: z.string().max(25000).optional().default(""),
  defaultLabelIds: z.array(z.string().uuid()).optional().default([]),
  defaultCategoryIds: z.array(z.string().uuid()).optional().default([]),
  defaultCopyFields: z
    .array(
      z.object({
        field_key: z.string().trim().min(1).max(60),
        label: z.string().trim().min(1).max(80),
        field_type: z.enum(["short_text", "multiline", "hashtags", "tags_csv"]).default("multiline"),
        char_limit: z.number().int().positive().nullable().optional(),
        default_value: z.string().max(15000).optional(),
      })
    )
    .optional()
    .default([]),
  defaultChecklists: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(120),
        items: z.array(z.string().trim().min(1).max(300)).default([]),
      })
    )
    .optional()
    .default([]),
});

const stringListSchema = z.array(z.string().max(300)).max(100).optional();

export const cardSessionChangesSchema = z.object({
  addedAssigneeIds: z.array(z.string().uuid()).max(50).optional(),
  removedAssigneeIds: z.array(z.string().uuid()).max(50).optional(),
  assignedAgentName: z.string().max(120).nullable().optional(),
  movedBoard: z
    .object({
      toBoardName: z.string().max(120),
      toColumnName: z.string().max(120).optional(),
    })
    .optional(),
  columnChange: z
    .object({
      fromName: z.string().max(120),
      toName: z.string().max(120),
      toIsDone: z.boolean().optional(),
    })
    .optional(),
  swimlaneChange: z
    .object({
      toName: z.string().max(120).nullable(),
    })
    .optional(),
  completedChange: z.boolean().optional(),
  archivedChange: z.boolean().optional(),
  titleChange: z
    .object({
      from: z.string().max(250),
      to: z.string().max(250),
    })
    .optional(),
  descriptionChanged: z.boolean().optional(),
  priorityChange: z
    .object({
      from: z.enum(["low", "medium", "high", "urgent"]),
      to: z.enum(["low", "medium", "high", "urgent"]),
    })
    .optional(),
  scheduleChange: z
    .object({
      scheduledAt: z.string().nullable(),
      hasSpecificTime: z.boolean(),
      timeZone: z.string().max(100).nullable().optional(),
    })
    .optional(),
  addedLabelNames: stringListSchema,
  removedLabelNames: stringListSchema,
  addedCategoryNames: stringListSchema,
  removedCategoryNames: stringListSchema,
  updatedCopyFieldLabels: stringListSchema,
  removedCopyFieldLabels: stringListSchema,
  addedChecklistTitles: stringListSchema,
  removedChecklistTitles: stringListSchema,
  completedChecklistItems: stringListSchema,
  uncheckedChecklistItems: stringListSchema,
  addedChecklistItems: stringListSchema,
  removedChecklistItems: stringListSchema,
  addedLinkLabels: stringListSchema,
  removedLinkLabels: stringListSchema,
  addedAttachmentNames: stringListSchema,
  removedAttachmentNames: stringListSchema,
  coverChanged: z.boolean().optional(),
  addedComments: z.array(z.string().max(5000)).max(50).optional(),
});

export const cardSessionFlushSchema = z.object({
  groupId: z.string().uuid(),
  changes: cardSessionChangesSchema,
});
