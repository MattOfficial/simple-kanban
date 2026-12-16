export type GroupRole = "owner" | "admin" | "member";
export type AgentRole = "read" | "write" | "admin";
export type CardPriority = "low" | "medium" | "high" | "urgent";
export type CardWorkflowStatus =
  | "draft"
  | "waiting_on_assets"
  | "ready_for_music"
  | "awaiting_approval"
  | "approved"
  | "scheduled"
  | "published"
  | "failed";
export type CopyFieldType = "short_text" | "multiline" | "hashtags" | "tags_csv";

export interface ArtifactMetadata {
  file_name?: string | null;
  size_bytes?: number | null;
  duration_seconds?: number | null;
  width?: number | null;
  height?: number | null;
  mime_type?: string | null;
  sha256?: string | null;
  reachable?: boolean | null;
  status_code?: number | null;
  checked_at?: string | null;
  error?: string | null;
}

export interface CaptionValidationResult {
  valid: boolean;
  length: number;
  warning_threshold: number;
  max_length: number;
  remaining_for_attribution: number;
  warnings: string[];
  errors: string[];
  hashtags_count: number;
  mentions_count: number;
}

export interface SiblingCardSummary {
  id: string;
  title: string;
  board_id: string;
  column_id: string;
  swimlane_id: string | null;
  platform: string | null;
  status: CardWorkflowStatus;
  published_url: string | null;
  excerpt_slug: string | null;
}

export interface SlimCardSummary {
  id: string;
  title: string;
  status: CardWorkflowStatus;
  column: { id: string; name: string } | null;
  swimlane: { id: string; name: string } | null;
  publish_at: string | null;
  publish_at_is_hard_deadline: boolean;
  is_overdue: boolean;
  assigned_agent: { id: string; name: string } | null;
  claimed_by_agent_id: string | null;
  claim_expires_at: string | null;
  excerpt_slug: string | null;
  updated_at: string;
  artifacts: {
    has_video: boolean;
    has_cover: boolean;
    has_transcript: boolean;
    has_source_youtube: boolean;
    has_ig_caption: boolean;
    all_required_present: boolean;
    all_required_validated: boolean;
  };
}

export interface NotificationPrefs {
  in_app: boolean;
  telegram: boolean;
  email_on_assign: boolean;
  email_on_mention: boolean;
  daily_digest: boolean;
  card_color?: string | null;
  timezone?: string | null;
}

export interface Profile {
  id: string;
  email: string;
  display_name: string;
  avatar_url: string | null;
  telegram_chat_id: string | null;
  telegram_username: string | null;
  telegram_link_code: string | null;
  notification_prefs: NotificationPrefs;
  created_at: string;
}

export interface Group {
  id: string;
  name: string;
  slug: string;
  telegram_group_chat_id: string | null;
  created_by: string | null;
  created_at: string;
}

export interface GroupMember {
  group_id: string;
  user_id: string;
  role: GroupRole;
  joined_at: string;
  profile?: Profile;
}

export interface AgentIdentity {
  id: string;
  group_id: string;
  name: string;
  token_prefix: string;
  role: AgentRole;
  last_used_at: string | null;
  revoked_at: string | null;
  created_by: string | null;
  created_at: string;
}

export interface Board {
  id: string;
  group_id: string;
  name: string;
  description: string;
  calendar_ics_token: string;
  is_archived: boolean;
  position: number;
  created_at: string;
}

export interface Column {
  id: string;
  board_id: string;
  name: string;
  color: string;
  position: number;
  wip_limit: number | null;
  is_done_column: boolean;
  created_at: string;
}

export interface Swimlane {
  id: string;
  board_id: string;
  name: string;
  color: string;
  position: number;
  is_collapsed: boolean;
  created_at: string;
}

export interface Label {
  id: string;
  group_id: string;
  name: string;
  color: string;
  created_at: string;
}

export interface Category {
  id: string;
  group_id: string;
  name: string;
  color: string;
  created_at: string;
}

export interface TemplateCopyFieldDef {
  field_key: string;
  label: string;
  field_type: CopyFieldType;
  char_limit: number | null;
  default_value?: string;
}

export interface TemplateChecklistDef {
  title: string;
  items: string[];
}

export interface CardTemplate {
  id: string;
  board_id: string;
  name: string;
  default_description: string;
  default_label_ids: string[];
  default_category_ids: string[];
  default_copy_fields: TemplateCopyFieldDef[];
  default_checklists: TemplateChecklistDef[];
  default_fields?: Record<string, unknown>;
  created_at: string;
}

export interface CopyField {
  id: string;
  card_id: string;
  field_key: string;
  label: string;
  content: string;
  field_type: CopyFieldType;
  char_limit: number | null;
  position: number;
  updated_at: string;
}

export interface ChecklistItem {
  id: string;
  checklist_id: string;
  text: string;
  is_completed: boolean;
  position: number;
  completed_by: string | null;
  completed_at: string | null;
}

export interface Checklist {
  id: string;
  card_id: string;
  title: string;
  position: number;
  created_at: string;
  items: ChecklistItem[];
}

export interface CardLink {
  id: string;
  card_id: string;
  label: string;
  url: string;
  provider: string;
  position: number;
  created_at: string;
}

export interface CardAttachment {
  id: string;
  card_id: string;
  storage_path: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  uploaded_by: string | null;
  created_at: string;
  signed_url?: string | null;
}

export interface CardComment {
  id: string;
  card_id: string;
  author_user_id: string | null;
  author_agent_id: string | null;
  body: string;
  created_at: string;
  author_name?: string;
  is_agent?: boolean;
}

export interface CardFull {
  id: string;
  board_id: string;
  column_id: string;
  swimlane_id: string | null;
  position: number;
  title: string;
  description: string;
  priority: CardPriority;
  scheduled_at: string | null;
  has_specific_time: boolean;
  cover_attachment_id: string | null;
  cover_image_url: string | null;
  cover_image_width: number | null;
  cover_image_height: number | null;
  show_cover_preview: boolean;
  is_archived: boolean;
  completed_at: string | null;
  archived_at: string | null;
  created_by_user_id: string | null;
  created_by_agent_id: string | null;
  assigned_agent_id: string | null;
  status: CardWorkflowStatus;
  video_url: string | null;
  video_metadata: ArtifactMetadata | null;
  cover_metadata: ArtifactMetadata | null;
  transcript_url: string | null;
  transcript_text: string | null;
  transcript_metadata: ArtifactMetadata | null;
  source_youtube_url: string | null;
  source_youtube_metadata: ArtifactMetadata | null;
  publish_at: string | null;
  publish_at_is_hard_deadline: boolean;
  is_overdue?: boolean;
  approval_requested_at: string | null;
  approved_at: string | null;
  approved_by: string | null;
  approval_note: string | null;
  claimed_by_agent_id: string | null;
  claimed_at: string | null;
  claim_expires_at: string | null;
  claimed_by_agent?: AgentIdentity | null;
  published_url: string | null;
  published_at: string | null;
  platform: string | null;
  platform_account: string | null;
  excerpt_slug: string | null;
  music_title: string | null;
  music_artist: string | null;
  music_source_url: string | null;
  music_licence: string | null;
  music_checked_at: string | null;
  music_mood: string | null;
  music_avoid: string | null;
  final_caption: string | null;
  hashtags: string[];
  mentions: string[];
  sibling_cards?: SiblingCardSummary[];
  caption_validation?: CaptionValidationResult;
  created_at: string;
  updated_at: string;
  assignees: Profile[];
  assigned_agent: AgentIdentity | null;
  created_by_agent: AgentIdentity | null;
  labels: Label[];
  categories: Category[];
  copy_fields: CopyField[];
  checklists: Checklist[];
  links: CardLink[];
  attachments: CardAttachment[];
  comments: CardComment[];
  cover_url?: string | null;
}

export interface NotificationItem {
  id: string;
  user_id: string;
  group_id: string;
  card_id: string | null;
  type: string;
  title: string;
  body: string;
  is_read: boolean;
  created_at: string;
}

export interface ActivityLogItem {
  id: string;
  group_id: string;
  board_id: string | null;
  card_id: string | null;
  actor_user_id: string | null;
  actor_agent_id: string | null;
  action: string;
  metadata: Record<string, unknown>;
  created_at: string;
  actor_name?: string;
}

export interface BoardWorkspaceData {
  group: Group;
  groups: Group[];
  board: Board;
  boards: Board[];
  members: GroupMember[];
  agents: AgentIdentity[];
  columns: Column[];
  swimlanes: Swimlane[];
  labels: Label[];
  categories: Category[];
  templates: CardTemplate[];
  cards: CardFull[];
  storageBytesUsed: number;
  autoArchivedCount?: number;
}

export interface ArchivedCardEntry {
  card: CardFull;
  boardName: string;
  columnName: string;
  columnIsDone: boolean;
  swimlaneName: string | null;
}

export interface ArchiveWorkspaceData {
  profile: Profile;
  notifications: NotificationItem[];
  groups: Group[];
  activeGroup: Group;
  boards: Board[];
  columns: Column[];
  swimlanes: Swimlane[];
  members: GroupMember[];
  agents: AgentIdentity[];
  labels: Label[];
  categories: Category[];
  archivedCards: CardFull[];
}
