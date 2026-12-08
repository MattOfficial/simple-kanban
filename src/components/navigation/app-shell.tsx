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
import { ThemeHeaderMenu } from "@/components/theme/theme-switcher";
import { useToast } from "@/components/ui/toast";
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
    <div className="min-h-screen flex flex-col md:flex-row bg-[var(--bg)] text-[var(--fg)]">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:sticky md:top-0 md:h-screen md:w-64 md:shrink-0 md:flex-col border-r border-[var(--border)] bg-[var(--surface)]">
        <div className="p-4 border-b border-[var(--border)] flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-[var(--primary)] text-[var(--primary-fg)] flex items-center justify-center shrink-0">
            <Kanban className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold truncate">Simple Kanban</div>
            <div className="text-xs text-[var(--muted)] truncate">Creator Studio</div>
          </div>
        </div>

        {/* Group Selector */}
        <div className="p-3 border-b border-[var(--border)] space-y-1.5 relative">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)] px-1">
            Group
          </div>
          <button
            type="button"
            onClick={() => setGroupMenuOpen((o) => !o)}
            className="w-full flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs font-semibold hover:border-[var(--primary)] transition"
          >
            <span className="truncate">{activeGroup?.name ?? "No Group"}</span>
            <ChevronDown className="h-3.5 w-3.5 text-[var(--muted)] shrink-0" />
          </button>

          {groupMenuOpen && (
            <div className="absolute left-3 right-3 top-full mt-1 z-30 rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-xl p-1.5 space-y-1">
              {groups.map((g) => (
                <Link
                  key={g.id}
                  href={`/?group=${g.id}`}
                  onClick={() => setGroupMenuOpen(false)}
                  className={`flex items-center justify-between rounded-lg px-2.5 py-2 text-xs ${
                    g.id === activeGroup?.id
                      ? "bg-[var(--primary)] text-[var(--primary-fg)] font-semibold"
                      : "hover:bg-[var(--surface-2)]"
                  }`}
                >
                  <span className="truncate">{g.name}</span>
                  {g.id === activeGroup?.id && <Check className="h-3.5 w-3.5" />}
                </Link>
              ))}
              <button
                type="button"
                onClick={() => {
                  setGroupMenuOpen(false);
                  setNewGroupModal(true);
                }}
                className="w-full flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs text-[var(--primary)] hover:bg-[var(--surface-2)] font-medium"
              >
                <Plus className="h-3.5 w-3.5" /> New Group
              </button>
            </div>
          )}
        </div>

        {/* Boards List */}
        <div className="p-3 flex-1 overflow-y-auto space-y-5">
          <div className="space-y-1">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                Boards
              </span>
              {activeGroup && (
                <button
                  type="button"
                  onClick={() => setNewBoardModal(true)}
                  title="New Board"
                  className="text-[var(--muted)] hover:text-[var(--fg)] p-0.5 rounded"
                >
                  <Plus className="h-3.5 w-3.5" />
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
                    className="flex items-center gap-1 px-1 py-1"
                  >
                    <input
                      type="text"
                      autoFocus
                      value={editingBoardName}
                      onChange={(e) => setEditingBoardName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setEditingBoardId(null);
                      }}
                      className="flex-1 min-w-0 rounded-lg border border-[var(--primary)] bg-[var(--surface-2)] px-2 py-1 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={busyBoardId === b.id}
                      className="p-1 rounded bg-[var(--primary)] text-[var(--primary-fg)] disabled:opacity-50"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                  </form>
                );
              }
              return (
                <div
                  key={b.id}
                  className={`group flex items-center gap-1 rounded-xl px-2.5 py-2 text-xs font-medium transition ${
                    active
                      ? "bg-[var(--primary)] text-[var(--primary-fg)]"
                      : "text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-2)]"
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
                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingBoardId(b.id);
                        setEditingBoardName(b.name);
                      }}
                      title="Rename board"
                      className="p-1 rounded hover:bg-black/15"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    {boards.length > 1 && (
                      <button
                        type="button"
                        disabled={busyBoardId === b.id}
                        onClick={() => void handleDeleteBoard(b)}
                        title="Delete board"
                        className="p-1 rounded hover:bg-black/15 disabled:opacity-40"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)] px-1">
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
              className={`flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium transition ${
                pathname.startsWith("/calendar")
                  ? "bg-[var(--primary)] text-[var(--primary-fg)]"
                  : "text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-2)]"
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
              className={`flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium transition ${
                pathname.startsWith("/archive")
                  ? "bg-[var(--primary)] text-[var(--primary-fg)]"
                  : "text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-2)]"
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
              className={`flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium transition ${
                pathname.startsWith("/settings")
                  ? "bg-[var(--primary)] text-[var(--primary-fg)]"
                  : "text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-2)]"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span>AI / MCP &amp; Settings</span>
            </Link>
          </div>
        </div>

        {/* User Footer */}
        <div className="p-3 border-t border-[var(--border)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="h-8 w-8 rounded-full bg-[var(--surface-2)] border border-[var(--border)] flex items-center justify-center text-xs font-semibold shrink-0">
              {getInitials(profile.display_name)}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate">{profile.display_name}</div>
              <div className="text-[11px] text-[var(--muted)] truncate">{profile.email}</div>
            </div>
          </div>
          <SignOutButton
            iconOnly
            className="p-1.5 rounded-lg text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-2)] disabled:opacity-50"
          />
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar (Mobile + Desktop) */}
        <header className="sticky top-0 z-20 h-14 px-3 sm:px-5 border-b border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 md:hidden">
            <div className="h-7 w-7 rounded-lg bg-[var(--primary)] text-[var(--primary-fg)] flex items-center justify-center shrink-0">
              <Kanban className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate">
                {activeGroup?.name ?? "Simple Kanban"}
              </div>
              <div className="text-[11px] text-[var(--muted)] truncate">
                {boards.find((b) => b.id === activeBoardId)?.name ?? "Workspace"}
              </div>
            </div>
          </div>

          <div className="hidden md:flex items-center gap-2 text-xs text-[var(--muted)]">
            <span className="font-medium text-[var(--fg)]">{activeGroup?.name}</span>
            {activeBoardId && (
              <>
                <span>/</span>
                <span>{boards.find((b) => b.id === activeBoardId)?.name}</span>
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
                className="md:hidden rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 text-xs max-w-[110px]"
              >
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            )}

            <ThemeHeaderMenu />

            <button
              type="button"
              onClick={() => setNotifOpen((o) => !o)}
              className="relative p-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] hover:border-[var(--primary)] transition"
              aria-label="Notifications"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 h-4 min-w-[16px] px-1 rounded-full bg-[var(--danger)] text-white text-[10px] font-bold flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>

            <SignOutButton />

            {notifOpen && (
              <div className="absolute right-0 top-12 w-80 max-w-[90vw] rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl p-3 space-y-2 z-40">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">Notifications</span>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={handleReadAll}
                      className="text-xs text-[var(--primary)] hover:underline"
                    >
                      Mark all read
                    </button>
                  )}
                </div>
                <div className="max-h-72 overflow-y-auto space-y-1.5">
                  {notifications.length === 0 ? (
                    <div className="text-xs text-[var(--muted)] py-6 text-center">
                      All caught up!
                    </div>
                  ) : (
                    notifications.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => handleOpenNotif(n)}
                        className={`w-full text-left rounded-xl p-2.5 text-xs border transition ${
                          n.is_read
                            ? "border-transparent bg-[var(--surface-2)]/50 text-[var(--muted)]"
                            : "border-[var(--primary)]/40 bg-[var(--surface-2)]"
                        }`}
                      >
                        <div className="font-semibold text-[var(--fg)]">{n.title}</div>
                        <div className="mt-0.5 whitespace-pre-line line-clamp-3">{n.body}</div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </header>

        {/* Page Content */}
        <main className="flex-1 min-w-0 pb-20 md:pb-6">{children}</main>

        {/* Mobile Bottom Navigation */}
        <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur pb-safe">
          <div className="grid grid-cols-5 h-14">
            <Link
              href={defaultBoardHref}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] sm:text-[11px] font-medium ${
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
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] sm:text-[11px] font-medium ${
                pathname.startsWith("/calendar")
                  ? "text-[var(--primary)]"
                  : "text-[var(--muted)]"
              }`}
            >
              <Calendar className="h-4 w-4" />
              <span>Calendar</span>
            </Link>
            {onQuickCreateCard ? (
              <button
                type="button"
                onClick={onQuickCreateCard}
                className="flex flex-col items-center justify-center gap-0.5 text-[10px] sm:text-[11px] font-medium text-[var(--primary)]"
              >
                <Plus className="h-4 w-4" />
                <span>New</span>
              </button>
            ) : (
              <Link
                href={defaultBoardHref}
                prefetch={hoveredNavHref === defaultBoardHref ? true : undefined}
                onMouseEnter={() => setHoveredNavHref(defaultBoardHref)}
                className="flex flex-col items-center justify-center gap-0.5 text-[10px] sm:text-[11px] font-medium text-[var(--muted)]"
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
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] sm:text-[11px] font-medium ${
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
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] sm:text-[11px] font-medium ${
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
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateGroup}
            className="w-full max-w-sm rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4"
          >
            <h2 className="text-base font-semibold">Create New Group</h2>
            <input
              type="text"
              required
              autoFocus
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="e.g., Second Channel Studio"
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={creatingGroup}
                onClick={() => setNewGroupModal(false)}
                className="px-3 py-1.5 rounded-xl border border-[var(--border)] text-xs disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingGroup}
                className="px-4 py-1.5 rounded-xl bg-[var(--primary)] text-[var(--primary-fg)] text-xs font-semibold disabled:opacity-60"
              >
                {creatingGroup ? "Creating..." : "Create"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create Board Modal */}
      {newBoardModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateBoard}
            className="w-full max-w-sm rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4"
          >
            <h2 className="text-base font-semibold">Create New Board</h2>
            <p className="text-xs text-[var(--muted)]">
              Starts empty with zero columns so you or your AI agent can customize it.
            </p>
            <input
              type="text"
              required
              autoFocus
              value={newBoardName}
              onChange={(e) => setNewBoardName(e.target.value)}
              placeholder="e.g., Sponsor Pipeline"
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={creatingBoard}
                onClick={() => setNewBoardModal(false)}
                className="px-3 py-1.5 rounded-xl border border-[var(--border)] text-xs disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingBoard}
                className="px-4 py-1.5 rounded-xl bg-[var(--primary)] text-[var(--primary-fg)] text-xs font-semibold disabled:opacity-60"
              >
                {creatingBoard ? "Creating..." : "Create"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
