"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Archive,
  Bell,
  Calendar,
  Check,
  ChevronDown,
  FolderKanban,
  Kanban,
  Pencil,
  Plus,
  Settings,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  createBoardAction,
  createGroupAction,
  deleteBoardAction,
  markAllNotificationsReadAction,
  markNotificationReadAction,
  renameBoardAction,
} from "@/app/actions/board-actions";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { DayNightToggleButton, ThemeHeaderMenu } from "@/components/theme/theme-switcher";
import { useToast } from "@/components/ui/toast";
import { getContrastTextColor, getUserCardColor } from "@/lib/member-colors";
import { getInitials } from "@/lib/utils";
import type { Board, Group, NotificationItem, Profile } from "@/types/database";

interface AppShellProps {
  profile: Profile;
  groups: Group[];
  activeGroup: Group | null;
  boards: Board[];
  activeBoardId?: string;
  notifications: NotificationItem[];
  onQuickCreateCard?: () => void;
  children: React.ReactNode;
}

export function AppShell({
  profile,
  groups,
  activeGroup,
  boards,
  activeBoardId,
  notifications: initialNotifications,
  onQuickCreateCard,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { showToast } = useToast();
  const [hoveredNavHref, setHoveredNavHref] = useState<string | null>(null);

  const [notifications, setNotifications] = useState(initialNotifications);
  const [notifOpen, setNotifOpen] = useState(false);
  const [groupMenuOpen, setGroupMenuOpen] = useState(false);
  const [newGroupModal, setNewGroupModal] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [newBoardModal, setNewBoardModal] = useState(false);
  const [newBoardName, setNewBoardName] = useState("");
  const [creatingBoard, setCreatingBoard] = useState(false);
  const [editingBoardId, setEditingBoardId] = useState<string | null>(null);
  const [editingBoardName, setEditingBoardName] = useState("");
  const [busyBoardId, setBusyBoardId] = useState<string | null>(null);
  const groupLockRef = useRef(false);
  const boardLockRef = useRef(false);

  const unreadCount = notifications.filter((n) => !n.is_read).length;
  const userAccentColor = getUserCardColor(profile);

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = newGroupName.trim();
    if (!trimmed || groupLockRef.current) return;
    groupLockRef.current = true;
    setCreatingGroup(true);
    try {
      const res = await createGroupAction(trimmed);
      setNewGroupName("");
      setNewGroupModal(false);
      showToast(`Created group "${res.group.name}"`);
      router.push(`/boards/${res.board.id}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to create group", "error");
    } finally {
      groupLockRef.current = false;
      setCreatingGroup(false);
    }
  }

  async function handleCreateBoard(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = newBoardName.trim();
    if (!activeGroup || !trimmed || boardLockRef.current) return;

    const duplicate = boards.some(
      (b) => b.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicate) {
      showToast(`A board named "${trimmed}" already exists.`, "error");
      return;
    }

    boardLockRef.current = true;
    setCreatingBoard(true);
    try {
      const board = await createBoardAction(activeGroup.id, trimmed);
      setNewBoardName("");
      setNewBoardModal(false);
      showToast(`Created board "${board.name}"`);
      router.push(`/boards/${board.id}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to create board", "error");
    } finally {
      boardLockRef.current = false;
      setCreatingBoard(false);
    }
  }

  async function handleRenameBoard(boardId: string) {
    if (!activeGroup) return;
    const trimmed = editingBoardName.trim();
    if (!trimmed) {
      setEditingBoardId(null);
      return;
    }
    setBusyBoardId(boardId);
    try {
      await renameBoardAction(activeGroup.id, boardId, trimmed);
      setEditingBoardId(null);
      showToast(`Renamed board to "${trimmed}"`);
      router.refresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to rename board", "error");
    } finally {
      setBusyBoardId(null);
    }
  }

  async function handleDeleteBoard(board: Board) {
    if (!activeGroup || busyBoardId) return;
    if (boards.length <= 1) {
      showToast("Cannot delete the last remaining board in a group.", "error");
      return;
    }
    setBusyBoardId(board.id);
    try {
      await deleteBoardAction(activeGroup.id, board.id);
      showToast(`Deleted board "${board.name}"`);
      const fallback = boards.find((b) => b.id !== board.id);
      if (board.id === activeBoardId && fallback) {
        router.push(`/boards/${fallback.id}`);
      } else {
        router.refresh();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to delete board", "error");
    } finally {
      setBusyBoardId(null);
    }
  }

  async function handleReadAll() {
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
    await markAllNotificationsReadAction();
  }

  async function handleOpenNotif(n: NotificationItem) {
    if (!n.is_read) {
      setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)));
      await markNotificationReadAction(n.id);
    }
    setNotifOpen(false);
    if (n.card_id && activeBoardId) {
      router.push(`/boards/${activeBoardId}?card=${n.card_id}`);
    }
  }

  const defaultBoardHref = boards[0] ? `/boards/${boards[0].id}` : "/";

  return (
    <div className="min-h-screen flex flex-col md:flex-row nb-canvas text-[var(--fg)]">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:sticky md:top-0 md:h-screen md:w-64 md:shrink-0 md:flex-col border-r-2 border-[var(--border)] bg-[var(--surface)]">
        <div className="p-4 border-b-2 border-[var(--border)] flex items-center gap-3">
          <div className="h-9 w-9 rounded-[var(--radius-base)] border-2 border-[var(--border)] bg-[var(--primary)] text-[var(--primary-fg)] shadow-[var(--shadow-sm)] flex items-center justify-center shrink-0">
            <Kanban className="h-4.5 w-4.5 stroke-[2.4]" />
          </div>
          <div className="min-w-0">
            <div className="font-display text-sm font-extrabold tracking-tight truncate">
              Simple Kanban
            </div>
            <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--muted)] truncate">
              Creator Studio
            </div>
          </div>
        </div>

        {/* Group Selector */}
        <div className="p-3 border-b-2 border-[var(--border)] space-y-1.5 relative">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--muted)] px-1">
            Workspace Group
          </div>
          <button
            type="button"
            onClick={() => setGroupMenuOpen((o) => !o)}
            className="nb-btn-sm w-full flex items-center justify-between bg-[var(--surface-2)] px-3 py-2 text-xs font-bold"
          >
            <span className="truncate">{activeGroup?.name ?? "No Group"}</span>
            <ChevronDown className="h-3.5 w-3.5 text-[var(--fg)] shrink-0" />
          </button>

          {groupMenuOpen && (
            <>
              <div className="fixed inset-0 z-20" onClick={() => setGroupMenuOpen(false)} />
              <div className="nb-panel absolute left-3 right-3 top-full mt-1.5 z-30 p-1.5 space-y-1">
                {groups.map((g) => {
                  const isCurrent = g.id === activeGroup?.id;
                  return (
                    <Link
                      key={g.id}
                      href={`/?group=${g.id}`}
                      onClick={() => setGroupMenuOpen(false)}
                      className={`flex items-center justify-between rounded-[var(--radius-base)] px-2.5 py-2 text-xs border-2 transition ${
                        isCurrent
                          ? "border-[var(--border)] bg-[var(--primary)] text-[var(--primary-fg)] font-bold shadow-[var(--shadow-sm)]"
                          : "border-transparent hover:border-[var(--border)] hover:bg-[var(--surface-2)] font-medium"
                      }`}
                    >
                      <span className="truncate">{g.name}</span>
                      {isCurrent && <Check className="h-3.5 w-3.5 shrink-0" />}
                    </Link>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    setGroupMenuOpen(false);
                    setNewGroupModal(true);
                  }}
                  className="w-full flex items-center gap-1.5 rounded-[var(--radius-base)] px-2.5 py-2 text-xs font-bold border-2 border-dashed border-[var(--border)] hover:bg-[var(--primary-soft)] transition mt-1"
                >
                  <Plus className="h-3.5 w-3.5" /> New Group
                </button>
              </div>
            </>
          )}
        </div>

        {/* Boards List */}
        <div className="p-3 flex-1 overflow-y-auto space-y-5">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--muted)]">
                Boards ({boards.length})
              </span>
              {activeGroup && (
                <button
                  type="button"
                  onClick={() => setNewBoardModal(true)}
                  title="New Board"
                  aria-label="Create new board"
                  className="nb-btn-sm bg-[var(--surface-2)] p-1 text-[var(--fg)]"
                >
                  <Plus className="h-3 w-3" />
                </button>
              )}
            </div>

            {boards.map((b) => {
              const active = b.id === activeBoardId && pathname.startsWith("/boards");
              if (editingBoardId === b.id) {
                return (
                  <form
                    key={b.id}
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleRenameBoard(b.id);
                    }}
                    className="flex items-center gap-1 py-1"
                  >
                    <input
                      type="text"
                      autoFocus
                      value={editingBoardName}
                      onChange={(e) => setEditingBoardName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setEditingBoardId(null);
                      }}
                      className="nb-input flex-1 min-w-0 px-2 py-1 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={busyBoardId === b.id}
                      className="nb-btn-sm p-1.5 bg-[var(--primary)] text-[var(--primary-fg)] disabled:opacity-50"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                  </form>
                );
              }
              return (
                <div
                  key={b.id}
                  className={`group flex items-center gap-1 rounded-[var(--radius-base)] px-2.5 py-2 text-xs transition ${
                    active
                      ? "border-2 border-[var(--border)] bg-[var(--primary)] text-[var(--primary-fg)] font-bold shadow-[var(--shadow-sm)]"
                      : "border-2 border-transparent text-[var(--muted)] hover:text-[var(--fg)] hover:border-[var(--border)] hover:bg-[var(--surface-2)] font-semibold"
                  }`}
                >
                  <Link
                    href={`/boards/${b.id}`}
                    prefetch={hoveredNavHref === `/boards/${b.id}` ? true : undefined}
                    onMouseEnter={() => setHoveredNavHref(`/boards/${b.id}`)}
                    className="flex items-center gap-2 flex-1 min-w-0"
                  >
                    <FolderKanban className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{b.name}</span>
                  </Link>
                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingBoardId(b.id);
                        setEditingBoardName(b.name);
                      }}
                      title="Rename board"
                      className="p-1 rounded-[4px] hover:bg-black/15"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    {boards.length > 1 && (
                      <button
                        type="button"
                        disabled={busyBoardId === b.id}
                        onClick={() => void handleDeleteBoard(b)}
                        title="Delete board"
                        className="p-1 rounded-[4px] hover:bg-black/15 disabled:opacity-40"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="space-y-1.5 pt-2 border-t-2 border-[var(--border)]">
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--muted)] px-1">
              Workspace
            </div>
            <Link
              href={`/calendar${activeGroup ? `?group=${activeGroup.id}` : ""}`}
              prefetch={
                hoveredNavHref === `/calendar${activeGroup ? `?group=${activeGroup.id}` : ""}`
                  ? true
                  : undefined
              }
              onMouseEnter={() =>
                setHoveredNavHref(`/calendar${activeGroup ? `?group=${activeGroup.id}` : ""}`)
              }
              className={`flex items-center gap-2 rounded-[var(--radius-base)] px-2.5 py-2 text-xs transition ${
                pathname.startsWith("/calendar")
                  ? "border-2 border-[var(--border)] bg-[var(--primary)] text-[var(--primary-fg)] font-bold shadow-[var(--shadow-sm)]"
                  : "border-2 border-transparent text-[var(--muted)] hover:text-[var(--fg)] hover:border-[var(--border)] hover:bg-[var(--surface-2)] font-semibold"
              }`}
            >
              <Calendar className="h-3.5 w-3.5 shrink-0" />
              <span>Group Calendar</span>
            </Link>
            <Link
              href={`/archive${activeGroup ? `?group=${activeGroup.id}` : ""}`}
              prefetch={
                hoveredNavHref === `/archive${activeGroup ? `?group=${activeGroup.id}` : ""}`
                  ? true
                  : undefined
              }
              onMouseEnter={() =>
                setHoveredNavHref(`/archive${activeGroup ? `?group=${activeGroup.id}` : ""}`)
              }
              className={`flex items-center gap-2 rounded-[var(--radius-base)] px-2.5 py-2 text-xs transition ${
                pathname.startsWith("/archive")
                  ? "border-2 border-[var(--border)] bg-[var(--primary)] text-[var(--primary-fg)] font-bold shadow-[var(--shadow-sm)]"
                  : "border-2 border-transparent text-[var(--muted)] hover:text-[var(--fg)] hover:border-[var(--border)] hover:bg-[var(--surface-2)] font-semibold"
              }`}
            >
              <Archive className="h-3.5 w-3.5 shrink-0" />
              <span>Archived Tickets</span>
            </Link>
            <Link
              href={`/settings${activeGroup ? `?group=${activeGroup.id}` : ""}`}
              prefetch={
                hoveredNavHref === `/settings${activeGroup ? `?group=${activeGroup.id}` : ""}`
                  ? true
                  : undefined
              }
              onMouseEnter={() =>
                setHoveredNavHref(`/settings${activeGroup ? `?group=${activeGroup.id}` : ""}`)
              }
              className={`flex items-center gap-2 rounded-[var(--radius-base)] px-2.5 py-2 text-xs transition ${
                pathname.startsWith("/settings")
                  ? "border-2 border-[var(--border)] bg-[var(--primary)] text-[var(--primary-fg)] font-bold shadow-[var(--shadow-sm)]"
                  : "border-2 border-transparent text-[var(--muted)] hover:text-[var(--fg)] hover:border-[var(--border)] hover:bg-[var(--surface-2)] font-semibold"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span>AI / MCP &amp; Settings</span>
            </Link>
          </div>
        </div>

        {/* User Footer */}
        <div className="p-3 border-t-2 border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              style={{
                backgroundColor: userAccentColor,
                color: getContrastTextColor(userAccentColor),
              }}
              className="h-8 w-8 rounded-[var(--radius-base)] border-2 border-[var(--border)] shadow-[var(--shadow-sm)] flex items-center justify-center text-xs font-extrabold shrink-0"
            >
              {getInitials(profile.display_name)}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-extrabold truncate">{profile.display_name}</div>
              <div className="text-[10px] font-medium text-[var(--muted)] truncate">
                {profile.email}
              </div>
            </div>
          </div>
          <SignOutButton
            iconOnly
            className="nb-btn-sm p-1.5 bg-[var(--surface)] text-[var(--fg)] disabled:opacity-50"
          />
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar (Mobile + Desktop) */}
        <header className="sticky top-0 z-20 h-14 px-3 sm:px-5 border-b-2 border-[var(--border)] bg-[var(--surface)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0 md:hidden">
            <div className="h-8 w-8 rounded-[var(--radius-base)] border-2 border-[var(--border)] bg-[var(--primary)] text-[var(--primary-fg)] shadow-[var(--shadow-sm)] flex items-center justify-center shrink-0">
              <Kanban className="h-4 w-4 stroke-[2.4]" />
            </div>
            <div className="min-w-0">
              <div className="font-display text-xs font-extrabold truncate">
                {activeGroup?.name ?? "Simple Kanban"}
              </div>
              <div className="text-[11px] font-semibold text-[var(--muted)] truncate">
                {boards.find((b) => b.id === activeBoardId)?.name ?? "Workspace"}
              </div>
            </div>
          </div>

          <div className="hidden md:flex items-center gap-2 text-xs">
            <span className="nb-badge bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-extrabold">
              {activeGroup?.name}
            </span>
            {activeBoardId && (
              <>
                <span className="font-mono font-bold text-[var(--muted)]">/</span>
                <span className="font-display text-sm font-extrabold tracking-tight">
                  {boards.find((b) => b.id === activeBoardId)?.name}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 relative">
            {/* Mobile group switcher shortcut */}
            {groups.length > 1 && (
              <select
                aria-label="Switch group"
                value={activeGroup?.id ?? ""}
                onChange={(e) => router.push(`/?group=${e.target.value}`)}
                className="md:hidden nb-input px-2 py-1 text-xs font-bold max-w-[104px]"
              >
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            )}

            <DayNightToggleButton />
            <ThemeHeaderMenu />

            <button
              type="button"
              onClick={() => setNotifOpen((o) => !o)}
              className="nb-btn-sm relative p-1.5 bg-[var(--surface-2)] text-[var(--fg)]"
              aria-label="Notifications"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 h-4.5 min-w-[18px] px-1 rounded-[4px] border-2 border-[var(--border)] bg-[var(--danger)] text-black text-[10px] font-extrabold font-mono flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>

            <SignOutButton />

            {notifOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setNotifOpen(false)} />
                <div className="nb-panel absolute right-0 top-12 w-80 max-w-[90vw] p-3 space-y-2.5 z-40">
                  <div className="flex items-center justify-between pb-2 border-b-2 border-[var(--border)]">
                    <span className="text-xs font-extrabold uppercase tracking-wider">
                      Notifications
                    </span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={handleReadAll}
                        className="text-xs font-bold text-[var(--primary)] hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="max-h-72 overflow-y-auto space-y-2">
                    {notifications.length === 0 ? (
                      <div className="text-xs font-medium text-[var(--muted)] py-6 text-center">
                        All caught up!
                      </div>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => handleOpenNotif(n)}
                          className={`w-full text-left rounded-[var(--radius-base)] p-2.5 text-xs border-2 border-[var(--border)] transition ${
                            n.is_read
                              ? "bg-[var(--surface-2)] text-[var(--muted)] opacity-80"
                              : "bg-[var(--surface)] border-l-[5px] border-l-[var(--primary)] shadow-[var(--shadow-sm)]"
                          }`}
                        >
                          <div className="font-extrabold text-[var(--fg)]">{n.title}</div>
                          <div className="mt-0.5 whitespace-pre-line line-clamp-3">{n.body}</div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        </header>

        {/* Page Content */}
        <main className="flex-1 min-w-0 pb-24 md:pb-8">{children}</main>

        {/* Mobile Bottom Navigation */}
        <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t-2 border-[var(--border)] bg-[var(--surface)] pb-safe">
          <div className="grid grid-cols-5 h-15 items-center px-1">
            <Link
              href={defaultBoardHref}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 rounded-[var(--radius-base)] text-[10px] font-bold ${
                pathname.startsWith("/boards") || pathname === "/"
                  ? "text-[var(--primary)]"
                  : "text-[var(--muted)]"
              }`}
            >
              <Kanban className="h-4 w-4" />
              <span>Board</span>
            </Link>
            <Link
              href={`/calendar${activeGroup ? `?group=${activeGroup.id}` : ""}`}
              prefetch={
                hoveredNavHref === `/calendar${activeGroup ? `?group=${activeGroup.id}` : ""}`
                  ? true
                  : undefined
              }
              onMouseEnter={() =>
                setHoveredNavHref(`/calendar${activeGroup ? `?group=${activeGroup.id}` : ""}`)
              }
              className={`flex flex-col items-center justify-center gap-0.5 py-1 rounded-[var(--radius-base)] text-[10px] font-bold ${
                pathname.startsWith("/calendar")
                  ? "text-[var(--primary)]"
                  : "text-[var(--muted)]"
              }`}
            >
              <Calendar className="h-4 w-4" />
              <span>Calendar</span>
            </Link>
            {onQuickCreateCard ? (
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={onQuickCreateCard}
                  className="nb-btn-sm flex items-center justify-center gap-1 bg-[var(--primary)] text-[var(--primary-fg)] px-3 py-2 text-[11px]"
                >
                  <Plus className="h-4 w-4 stroke-[2.5]" />
                  <span>New</span>
                </button>
              </div>
            ) : (
              <Link
                href={defaultBoardHref}
                prefetch={hoveredNavHref === defaultBoardHref ? true : undefined}
                onMouseEnter={() => setHoveredNavHref(defaultBoardHref)}
                className="flex flex-col items-center justify-center gap-0.5 py-1 rounded-[var(--radius-base)] text-[10px] font-bold text-[var(--muted)]"
              >
                <Plus className="h-4 w-4" />
                <span>Boards</span>
              </Link>
            )}
            <Link
              href={`/archive${activeGroup ? `?group=${activeGroup.id}` : ""}`}
              prefetch={
                hoveredNavHref === `/archive${activeGroup ? `?group=${activeGroup.id}` : ""}`
                  ? true
                  : undefined
              }
              onMouseEnter={() =>
                setHoveredNavHref(`/archive${activeGroup ? `?group=${activeGroup.id}` : ""}`)
              }
              className={`flex flex-col items-center justify-center gap-0.5 py-1 rounded-[var(--radius-base)] text-[10px] font-bold ${
                pathname.startsWith("/archive")
                  ? "text-[var(--primary)]"
                  : "text-[var(--muted)]"
              }`}
            >
              <Archive className="h-4 w-4" />
              <span>Archive</span>
            </Link>
            <Link
              href={`/settings${activeGroup ? `?group=${activeGroup.id}` : ""}`}
              prefetch={
                hoveredNavHref === `/settings${activeGroup ? `?group=${activeGroup.id}` : ""}`
                  ? true
                  : undefined
              }
              onMouseEnter={() =>
                setHoveredNavHref(`/settings${activeGroup ? `?group=${activeGroup.id}` : ""}`)
              }
              className={`flex flex-col items-center justify-center gap-0.5 py-1 rounded-[var(--radius-base)] text-[10px] font-bold ${
                pathname.startsWith("/settings")
                  ? "text-[var(--primary)]"
                  : "text-[var(--muted)]"
              }`}
            >
              <Settings className="h-4 w-4" />
              <span>Settings</span>
            </Link>
          </div>
        </nav>
      </div>

      {/* Create Group Modal */}
      {newGroupModal && (
        <div
          className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
          onClick={() => !creatingGroup && setNewGroupModal(false)}
        >
          <form
            onSubmit={handleCreateGroup}
            onClick={(e) => e.stopPropagation()}
            className="nb-panel w-full max-w-sm overflow-hidden"
          >
            <div className="px-4 py-3 border-b-2 border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-between">
              <h2 className="font-display text-base font-extrabold">Create New Group</h2>
              <button
                type="button"
                disabled={creatingGroup}
                onClick={() => setNewGroupModal(false)}
                className="nb-btn-sm p-1 bg-[var(--surface)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4 space-y-4">
              <input
                type="text"
                required
                autoFocus
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                placeholder="e.g., Second Channel Studio"
                className="nb-input w-full px-3 py-2.5 text-sm"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={creatingGroup}
                  onClick={() => setNewGroupModal(false)}
                  className="nb-btn-sm px-3 py-1.5 bg-[var(--surface-2)] text-xs disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingGroup}
                  className="nb-btn-sm px-4 py-1.5 bg-[var(--primary)] text-[var(--primary-fg)] text-xs disabled:opacity-60"
                >
                  {creatingGroup ? "Creating..." : "Create Group"}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Create Board Modal */}
      {newBoardModal && (
        <div
          className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
          onClick={() => !creatingBoard && setNewBoardModal(false)}
        >
          <form
            onSubmit={handleCreateBoard}
            onClick={(e) => e.stopPropagation()}
            className="nb-panel w-full max-w-sm overflow-hidden"
          >
            <div className="px-4 py-3 border-b-2 border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-between">
              <h2 className="font-display text-base font-extrabold">Create New Board</h2>
              <button
                type="button"
                disabled={creatingBoard}
                onClick={() => setNewBoardModal(false)}
                className="nb-btn-sm p-1 bg-[var(--surface)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4 space-y-4">
              <p className="text-xs font-medium text-[var(--muted)]">
                Starts empty with zero columns so you or your AI agent can customize it.
              </p>
              <input
                type="text"
                required
                autoFocus
                value={newBoardName}
                onChange={(e) => setNewBoardName(e.target.value)}
                placeholder="e.g., Sponsor Pipeline"
                className="nb-input w-full px-3 py-2.5 text-sm"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={creatingBoard}
                  onClick={() => setNewBoardModal(false)}
                  className="nb-btn-sm px-3 py-1.5 bg-[var(--surface-2)] text-xs disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingBoard}
                  className="nb-btn-sm px-4 py-1.5 bg-[var(--primary)] text-[var(--primary-fg)] text-xs disabled:opacity-60"
                >
                  {creatingBoard ? "Creating..." : "Create Board"}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
