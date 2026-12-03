"use client";

import React, { useState, useSyncExternalStore } from "react";
import { Check, Monitor, Moon, Palette, Sun } from "lucide-react";
import {
  THEME_CHANGE_EVENT,
  THEME_PRESETS,
  THEME_STORAGE_KEY,
  applyThemeId,
  getStoredThemeId,
} from "@/lib/themes";

function subscribeTheme(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  const handleStorage = (e: StorageEvent) => {
    if (!e.key || e.key === THEME_STORAGE_KEY) {
      onStoreChange();
    }
  };
  window.addEventListener(THEME_CHANGE_EVENT, onStoreChange);
  window.addEventListener("storage", handleStorage);
  return () => {
    window.removeEventListener(THEME_CHANGE_EVENT, onStoreChange);
    window.removeEventListener("storage", handleStorage);
  };
}

export function useAppTheme() {
  const themeId = useSyncExternalStore(subscribeTheme, getStoredThemeId, () => "system");
  return {
    themeId,
    setTheme: (nextId: string) => applyThemeId(nextId),
  };
}

export function ThemeHeaderMenu() {
  const { themeId, setTheme } = useAppTheme();
  const [open, setOpen] = useState(false);

  const darkThemes = THEME_PRESETS.filter((t) => t.mode === "dark");
  const lightThemes = THEME_PRESETS.filter((t) => t.mode === "light");

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        title="Switch color theme"
        aria-label="Switch color theme"
        className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-2 sm:px-2.5 sm:py-2 text-xs font-medium hover:border-[var(--primary)] transition"
      >
        <Palette className="h-4 w-4 text-[var(--primary)]" />
        <span className="hidden lg:inline">
          {themeId === "system"
            ? "Auto Theme"
            : THEME_PRESETS.find((t) => t.id === themeId)?.name ?? "Theme"}
        </span>
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-11 w-72 max-w-[90vw] max-h-[75vh] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl p-3 space-y-3 z-40">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">Color Theme</span>
              <button
                type="button"
                onClick={() => {
                  setTheme("system");
                  setOpen(false);
                }}
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium border transition ${
                  themeId === "system"
                    ? "bg-[var(--primary)] text-[var(--primary-fg)] border-[var(--primary)]"
                    : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--fg)]"
                }`}
              >
                <Monitor className="h-3 w-3" />
                System
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                <Moon className="h-3 w-3" /> Dark Themes
              </div>
              <div className="space-y-1">
                {darkThemes.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setTheme(t.id);
                      setOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-xs transition ${
                      themeId === t.id
                        ? "bg-[var(--primary-soft)] text-[var(--fg)] font-semibold border border-[var(--primary)]/50"
                        : "hover:bg-[var(--surface-2)]"
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="flex items-center -space-x-1 shrink-0">
                        {t.swatches.map((hex, i) => (
                          <span
                            key={i}
                            className="h-3.5 w-3.5 rounded-full border border-white/25"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </span>
                      <span className="truncate">{t.name}</span>
                    </span>
                    {themeId === t.id && <Check className="h-3.5 w-3.5 text-[var(--primary)] shrink-0" />}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5 pt-2 border-t border-[var(--border)]">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                <Sun className="h-3 w-3" /> Light Themes
              </div>
              <div className="space-y-1">
                {lightThemes.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setTheme(t.id);
                      setOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-xs transition ${
                      themeId === t.id
                        ? "bg-[var(--primary-soft)] text-[var(--fg)] font-semibold border border-[var(--primary)]/50"
                        : "hover:bg-[var(--surface-2)]"
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="flex items-center -space-x-1 shrink-0">
                        {t.swatches.map((hex, i) => (
                          <span
                            key={i}
                            className="h-3.5 w-3.5 rounded-full border border-black/15"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </span>
                      <span className="truncate">{t.name}</span>
                    </span>
                    {themeId === t.id && <Check className="h-3.5 w-3.5 text-[var(--primary)] shrink-0" />}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export function ThemeGallery() {
  const { themeId, setTheme } = useAppTheme();
  const darkThemes = THEME_PRESETS.filter((t) => t.mode === "dark");
  const lightThemes = THEME_PRESETS.filter((t) => t.mode === "light");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-[var(--muted)]">
          Saved per browser and applied immediately with zero flash.
        </div>
        <button
          type="button"
          onClick={() => setTheme("system")}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium border transition ${
            themeId === "system"
              ? "bg-[var(--primary)] text-[var(--primary-fg)] border-[var(--primary)] font-semibold"
              : "border-[var(--border)] bg-[var(--surface-2)] hover:border-[var(--primary)]"
          }`}
        >
          <Monitor className="h-3.5 w-3.5" />
          Auto (Follow OS)
        </button>
      </div>

      {[
        { title: "Dark Themes", icon: Moon, items: darkThemes },
        { title: "Light Themes", icon: Sun, items: lightThemes },
      ].map((group) => {
        const Icon = group.icon;
        return (
          <div key={group.title} className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--muted)]">
              <Icon className="h-3.5 w-3.5" />
              {group.title}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {group.items.map((t) => {
                const active = themeId === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTheme(t.id)}
                    className={`text-left rounded-xl border p-3 transition flex items-start justify-between gap-2 ${
                      active
                        ? "border-[var(--primary)] bg-[var(--primary-soft)] ring-1 ring-[var(--primary)]/50"
                        : "border-[var(--border)] bg-[var(--surface-2)] hover:border-[var(--primary)]/60"
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="flex items-center -space-x-1 shrink-0">
                          {t.swatches.map((hex, i) => (
                            <span
                              key={i}
                              className="h-4 w-4 rounded-full border border-white/25 shadow-sm"
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </span>
                        <span className="text-xs font-semibold truncate">{t.name}</span>
                      </div>
                      <p className="text-[11px] text-[var(--muted)] truncate">{t.description}</p>
                    </div>
                    {active && <Check className="h-4 w-4 text-[var(--primary)] shrink-0 mt-0.5" />}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
