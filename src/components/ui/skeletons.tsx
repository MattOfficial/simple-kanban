import React from "react";

function ShellSkeleton({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-[var(--bg)] text-[var(--fg)]">
      {/* Desktop Sidebar Skeleton */}
      <aside className="hidden md:flex md:w-64 md:shrink-0 md:flex-col border-r border-[var(--border)] bg-[var(--surface)] p-4 space-y-5">
        <div className="flex items-center gap-2.5 pb-3 border-b border-[var(--border)]">
          <div className="h-8 w-8 rounded-lg bg-[var(--surface-2)] animate-pulse" />
          <div className="space-y-1.5 flex-1">
            <div className="h-3 w-24 rounded bg-[var(--surface-2)] animate-pulse" />
            <div className="h-2.5 w-16 rounded bg-[var(--surface-2)] animate-pulse" />
          </div>
        </div>
        <div className="h-9 rounded-xl bg-[var(--surface-2)] animate-pulse" />
        <div className="space-y-2">
          <div className="h-3 w-16 rounded bg-[var(--surface-2)] animate-pulse" />
          <div className="h-8 rounded-xl bg-[var(--surface-2)] animate-pulse" />
          <div className="h-8 rounded-xl bg-[var(--surface-2)] animate-pulse" />
          <div className="h-8 rounded-xl bg-[var(--surface-2)] animate-pulse" />
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Loading Bar & Header Skeleton */}
        <header className="h-14 px-4 border-b border-[var(--border)] bg-[var(--surface)] flex items-center justify-between">
          <div className="h-3.5 w-40 rounded bg-[var(--surface-2)] animate-pulse" />
          <div className="h-8 w-8 rounded-xl bg-[var(--surface-2)] animate-pulse" />
        </header>
        <main className="flex-1 p-3 sm:p-5">{children}</main>
      </div>
    </div>
  );
}

export function BoardPageSkeleton() {
  return (
    <ShellSkeleton>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="h-9 w-56 rounded-xl bg-[var(--surface)] border border-[var(--border)] animate-pulse" />
          <div className="h-9 w-28 rounded-xl bg-[var(--surface)] border border-[var(--border)] animate-pulse" />
        </div>
        <div className="h-20 rounded-2xl bg-[var(--surface)] border border-[var(--border)] animate-pulse" />

        {/* Mobile Pill Bar + Cards Skeleton */}
        <div className="md:hidden space-y-3">
          <div className="flex gap-2">
            <div className="h-8 w-24 rounded-full bg-[var(--surface)] animate-pulse" />
            <div className="h-8 w-24 rounded-full bg-[var(--surface)] animate-pulse" />
            <div className="h-8 w-24 rounded-full bg-[var(--surface)] animate-pulse" />
          </div>
          <div className="h-32 rounded-xl bg-[var(--surface)] border border-[var(--border)] animate-pulse" />
          <div className="h-32 rounded-xl bg-[var(--surface)] border border-[var(--border)] animate-pulse" />
        </div>

        {/* Desktop Kanban Columns Skeleton */}
        <div className="hidden md:flex gap-3.5 overflow-hidden">
          {[0, 1, 2].map((col) => (
            <div
              key={col}
              className="w-76 shrink-0 rounded-2xl border border-[var(--border)] bg-[var(--surface-2)]/70 p-3 space-y-2.5"
            >
              <div className="h-5 w-28 rounded bg-[var(--surface)] animate-pulse" />
              <div className="h-28 rounded-xl bg-[var(--surface)] animate-pulse" />
              <div className="h-24 rounded-xl bg-[var(--surface)] animate-pulse" />
            </div>
          ))}
        </div>
      </div>
    </ShellSkeleton>
  );
}

export function CalendarPageSkeleton() {
  return (
    <ShellSkeleton>
      <div className="space-y-4">
        <div className="h-10 w-64 rounded-xl bg-[var(--surface)] animate-pulse" />
        <div className="h-14 rounded-2xl bg-[var(--surface)] border border-[var(--border)] animate-pulse" />
        <div className="grid grid-cols-1 md:grid-cols-[1fr_280px] gap-4">
          <div className="h-[520px] rounded-2xl bg-[var(--surface)] border border-[var(--border)] animate-pulse" />
          <div className="h-[360px] rounded-2xl bg-[var(--surface)] border border-[var(--border)] animate-pulse" />
        </div>
      </div>
    </ShellSkeleton>
  );
}

export function SettingsPageSkeleton() {
  return (
    <ShellSkeleton>
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="h-10 w-64 rounded-xl bg-[var(--surface)] animate-pulse" />
        <div className="h-56 rounded-2xl bg-[var(--surface)] border border-[var(--border)] animate-pulse" />
        <div className="h-48 rounded-2xl bg-[var(--surface)] border border-[var(--border)] animate-pulse" />
      </div>
    </ShellSkeleton>
  );
}

export function ArchivePageSkeleton() {
  return (
    <ShellSkeleton>
      <div className="space-y-4">
        <div className="h-10 w-64 rounded-xl bg-[var(--surface)] animate-pulse" />
        <div className="h-20 rounded-2xl bg-[var(--surface)] border border-[var(--border)] animate-pulse" />
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {[0, 1, 2, 3, 4, 5].map((idx) => (
            <div
              key={idx}
              className="h-44 rounded-2xl bg-[var(--surface)] border border-[var(--border)] animate-pulse"
            />
          ))}
        </div>
      </div>
    </ShellSkeleton>
  );
}
