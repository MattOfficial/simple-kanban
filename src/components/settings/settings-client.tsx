"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FolderKanban,
  HardDrive,
  KeyRound,
  Loader2,
  MessageSquare,
  Palette,
  Plus,
  RefreshCw,
  Send,
  Tag,
  Trash2,
  UserPlus,
} from "lucide-react";
import {
  createTelegramLinkCodeAction,
  updateProfileAction,
} from "@/app/actions/auth-actions";
import {
  addMemberAction,
  createAgentTokenAction,
  createCategoryAction,
  createGroupUserAction,
  createLabelAction,
  createTemplateAction,
  deleteCategoryAction,
  deleteLabelAction,
  deleteTemplateAction,
  getTelegramDiagnosticsAction,
  registerTelegramWebhookAction,
  revokeAgentTokenAction,
  syncTelegramFromBotAction,
  testTelegramAction,
  updateGroupTelegramAction,
  updateMemberCardColorAction,
  updateMemberTelegramUsernameAction,
} from "@/app/actions/board-actions";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { AppShell } from "@/components/navigation/app-shell";
import { ThemeGallery } from "@/components/theme/theme-switcher";
import { useToast } from "@/components/ui/toast";
import { getUserCardColor, USER_COLOR_PALETTE } from "@/lib/member-colors";
import type { DetectedTelegramChat, TelegramDiagnostics } from "@/lib/notifications/dispatch";
import { formatBytes } from "@/lib/utils";
import type {
  AgentIdentity,
  AgentRole,
  Board,
  CardTemplate,
  Category,
  CopyFieldType,
  Group,
  GroupMember,
  Label,
  NotificationItem,
  NotificationPrefs,
  Profile,
} from "@/types/database";

interface SettingsClientProps {
  profile: Profile;
  groups: Group[];
  activeGroup: Group;
  boards: Board[];
  members: GroupMember[];
  agents: AgentIdentity[];
  labels: Label[];
  categories: Category[];
  templates: CardTemplate[];
  storageBytesUsed: number;
  notifications: NotificationItem[];
}

const ONE_GB_BYTES = 1024 * 1024 * 1024;

export function SettingsClient({
  profile,
  groups,
  activeGroup,
  boards,
  members,
  agents,
  labels,
  categories,
  templates,
  storageBytesUsed,
  notifications,
}: SettingsClientProps) {
  const router = useRouter();
  const { showToast } = useToast();

  // Local synced entity state so Settings mutations update instantaneously without slow full SSR reloads
  const [membersList, setMembersList] = useState<GroupMember[]>(members);
  const [agentsList, setAgentsList] = useState<AgentIdentity[]>(agents);
  const [categoriesList, setCategoriesList] = useState<Category[]>(categories);
  const [labelsList, setLabelsList] = useState<Label[]>(labels);
  const [templatesList, setTemplatesList] = useState<CardTemplate[]>(templates);

  const [prevPropsSnapshot, setPrevPropsSnapshot] = useState({
    members,
    agents,
    categories,
    labels,
    templates,
  });
  if (
    members !== prevPropsSnapshot.members ||
    agents !== prevPropsSnapshot.agents ||
    categories !== prevPropsSnapshot.categories ||
    labels !== prevPropsSnapshot.labels ||
    templates !== prevPropsSnapshot.templates
  ) {
    setPrevPropsSnapshot({ members, agents, categories, labels, templates });
    setMembersList(members);
    setAgentsList(agents);
    setCategoriesList(categories);
    setLabelsList(labels);
    setTemplatesList(templates);
  }

  // Profile & Notification state
  const [displayName, setDisplayName] = useState(profile.display_name);
  const [telegramChatId, setTelegramChatId] = useState(profile.telegram_chat_id ?? "");
  const [telegramUsername, setTelegramUsername] = useState(profile.telegram_username ?? "");
  const [prefs, setPrefs] = useState<NotificationPrefs>(profile.notification_prefs);
  const [telegramLink, setTelegramLink] = useState<{ code: string; botUsername: string | null } | null>(
    null
  );
  const [tgDiag, setTgDiag] = useState<TelegramDiagnostics | null>(null);
  const [loadingDiag, setLoadingDiag] = useState(false);
  const [syncingBot, setSyncingBot] = useState(false);
  const [registeringWebhook, setRegisteringWebhook] = useState(false);
  const [detectedChats, setDetectedChats] = useState<DetectedTelegramChat[]>([]);
  const [savingProfile, setSavingProfile] = useState(false);
  const [testingPersonal, setTestingPersonal] = useState(false);
  const [testingGroup, setTestingGroup] = useState(false);

  // Group Member & Group Telegram
  const [memberMode, setMemberMode] = useState<"create" | "existing">("create");
  const [inviteEmail, setInviteEmail] = useState("");
  const [invitePassword, setInvitePassword] = useState("");
  const [inviteDisplayName, setInviteDisplayName] = useState("");
  const [inviteTgUsername, setInviteTgUsername] = useState("");
  const [inviteRole, setInviteRole] = useState<"member" | "admin">("member");
  const [memberSubmitting, setMemberSubmitting] = useState(false);
  const [memberHandleDrafts, setMemberHandleDrafts] = useState<Record<string, string>>({});
  const [savingMemberHandleId, setSavingMemberHandleId] = useState<string | null>(null);
  const [savingMemberColorId, setSavingMemberColorId] = useState<string | null>(null);
  const [groupTgChatId, setGroupTgChatId] = useState(activeGroup.telegram_group_chat_id ?? "");

  const isGroupAdmin = useMemo(() => {
    const me = membersList.find((m) => m.user_id === profile.id);
    return me?.role === "owner" || me?.role === "admin";
  }, [membersList, profile.id]);

  async function handleCheckBotStatus() {
    setLoadingDiag(true);
    try {
      const diag = await getTelegramDiagnosticsAction();
      setTgDiag(diag);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not check bot status", "error");
    } finally {
      setLoadingDiag(false);
    }
  }

  async function handleSyncFromBot(autoSelectGroup = false) {
    setSyncingBot(true);
    try {
      const res = await syncTelegramFromBotAction();
      if (res.linkedChatId) {
        setTelegramChatId(res.linkedChatId);
        if (res.linkedUsername) setTelegramUsername(res.linkedUsername);
        setTelegramLink(null);
        router.refresh();
        showToast("Linked your personal Telegram Chat ID!");
      } else if (res.webhookActive) {
        showToast(
          "Webhook is already active — send /start or /chatid to the bot in Telegram.",
          "info"
        );
      } else if (res.error) {
        showToast(res.error, "error");
      } else if (res.chats.length === 0) {
        showToast(
          "No recent messages found. Open your bot in Telegram, press Start / send /chatid, then try again.",
          "info"
        );
      } else if (autoSelectGroup) {
        const groupChat = res.chats.find(
          (c) => c.chatType === "group" || c.chatType === "supergroup"
        );
        if (groupChat) {
          setGroupTgChatId(groupChat.chatId);
          await updateGroupTelegramAction(activeGroup.id, groupChat.chatId);
          router.refresh();
          showToast(`Linked group "${groupChat.title}" (${groupChat.chatId})!`);
        } else {
          showToast(
            "Bot has not seen a group message yet. Add your bot to the Telegram group and send /chatid there, then try again.",
            "info"
          );
        }
      } else {
        showToast(`Found ${res.chats.length} recent chat(s) from bot`);
      }
      setDetectedChats(res.chats);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to sync bot messages", "error");
    } finally {
      setSyncingBot(false);
    }
  }

  async function handleRegisterWebhook() {
    setRegisteringWebhook(true);
    try {
      const currentOrigin = typeof window !== "undefined" ? window.location.origin : undefined;
      const res = await registerTelegramWebhookAction(activeGroup.id, currentOrigin);
      if (res.ok) {
        showToast("Telegram webhook registered!");
        await handleCheckBotStatus();
      } else {
        showToast(res.error || "Could not register webhook", "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not register webhook", "error");
    } finally {
      setRegisteringWebhook(false);
    }
  }

  // AI Agent Token creation
  const [agentName, setAgentName] = useState("GPT 6.2");
  const [agentRole, setAgentRole] = useState<AgentRole>("admin");
  const [creatingAgent, setCreatingAgent] = useState(false);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Categories, Labels & Templates
  const [catName, setCatName] = useState("");
  const [catColor, setCatColor] = useState("#10b981");
  const [labelName, setLabelName] = useState("");
  const [labelColor, setLabelColor] = useState("#6366f1");
  const [deletingTagKey, setDeletingTagKey] = useState<string | null>(null);

  async function handleDeleteTaxonomy(kind: "category" | "label", id: string, name: string) {
    const key = `${kind}:${id}`;
    if (deletingTagKey) return;
    setDeletingTagKey(key);
    try {
      if (kind === "category") {
        await deleteCategoryAction(activeGroup.id, id);
        setCategoriesList((prev) => prev.filter((c) => c.id !== id));
      } else {
        await deleteLabelAction(activeGroup.id, id);
        setLabelsList((prev) => prev.filter((l) => l.id !== id));
      }
      showToast(`Deleted ${kind} "${name}"`);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : `Failed to delete ${kind}`,
        "error"
      );
    } finally {
      setDeletingTagKey(null);
    }
  }
  const [tplBoardId, setTplBoardId] = useState(boards[0]?.id ?? "");
  const [tplName, setTplName] = useState("");
  const [tplDesc, setTplDesc] = useState("");
  const [tplFieldsRaw, setTplFieldsRaw] = useState(
    "On-Screen Hook (short_text)\nCaption (multiline)\nHashtags (hashtags)"
  );
  const [tplCheckRaw, setTplCheckRaw] = useState(
    "Export 9:16 video\nVerify audio levels\nPaste caption & hashtags"
  );

  const origin =
    typeof window !== "undefined"
      ? window.location.origin
      : process.env.NEXT_PUBLIC_APP_URL || "https://your-app.vercel.app";

  const mcpUrl = `${origin}/api/mcp`;
  const openApiUrl = `${origin}/api/openapi.json`;
  const mcpConfigJson = JSON.stringify(
    {
      mcpServers: {
        "simple-kanban": {
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${revealedToken ?? "sk_kb_YOUR_TOKEN"}`,
          },
        },
      },
    },
    null,
    2
  );

  async function copy(key: string, label: string, value: string) {
    await navigator.clipboard.writeText(value);
    setCopiedKey(key);
    showToast(`Copied ${label}`);
    setTimeout(() => setCopiedKey(null), 1600);
  }

  const storagePct = Math.min(100, Math.round((storageBytesUsed / ONE_GB_BYTES) * 100));

  return (
    <AppShell
      profile={profile}
      groups={groups}
      activeGroup={activeGroup}
      boards={boards}
      notifications={notifications}
    >
      <div className="max-w-5xl mx-auto p-3 sm:p-6 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold">Workspace, AI Agents &amp; Notifications</h1>
            <p className="text-xs text-[var(--muted)]">
              Manage {activeGroup.name}, connect AI agents (GPT 6.2) via MCP, and configure Telegram/Gmail notifications.
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="hidden sm:inline text-xs text-[var(--muted)]">
              Signed in as <strong className="text-[var(--fg)]">{profile.email}</strong>
            </span>
            <SignOutButton showLabelOnMobile />
          </div>
        </div>

        {/* 1. AI Agents & MCP Connection */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-[var(--primary)]" />
              <h2 className="text-sm font-semibold">AI Agents &amp; Remote MCP Server</h2>
            </div>
            <span className="px-2 py-0.5 rounded-full text-[11px] bg-[var(--surface-2)] border border-[var(--border)] text-[var(--muted)]">
              Self-Documenting MCP + OpenAPI
            </span>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!agentName.trim() || creatingAgent) return;
              setCreatingAgent(true);
              try {
                const res = await createAgentTokenAction(activeGroup.id, agentName, agentRole);
                setRevealedToken(res.rawToken);
                setAgentName("");
                setAgentsList((prev) => [...prev, res.agent]);
                showToast(`Created AI agent "${res.agent.name}"`);
              } catch (err) {
                showToast(err instanceof Error ? err.message : "Failed to create token", "error");
              } finally {
                setCreatingAgent(false);
              }
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              type="text"
              required
              value={agentName}
              onChange={(e) => setAgentName(e.target.value)}
              placeholder="Agent Name (e.g., GPT 6.2)"
              className="flex-1 min-w-[160px] rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs"
            />
            <select
              value={agentRole}
              onChange={(e) => setAgentRole(e.target.value as AgentRole)}
              className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs"
            >
              <option value="admin">Admin (Columns, Swimlanes &amp; Cards)</option>
              <option value="write">Write (Cards &amp; Copy Fields)</option>
              <option value="read">Read-Only (Search &amp; Status)</option>
            </select>
            <button
              type="submit"
              disabled={creatingAgent}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--primary)] text-[var(--primary-fg)] px-4 py-2 text-xs font-semibold disabled:opacity-60"
            >
              <KeyRound className="h-3.5 w-3.5" />{" "}
              {creatingAgent ? "Generating..." : "Generate Agent Token"}
            </button>
          </form>

          {revealedToken && (
            <div className="rounded-xl border border-[var(--success)]/60 bg-[var(--success)]/10 p-3.5 space-y-2">
              <div className="text-xs font-semibold text-[var(--success)]">
                Copy your new Bearer token now — it will only be shown once:
              </div>
              <div className="flex items-center gap-2">
                <code className="flex-1 rounded-lg bg-[var(--surface)] border border-[var(--border)] px-3 py-2 text-xs font-mono break-all">
                  {revealedToken}
                </code>
                <button
                  type="button"
                  onClick={() => void copy("token", "Bearer Token", revealedToken)}
                  className="px-3 py-2 rounded-lg bg-[var(--primary)] text-[var(--primary-fg)] text-xs font-semibold shrink-0"
                >
                  {copiedKey === "token" ? "Copied!" : "Copy"}
                </button>
              </div>
            </div>
          )}

          {/* Active Agent Identities */}
          <div className="space-y-2">
            {agentsList.length === 0 ? (
              <div className="text-xs text-[var(--muted)]">
                No AI agents configured yet. Create one above to connect GPT 6.2.
              </div>
            ) : (
              agentsList.map((ag) => (
                <div
                  key={ag.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2.5 text-xs"
                >
                  <div>
                    <div className="font-semibold flex items-center gap-1.5">
                      <Bot className="h-3.5 w-3.5 text-[var(--primary)]" />
                      {ag.name}
                      <span className="px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--border)] text-[10px] uppercase">
                        {ag.role}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--muted)]">
                      Token: {ag.token_prefix}... •{" "}
                      {ag.last_used_at
                        ? `Last used ${new Date(ag.last_used_at).toLocaleString()}`
                        : "Never used yet"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await revokeAgentTokenAction(activeGroup.id, ag.id);
                      setAgentsList((prev) => prev.filter((item) => item.id !== ag.id));
                      showToast(`Revoked ${ag.name}`);
                    }}
                    className="px-2.5 py-1 rounded-lg border border-[var(--danger)]/40 text-[var(--danger)] hover:bg-[var(--danger)]/10 text-xs"
                  >
                    Revoke
                  </button>
                </div>
              ))
            )}
          </div>

          {/* Connection Endpoints */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-[var(--border)] text-xs">
            <div className="space-y-1.5">
              <div className="font-semibold text-[var(--muted)]">MCP Client Config Snippet</div>
              <pre className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 text-[11px] overflow-x-auto">
                {mcpConfigJson}
              </pre>
              <button
                type="button"
                onClick={() => void copy("mcpjson", "MCP JSON", mcpConfigJson)}
                className="inline-flex items-center gap-1 text-xs text-[var(--primary)] hover:underline"
              >
                <Copy className="h-3 w-3" /> Copy MCP JSON
              </button>
            </div>

            <div className="space-y-2.5">
              <div>
                <div className="font-semibold text-[var(--muted)] mb-1">Remote MCP URL</div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 text-[11px] truncate">
                    {mcpUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copy("mcpurl", "MCP URL", mcpUrl)}
                    className="p-1.5 rounded-lg border border-[var(--border)]"
                  >
                    {copiedKey === "mcpurl" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
              <div>
                <div className="font-semibold text-[var(--muted)] mb-1">
                  OpenAPI Schema (Custom GPT Actions)
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 text-[11px] truncate">
                    {openApiUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copy("openapi", "OpenAPI URL", openApiUrl)}
                    className="p-1.5 rounded-lg border border-[var(--border)]"
                  >
                    {copiedKey === "openapi" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Appearance & Color Themes */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Palette className="h-4 w-4 text-[var(--primary)]" />
              <h2 className="text-sm font-semibold">Appearance &amp; Color Themes</h2>
            </div>
            <span className="text-[11px] text-[var(--muted)]">
              Saved locally in this browser
            </span>
          </div>
          <ThemeGallery />
        </section>

        {/* 2. Profile & Notifications (In-App + Telegram + Gmail SMTP) */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5 space-y-4">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-[var(--primary)]" />
            <h2 className="text-sm font-semibold">Profile &amp; Notifications (In-App, Telegram, Gmail)</h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-medium text-[var(--muted)] block mb-1">Display Name</label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-medium text-[var(--muted)] block mb-1">
                    Telegram Username (@handle)
                  </label>
                  <input
                    type="text"
                    value={telegramUsername}
                    onChange={(e) => setTelegramUsername(e.target.value)}
                    placeholder="e.g., matt110110"
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                  />
                </div>
              </div>
              <div>
                <label className="font-medium text-[var(--muted)] block mb-1">
                  Personal Telegram Chat ID
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={telegramChatId}
                    onChange={(e) => setTelegramChatId(e.target.value)}
                    placeholder="e.g., 123456789"
                    className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await createTelegramLinkCodeAction();
                      setTelegramLink(res);
                    }}
                    className="px-3 py-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] font-medium hover:border-[var(--primary)]"
                  >
                    Link Code
                  </button>
                  {telegramChatId.trim() && (
                    <button
                      type="button"
                      disabled={testingPersonal}
                      title="Send test Telegram alert"
                      onClick={async () => {
                        setTestingPersonal(true);
                        try {
                          await testTelegramAction(telegramChatId.trim());
                          showToast("Test Telegram message sent!");
                        } catch (err) {
                          showToast(err instanceof Error ? err.message : "Failed", "error");
                        } finally {
                          setTestingPersonal(false);
                        }
                      }}
                      className="px-3 py-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] hover:border-[var(--primary)] disabled:opacity-50"
                    >
                      {testingPersonal ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                </div>
                {telegramLink && (
                  <div className="mt-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 text-[11px] space-y-2">
                    <div>
                      1. Send <code>/start {telegramLink.code}</code> to{" "}
                      {telegramLink.botUsername ? `@${telegramLink.botUsername}` : "your bot"}:
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {telegramLink.botUsername && (
                        <a
                          href={`https://t.me/${telegramLink.botUsername}?start=${encodeURIComponent(telegramLink.code)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg bg-[var(--primary)] px-2.5 py-1.5 font-semibold text-[var(--primary-fg)] hover:opacity-90"
                        >
                          Open @{telegramLink.botUsername}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      <button
                        type="button"
                        disabled={syncingBot}
                        onClick={() => void handleSyncFromBot()}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 font-medium hover:border-[var(--primary)] disabled:opacity-50"
                      >
                        {syncingBot ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3 w-3" />
                        )}
                        2. Verify &amp; Link Chat ID
                      </button>
                    </div>
                    <p className="text-[10px] text-[var(--muted)]">
                      Running locally? Press Start in Telegram, then click &ldquo;Verify &amp; Link Chat ID&rdquo;. Once deployed to Vercel HTTPS with a webhook registered, linking happens automatically.
                    </p>
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="font-medium text-[var(--muted)]">Alert Channels</div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={prefs.in_app}
                  onChange={(e) => setPrefs((p) => ({ ...p, in_app: e.target.checked }))}
                />
                <span>In-App Notification Bell (Always free)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={prefs.telegram}
                  onChange={(e) => setPrefs((p) => ({ ...p, telegram: e.target.checked }))}
                />
                <span>Telegram Bot Alerts (Requires TELEGRAM_BOT_TOKEN)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={prefs.email_on_assign}
                  onChange={(e) => setPrefs((p) => ({ ...p, email_on_assign: e.target.checked }))}
                />
                <span>Gmail Alert when assigned to a ticket</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={prefs.email_on_mention}
                  onChange={(e) => setPrefs((p) => ({ ...p, email_on_mention: e.target.checked }))}
                />
                <span>Gmail Alert on comment / @mention</span>
              </label>

              <p className="text-[11px] text-[var(--muted)] leading-relaxed">
                Personal DMs alert you when a teammate or AI agent (GPT 6.2) assigns, mentions, or moves your ticket. To receive alerts for all activity (including your own moves/assignments), link a Shared Group Chat below.
              </p>

              <div className="space-y-1.5 pt-2 border-t border-[var(--border)]/60">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[var(--muted)]">
                    Your Card Tint Color
                  </span>
                  <button
                    type="button"
                    onClick={() => setPrefs((p) => ({ ...p, card_color: null }))}
                    className={`text-[11px] px-2 py-0.5 rounded-md border ${
                      !prefs.card_color
                        ? "border-[var(--primary)] bg-[var(--primary-soft)] font-semibold"
                        : "border-[var(--border)] text-[var(--muted)] hover:text-[var(--fg)]"
                    }`}
                  >
                    Auto
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {USER_COLOR_PALETTE.map((hex) => {
                    const effective =
                      prefs.card_color ??
                      getUserCardColor({ ...profile, notification_prefs: prefs });
                    const active = effective.toLowerCase() === hex.toLowerCase();
                    return (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => setPrefs((p) => ({ ...p, card_color: hex }))}
                        title={hex}
                        aria-label={`Select card color ${hex}`}
                        style={{ backgroundColor: hex }}
                        className={`h-6 w-6 rounded-full border-2 transition ${
                          active ? "border-[var(--fg)] scale-110" : "border-transparent opacity-80 hover:opacity-100"
                        }`}
                      />
                    );
                  })}
                  <input
                    type="color"
                    aria-label="Custom card tint color"
                    value={
                      prefs.card_color ??
                      getUserCardColor({ ...profile, notification_prefs: prefs })
                    }
                    onChange={(e) => setPrefs((p) => ({ ...p, card_color: e.target.value }))}
                    className="h-7 w-9 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-0.5 cursor-pointer"
                  />
                </div>
                <p className="text-[11px] text-[var(--muted)]">
                  Tickets assigned to you get a subtle tint in this color. Click Save Preferences to persist.
                </p>
              </div>

              <button
                type="button"
                disabled={savingProfile}
                onClick={async () => {
                  setSavingProfile(true);
                  try {
                    await updateProfileAction({
                      displayName,
                      telegramChatId: telegramChatId.trim() || null,
                      telegramUsername: telegramUsername.trim() || null,
                      notificationPrefs: prefs,
                    });
                    setMembersList((prev) =>
                      prev.map((m) =>
                        m.user_id === profile.id && m.profile
                          ? {
                              ...m,
                              profile: {
                                ...m.profile,
                                display_name: displayName.trim() || m.profile.display_name,
                                telegram_chat_id: telegramChatId.trim() || null,
                                telegram_username:
                                  telegramUsername.trim().replace(/^@+/, "") || null,
                                notification_prefs: prefs,
                              },
                            }
                          : m
                      )
                    );
                    showToast("Saved profile & notification settings");
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : "Failed to save", "error");
                  } finally {
                    setSavingProfile(false);
                  }
                }}
                className="mt-2 px-4 py-2 rounded-xl bg-[var(--primary)] text-[var(--primary-fg)] font-semibold disabled:opacity-50"
              >
                {savingProfile ? "Saving..." : "Save Preferences"}
              </button>
            </div>
          </div>

          {/* Telegram Diagnostics, Chat Auto-Discovery & Webhook Registration */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/70 p-3.5 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold">Telegram Bot Setup &amp; Diagnostics</div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={loadingDiag}
                  onClick={handleCheckBotStatus}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 font-medium hover:border-[var(--primary)] disabled:opacity-50"
                >
                  {loadingDiag ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  Check Bot Status
                </button>
                <button
                  type="button"
                  disabled={syncingBot}
                  onClick={() => void handleSyncFromBot()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 font-medium hover:border-[var(--primary)] disabled:opacity-50"
                >
                  {syncingBot ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <MessageSquare className="h-3.5 w-3.5" />
                  )}
                  Fetch Recent Bot Chats
                </button>
                <button
                  type="button"
                  disabled={registeringWebhook}
                  onClick={handleRegisterWebhook}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-2.5 py-1.5 font-semibold text-[var(--primary-fg)] hover:opacity-90 disabled:opacity-50"
                >
                  {registeringWebhook && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Register Webhook (HTTPS)
                </button>
              </div>
            </div>

            {tgDiag && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
                <div className="flex items-start gap-2">
                  {tgDiag.botInfo ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="h-4 w-4 text-red-500 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div className="font-semibold">
                      Bot Token:{" "}
                      {tgDiag.botInfo ? `@${tgDiag.botInfo.username} (Connected)` : "Invalid / Missing"}
                    </div>
                    {tgDiag.botError && (
                      <div className="text-red-500">{tgDiag.botError}</div>
                    )}
                  </div>
                </div>

                <div className="flex items-start gap-2">
                  {tgDiag.webhookUrl ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="font-semibold">
                      Webhook: {tgDiag.webhookUrl ? "Registered" : "Not Registered (Local Sync Mode)"}
                    </div>
                    <div className="text-[var(--muted)] truncate">
                      {tgDiag.webhookUrl || "Use 'Fetch Recent Bot Chats' locally until deployed to HTTPS"}
                    </div>
                    {tgDiag.webhookLastError && (
                      <div className="text-red-500">Telegram error: {tgDiag.webhookLastError}</div>
                    )}
                  </div>
                </div>

                <div className="text-[var(--muted)]">
                  Webhook Secret:{" "}
                  <span className="font-medium text-[var(--fg)]">
                    {tgDiag.webhookSecretConfigured ? "Configured" : "Not set (optional locally)"}
                  </span>
                </div>
                <div className="text-[var(--muted)]">
                  App URL:{" "}
                  <span className="font-medium text-[var(--fg)]">{tgDiag.appUrl}</span>
                  {!tgDiag.isPublicHttpsUrl && " (local — button links hidden until HTTPS)"}
                </div>
              </div>
            )}

            {detectedChats.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-[var(--muted)]">
                  Recent Chats Messaged Your Bot ({detectedChats.length}):
                </div>
                <div className="space-y-1.5">
                  {detectedChats.map((chat) => (
                    <div
                      key={chat.chatId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold">{chat.title}</span>{" "}
                        <span className="text-[11px] text-[var(--muted)]">
                          ({chat.chatType} · ID: <code>{chat.chatId}</code>)
                        </span>
                        {chat.text && (
                          <div className="text-[11px] text-[var(--muted)] truncate">
                            Last message: &ldquo;{chat.text}&rdquo;
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            setTelegramChatId(chat.chatId);
                            if (chat.username) setTelegramUsername(chat.username);
                            await updateProfileAction({
                              telegramChatId: chat.chatId,
                              ...(chat.username ? { telegramUsername: chat.username } : {}),
                            });
                            router.refresh();
                            showToast(`Saved personal Chat ID (${chat.chatId})`);
                          }}
                          className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1 text-[11px] font-medium hover:border-[var(--primary)]"
                        >
                          Use for Personal
                        </button>
                        {(chat.chatType === "group" || chat.chatType === "supergroup") && (
                          <button
                            type="button"
                            onClick={async () => {
                              setGroupTgChatId(chat.chatId);
                              await updateGroupTelegramAction(activeGroup.id, chat.chatId);
                              router.refresh();
                              showToast(`Saved group Chat ID (${chat.chatId})`);
                            }}
                            className="rounded-lg bg-[var(--primary)] px-2.5 py-1 text-[11px] font-semibold text-[var(--primary-fg)]"
                          >
                            Use as Group Chat
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* 3. Group Members & Shared Telegram Chat */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5 space-y-4">
          <div className="flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-[var(--primary)]" />
            <h2 className="text-sm font-semibold">Group Members &amp; Shared Chat</h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
            {membersList.map((m) => {
              const savedHandle = m.profile?.telegram_username ?? "";
              const draftHandle =
                memberHandleDrafts[m.user_id] !== undefined
                  ? memberHandleDrafts[m.user_id]
                  : savedHandle;
              const memberColor = m.profile ? getUserCardColor(m.profile) : "#6366f1";
              const isCustomColor = Boolean(m.profile?.notification_prefs?.card_color);
              return (
                <div
                  key={m.user_id}
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold flex flex-wrap items-center gap-1.5">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: memberColor }}
                          title={isCustomColor ? `Custom tint: ${memberColor}` : `Auto tint: ${memberColor}`}
                        />
                        <span>{m.profile?.display_name}</span>
                        {savedHandle && (
                          <span className="text-[11px] font-medium text-[var(--primary)]">
                            @{savedHandle}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--muted)] truncate">
                        {m.profile?.email}
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-[var(--surface)] border border-[var(--border)] text-[10px] uppercase shrink-0">
                      {m.role}
                    </span>
                  </div>

                  {isGroupAdmin && (
                    <>
                      <div className="flex items-center gap-1.5 pt-1 border-t border-[var(--border)]/60">
                        <input
                          type="text"
                          value={draftHandle}
                          onChange={(e) =>
                            setMemberHandleDrafts((prev) => ({
                              ...prev,
                              [m.user_id]: e.target.value,
                            }))
                          }
                          placeholder="Telegram @username (for group pings)"
                          className="flex-1 min-w-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px]"
                        />
                        <button
                          type="button"
                          disabled={savingMemberHandleId === m.user_id}
                          onClick={async () => {
                            setSavingMemberHandleId(m.user_id);
                            try {
                              const updated = await updateMemberTelegramUsernameAction(
                                activeGroup.id,
                                m.user_id,
                                draftHandle.trim() || null
                              );
                              setMemberHandleDrafts((prev) => ({
                                ...prev,
                                [m.user_id]: updated.telegram_username ?? "",
                              }));
                              setMembersList((prev) =>
                                prev.map((row) =>
                                  row.user_id === m.user_id && row.profile
                                    ? {
                                        ...row,
                                        profile: {
                                          ...row.profile,
                                          telegram_username: updated.telegram_username,
                                        },
                                      }
                                    : row
                                )
                              );
                              showToast(
                                updated.telegram_username
                                  ? `Saved @${updated.telegram_username} for ${m.profile?.display_name}`
                                  : `Cleared Telegram username for ${m.profile?.display_name}`
                              );
                            } catch (err) {
                              showToast(
                                err instanceof Error ? err.message : "Failed to save handle",
                                "error"
                              );
                            } finally {
                              setSavingMemberHandleId(null);
                            }
                          }}
                          className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium hover:border-[var(--primary)] disabled:opacity-50"
                        >
                          {savingMemberHandleId === m.user_id ? "Saving..." : "Save @"}
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <span className="text-[10px] text-[var(--muted)] mr-0.5">Card tint:</span>
                        {USER_COLOR_PALETTE.slice(0, 6).map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            disabled={savingMemberColorId === m.user_id}
                            title={`Set color ${hex}`}
                            style={{ backgroundColor: hex }}
                            onClick={async () => {
                              setSavingMemberColorId(m.user_id);
                              try {
                                const updatedProfile = await updateMemberCardColorAction(
                                  activeGroup.id,
                                  m.user_id,
                                  hex
                                );
                                setMembersList((prev) =>
                                  prev.map((row) =>
                                    row.user_id === m.user_id
                                      ? { ...row, profile: updatedProfile }
                                      : row
                                  )
                                );
                                if (m.user_id === profile.id) {
                                  setPrefs(updatedProfile.notification_prefs);
                                }
                                showToast(`Updated tint color for ${m.profile?.display_name}`);
                              } catch (err) {
                                showToast(
                                  err instanceof Error ? err.message : "Failed to save color",
                                  "error"
                                );
                              } finally {
                                setSavingMemberColorId(null);
                              }
                            }}
                            className={`h-4 w-4 rounded-full border transition ${
                              memberColor.toLowerCase() === hex.toLowerCase()
                                ? "border-[var(--fg)] scale-110"
                                : "border-transparent opacity-75 hover:opacity-100"
                            }`}
                          />
                        ))}
                        <input
                          type="color"
                          aria-label={`Custom card color for ${m.profile?.display_name ?? "member"}`}
                          disabled={savingMemberColorId === m.user_id}
                          value={memberColor}
                          onChange={async (e) => {
                            const nextHex = e.target.value;
                            setSavingMemberColorId(m.user_id);
                            try {
                              const updatedProfile = await updateMemberCardColorAction(
                                activeGroup.id,
                                m.user_id,
                                nextHex
                              );
                              setMembersList((prev) =>
                                prev.map((row) =>
                                  row.user_id === m.user_id
                                    ? { ...row, profile: updatedProfile }
                                    : row
                                )
                              );
                              if (m.user_id === profile.id) {
                                setPrefs(updatedProfile.notification_prefs);
                              }
                            } catch (err) {
                              showToast(
                                err instanceof Error ? err.message : "Failed to save color",
                                "error"
                              );
                            } finally {
                              setSavingMemberColorId(null);
                            }
                          }}
                          className="h-5 w-6 rounded border border-[var(--border)] bg-[var(--surface)] p-0 cursor-pointer"
                        />
                        {isCustomColor && (
                          <button
                            type="button"
                            disabled={savingMemberColorId === m.user_id}
                            onClick={async () => {
                              setSavingMemberColorId(m.user_id);
                              try {
                                const updatedProfile = await updateMemberCardColorAction(
                                  activeGroup.id,
                                  m.user_id,
                                  null
                                );
                                setMembersList((prev) =>
                                  prev.map((row) =>
                                    row.user_id === m.user_id
                                      ? { ...row, profile: updatedProfile }
                                      : row
                                  )
                                );
                                if (m.user_id === profile.id) {
                                  setPrefs(updatedProfile.notification_prefs);
                                }
                                showToast(`Reset card tint to auto for ${m.profile?.display_name}`);
                              } catch (err) {
                                showToast(
                                  err instanceof Error ? err.message : "Failed to reset color",
                                  "error"
                                );
                              } finally {
                                setSavingMemberColorId(null);
                              }
                            }}
                            className="text-[10px] px-1.5 py-0.5 rounded border border-[var(--border)] text-[var(--muted)] hover:text-[var(--fg)]"
                          >
                            Auto
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>

          {isGroupAdmin && (
            <div className="space-y-3 pt-2 border-t border-[var(--border)] text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-[var(--muted)]">Add / Create Teammate</div>
                <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setMemberMode("create")}
                    className={`px-2.5 py-1 rounded-md font-medium ${
                      memberMode === "create"
                        ? "bg-[var(--primary)] text-[var(--primary-fg)]"
                        : "text-[var(--muted)]"
                    }`}
                  >
                    Create New User
                  </button>
                  <button
                    type="button"
                    onClick={() => setMemberMode("existing")}
                    className={`px-2.5 py-1 rounded-md font-medium ${
                      memberMode === "existing"
                        ? "bg-[var(--primary)] text-[var(--primary-fg)]"
                        : "text-[var(--muted)]"
                    }`}
                  >
                    Add Existing User
                  </button>
                </div>
              </div>

              {memberMode === "create" ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (
                      memberSubmitting ||
                      !inviteEmail.trim() ||
                      !inviteDisplayName.trim() ||
                      !invitePassword
                    ) {
                      return;
                    }
                    setMemberSubmitting(true);
                    try {
                      const created = await createGroupUserAction(activeGroup.id, {
                        email: inviteEmail,
                        password: invitePassword,
                        displayName: inviteDisplayName,
                        telegramUsername: inviteTgUsername.trim() || null,
                        role: inviteRole,
                      });
                      setInviteEmail("");
                      setInvitePassword("");
                      setInviteDisplayName("");
                      setInviteTgUsername("");
                      router.refresh();
                      showToast(`Created user ${created.display_name} and added to group!`);
                    } catch (err) {
                      showToast(
                        err instanceof Error ? err.message : "Failed to create user",
                        "error"
                      );
                    } finally {
                      setMemberSubmitting(false);
                    }
                  }}
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2"
                >
                  <input
                    type="text"
                    required
                    value={inviteDisplayName}
                    onChange={(e) => setInviteDisplayName(e.target.value)}
                    placeholder="Display Name (e.g., Editor)"
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                  />
                  <input
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="Email address"
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                  />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={invitePassword}
                    onChange={(e) => setInvitePassword(e.target.value)}
                    placeholder="Password (min 6 chars)"
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                  />
                  <input
                    type="text"
                    value={inviteTgUsername}
                    onChange={(e) => setInviteTgUsername(e.target.value)}
                    placeholder="Telegram @username"
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                  />
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as "member" | "admin")}
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                  >
                    <option value="member">Member</option>
                    <option value="admin">Admin</option>
                  </select>
                  <button
                    type="submit"
                    disabled={memberSubmitting}
                    className="px-4 py-2 rounded-xl bg-[var(--primary)] text-[var(--primary-fg)] font-semibold disabled:opacity-50"
                  >
                    {memberSubmitting ? "Creating..." : "Create User"}
                  </button>
                </form>
              ) : (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (memberSubmitting || !inviteEmail.trim()) return;
                    setMemberSubmitting(true);
                    try {
                      await addMemberAction(
                        activeGroup.id,
                        inviteEmail,
                        inviteRole,
                        inviteTgUsername.trim() || null
                      );
                      setInviteEmail("");
                      setInviteTgUsername("");
                      router.refresh();
                      showToast("Added member to group!");
                    } catch (err) {
                      showToast(
                        err instanceof Error ? err.message : "Failed to add member",
                        "error"
                      );
                    } finally {
                      setMemberSubmitting(false);
                    }
                  }}
                  className="flex flex-wrap gap-2"
                >
                  <input
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="Existing user email (added in Supabase Auth)"
                    className="flex-1 min-w-[200px] rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                  />
                  <input
                    type="text"
                    value={inviteTgUsername}
                    onChange={(e) => setInviteTgUsername(e.target.value)}
                    placeholder="Telegram @username (optional)"
                    className="w-48 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                  />
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as "member" | "admin")}
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                  >
                    <option value="member">Member</option>
                    <option value="admin">Admin</option>
                  </select>
                  <button
                    type="submit"
                    disabled={memberSubmitting}
                    className="px-4 py-2 rounded-xl bg-[var(--primary)] text-[var(--primary-fg)] font-semibold disabled:opacity-50"
                  >
                    {memberSubmitting ? "Adding..." : "Add to Group"}
                  </button>
                </form>
              )}
            </div>
          )}

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await updateGroupTelegramAction(activeGroup.id, groupTgChatId.trim() || null);
                router.refresh();
                showToast("Saved shared group Telegram chat ID");
              } catch (err) {
                showToast(
                  err instanceof Error ? err.message : "Failed to save group chat ID",
                  "error"
                );
              }
            }}
            className="space-y-2 pt-3 border-t border-[var(--border)] text-xs"
          >
            <div className="font-medium text-[var(--muted)]">
              Shared Team Telegram Group Chat (receives ALL ticket creations, assignments, moves &amp; comments)
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={groupTgChatId}
                onChange={(e) => setGroupTgChatId(e.target.value)}
                placeholder="Shared Telegram Group Chat ID (e.g., -5586942512)"
                className="flex-1 min-w-[220px] rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
              />
              <button
                type="button"
                disabled={syncingBot}
                onClick={() => void handleSyncFromBot(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] font-medium hover:border-[var(--primary)] disabled:opacity-50"
              >
                {syncingBot ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                Detect Group from Bot
              </button>
              {groupTgChatId.trim() && (
                <button
                  type="button"
                  disabled={testingGroup}
                  title="Send test message to group chat"
                  onClick={async () => {
                    setTestingGroup(true);
                    try {
                      await testTelegramAction(groupTgChatId.trim());
                      showToast("Sent test message to group chat!");
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : "Failed", "error");
                    } finally {
                      setTestingGroup(false);
                    }
                  }}
                  className="px-3 py-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] hover:border-[var(--primary)] disabled:opacity-50"
                >
                  {testingGroup ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
              <button
                type="submit"
                className="px-3.5 py-2 rounded-xl bg-[var(--primary)] text-[var(--primary-fg)] font-semibold hover:opacity-90"
              >
                Save Group Telegram
              </button>
            </div>
          </form>
        </section>

        {/* 4. Categories, Labels, Templates & Storage Quota */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5 space-y-4">
            <div className="flex items-center gap-2">
              <FolderKanban className="h-4 w-4 text-[var(--primary)]" />
              <h2 className="text-sm font-semibold">Categories, Labels &amp; Card Templates</h2>
            </div>

            {/* Categories */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-[var(--muted)]">
                Categories ({categoriesList.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {categoriesList.length === 0 && (
                  <span className="text-[11px] text-[var(--muted)]">
                    No categories yet (e.g., Sponsorship, Tutorial, Vlog, Ad Read).
                  </span>
                )}
                {categoriesList.map((cat) => (
                  <span
                    key={cat.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold"
                    style={{
                      backgroundColor: `${cat.color}22`,
                      color: cat.color,
                      border: `1px solid ${cat.color}55`,
                    }}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: cat.color }}
                    />
                    {cat.name}
                    <button
                      type="button"
                      disabled={deletingTagKey === `category:${cat.id}`}
                      title={`Delete category "${cat.name}"`}
                      aria-label={`Delete category ${cat.name}`}
                      onClick={() => void handleDeleteTaxonomy("category", cat.id, cat.name)}
                      className="opacity-70 hover:opacity-100 disabled:opacity-40"
                    >
                      {deletingTagKey === `category:${cat.id}` ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Trash2 className="h-3 w-3" />
                      )}
                    </button>
                  </span>
                ))}
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!catName.trim()) return;
                  try {
                    const created = await createCategoryAction(activeGroup.id, catName, catColor);
                    setCatName("");
                    setCategoriesList((prev) =>
                      [...prev, created].sort((a, b) => a.name.localeCompare(b.name))
                    );
                    showToast("Created category");
                  } catch (err) {
                    showToast(
                      err instanceof Error ? err.message : "Failed to create category",
                      "error"
                    );
                  }
                }}
                className="flex gap-2 text-xs"
              >
                <input
                  type="text"
                  required
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  placeholder="Category (e.g., Tutorial, Sponsorship, Podcast)"
                  className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                />
                <input
                  type="color"
                  value={catColor}
                  onChange={(e) => setCatColor(e.target.value)}
                  className="h-9 w-11 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-1"
                />
                <button
                  type="submit"
                  className="px-3 py-2 rounded-xl bg-[var(--primary)] text-[var(--primary-fg)] font-semibold"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </form>
            </div>

            {/* Labels */}
            <div className="space-y-2 pt-3 border-t border-[var(--border)]">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--muted)]">
                <Tag className="h-3.5 w-3.5" />
                Labels ({labelsList.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {labelsList.length === 0 && (
                  <span className="text-[11px] text-[var(--muted)]">
                    No labels yet (e.g., IG Reel, YT Short).
                  </span>
                )}
                {labelsList.map((lb) => (
                  <span
                    key={lb.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold"
                    style={{
                      backgroundColor: `${lb.color}22`,
                      color: lb.color,
                      border: `1px solid ${lb.color}55`,
                    }}
                  >
                    {lb.name}
                    <button
                      type="button"
                      disabled={deletingTagKey === `label:${lb.id}`}
                      title={`Delete label "${lb.name}"`}
                      aria-label={`Delete label ${lb.name}`}
                      onClick={() => void handleDeleteTaxonomy("label", lb.id, lb.name)}
                      className="opacity-70 hover:opacity-100 disabled:opacity-40"
                    >
                      {deletingTagKey === `label:${lb.id}` ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Trash2 className="h-3 w-3" />
                      )}
                    </button>
                  </span>
                ))}
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!labelName.trim()) return;
                  try {
                    const created = await createLabelAction(activeGroup.id, labelName, labelColor);
                    setLabelName("");
                    setLabelsList((prev) =>
                      [...prev, created].sort((a, b) => a.name.localeCompare(b.name))
                    );
                    showToast("Created label");
                  } catch (err) {
                    showToast(
                      err instanceof Error ? err.message : "Failed to create label",
                      "error"
                    );
                  }
                }}
                className="flex gap-2 text-xs"
              >
                <input
                  type="text"
                  required
                  value={labelName}
                  onChange={(e) => setLabelName(e.target.value)}
                  placeholder="Label (e.g., IG Reel, YT Short)"
                  className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                />
                <input
                  type="color"
                  value={labelColor}
                  onChange={(e) => setLabelColor(e.target.value)}
                  className="h-9 w-11 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-1"
                />
                <button
                  type="submit"
                  className="px-3 py-2 rounded-xl bg-[var(--primary)] text-[var(--primary-fg)] font-semibold"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </form>
            </div>

            {boards.length > 0 && (
              <div className="space-y-3 pt-3 border-t border-[var(--border)] text-xs">
                <div className="font-semibold text-[var(--muted)]">
                  Card Templates ({templatesList.length} saved) — or manage directly inside any Board&apos;s Templates modal
                </div>

                {templatesList.length > 0 && (
                  <div className="space-y-1.5">
                    {templatesList.map((tpl) => {
                      const bName = boards.find((b) => b.id === tpl.board_id)?.name ?? "Board";
                      return (
                        <div
                          key={tpl.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold truncate">{tpl.name}</div>
                            <div className="text-[11px] text-[var(--muted)]">
                              {bName} · {tpl.default_copy_fields.length} copy field(s) ·{" "}
                              {tpl.default_checklists.length} checklist(s)
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await deleteTemplateAction(activeGroup.id, tpl.id);
                                setTemplatesList((prev) => prev.filter((item) => item.id !== tpl.id));
                                showToast(`Deleted template "${tpl.name}"`);
                              } catch (err) {
                                showToast(
                                  err instanceof Error ? err.message : "Failed to delete template",
                                  "error"
                                );
                              }
                            }}
                            className="p-1.5 rounded-lg text-[var(--muted)] hover:text-red-500"
                            title="Delete template"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!tplName.trim() || !tplBoardId) return;
                    try {
                      const parsedFields = tplFieldsRaw
                        .split("\n")
                        .map((line) => line.trim())
                        .filter(Boolean)
                        .map((line) => {
                          const match = line.match(
                            /^(.*?)\((short_text|multiline|hashtags|tags_csv)\)$/i
                          );
                          const label = (match ? match[1] : line).trim();
                          const field_type = (
                            match ? match[2].toLowerCase() : "multiline"
                          ) as CopyFieldType;
                          return {
                            field_key: label.toLowerCase().replace(/[^a-z0-9]+/g, "_"),
                            label,
                            field_type,
                            char_limit: null,
                          };
                        });

                      const checklistItems = tplCheckRaw
                        .split("\n")
                        .map((l) => l.trim())
                        .filter(Boolean);

                      const created = await createTemplateAction(activeGroup.id, {
                        boardId: tplBoardId,
                        name: tplName,
                        defaultDescription: tplDesc,
                        defaultCopyFields: parsedFields,
                        defaultChecklists:
                          checklistItems.length > 0
                            ? [{ title: "Production Checklist", items: checklistItems }]
                            : [],
                      });
                      setTplName("");
                      setTplDesc("");
                      setTemplatesList((prev) => [...prev, created]);
                      showToast("Created card template");
                    } catch (err) {
                      showToast(
                        err instanceof Error ? err.message : "Failed to create template",
                        "error"
                      );
                    }
                  }}
                  className="space-y-2"
                >
                  <div className="flex gap-2">
                    <select
                      value={tplBoardId}
                      onChange={(e) => setTplBoardId(e.target.value)}
                      className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-2"
                    >
                      {boards.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      required
                      value={tplName}
                      onChange={(e) => setTplName(e.target.value)}
                      placeholder="Template Name (e.g., Instagram Reel)"
                      className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={tplDesc}
                    onChange={(e) => setTplDesc(e.target.value)}
                    placeholder="Default description / brief notes (optional)"
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-2.5 text-[11px]"
                  />
                  <textarea
                    rows={3}
                    value={tplFieldsRaw}
                    onChange={(e) => setTplFieldsRaw(e.target.value)}
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-2.5 text-[11px]"
                  />
                  <textarea
                    rows={3}
                    value={tplCheckRaw}
                    onChange={(e) => setTplCheckRaw(e.target.value)}
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-2.5 text-[11px]"
                  />
                  <button
                    type="submit"
                    className="px-3.5 py-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] font-semibold hover:border-[var(--primary)]"
                  >
                    Save Card Template
                  </button>
                </form>
              </div>
            )}
          </section>

          {/* Storage Usage Meter */}
          <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5 space-y-4">
            <div className="flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-[var(--primary)]" />
              <h2 className="text-sm font-semibold">Supabase Storage Quota (1 GB Free Tier)</h2>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between font-medium">
                <span>{formatBytes(storageBytesUsed)} used</span>
                <span className="text-[var(--muted)]">1.00 GB limit ({storagePct}%)</span>
              </div>
              <div className="h-3 rounded-full bg-[var(--surface-2)] border border-[var(--border)] overflow-hidden">
                <div
                  className="h-full bg-[var(--primary)] transition-all"
                  style={{ width: `${storagePct}%` }}
                />
              </div>
              <p className="text-[11px] text-[var(--muted)] leading-relaxed">
                Keep thumbnails, carousel slides, and scripts (&lt;50 MB) inside Supabase Storage, and link raw 4K footage via Google Drive / Frame.io in the card Links section.
              </p>
            </div>
          </section>
        </div>
      </div>
    </AppShell>
  );
}
