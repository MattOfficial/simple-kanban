"use client";

import React, { useState, useSyncExternalStore } from "react";
import { Check, Monitor, Moon, Palette, Sun } from "lucide-react";
import {
  THEME_CHANGE_EVENT,
  THEME_PRESETS,
  THEME_STORAGE_KEY,
  applyThemeId,
  getEffectiveThemeMode,
  getStoredThemeId,
  toggleDayNightTheme,
  type ThemeMode,
} from "@/lib/themes";

function subscribeTheme(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  const handleStorage = (e: StorageEvent) => {
    if (!e.key || e.key === THEME_STORAGE_KEY) {
      onStoreChange();
    }
  };
  const mq = window.matchMedia?.("(prefers-color-scheme: light)");
  window.addEventListener(THEME_CHANGE_EVENT, onStoreChange);
  window.addEventListener("storage", handleStorage);
  mq?.addEventListener?.("change", onStoreChange);
  return () => {
    window.removeEventListener(THEME_CHANGE_EVENT, onStoreChange);
    window.removeEventListener("storage", handleStorage);
    mq?.removeEventListener?.("change", onStoreChange);
  };
}

function getEffectiveModeSnapshot(): ThemeMode {
  return getEffectiveThemeMode(getStoredThemeId());
}

export function useAppTheme() {
  const themeId = useSyncExternalStore(subscribeTheme, getStoredThemeId, () => "system");
  const effectiveMode = useSyncExternalStore<ThemeMode | null>(
    subscribeTheme,
    getEffectiveModeSnapshot,
    () => null
  );
  return {
    themeId,
    effectiveMode,
    setTheme: (nextId: string) => applyThemeId(nextId),
    toggleDayNight: () => toggleDayNightTheme(getStoredThemeId()),
  };
}

export function DayNightToggleButton({ compact = false }: { compact?: boolean }) {
  const { effectiveMode, toggleDayNight } = useAppTheme();
  const isLight = effectiveMode === "light";

  return (
    <button
      type="button"
      onClick={() => toggleDayNight()}
      title={isLight ? "Switch to Night mode" : "Switch to Day mode"}
      aria-label={isLight ? "Switch to Night mode" : "Switch to Day mode"}
      className="nb-btn-sm inline-flex items-center gap-1.5 bg-[var(--surface-2)] text-[var(--fg)] px-2.5 py-1.5 text-xs"
    >
      {effectiveMode === null ? (
        <Sun className="h-3.5 w-3.5 text-[var(--primary)]" />
      ) : isLight ? (
        <Moon className="h-3.5 w-3.5 text-[var(--primary)]" />
      ) : (
        <Sun className="h-3.5 w-3.5 text-[var(--warning)]" />
      )}
      {!compact && (
        <span className="hidden xl:inline font-bold">
          {effectiveMode === null ? "Mode" : isLight ? "Night" : "Day"}
        </span>
      )}
    </button>
  );
}

export function ThemeHeaderMenu() {
  const { themeId, setTheme } = useAppTheme();
  const [open, setOpen] = useState(false);

  const darkThemes = THEME_PRESETS.filter((t) => t.mode === "dark");
  const lightThemes = THEME_PRESETS.filter((t) => t.mode === "light");
  const activePreset = THEME_PRESETS.find((t) => t.id === themeId);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        title="Switch color theme"
        aria-label="Switch color theme"
        className="nb-btn-sm inline-flex items-center gap-1.5 bg-[var(--surface-2)] text-[var(--fg)] px-2.5 py-1.5 text-xs"
      >
        {activePreset ? (
          <span
            className="h-3.5 w-3.5 rounded-[3px] border-2 border-[var(--border)] shrink-0"
            style={{ backgroundColor: activePreset.preview.primary }}
          />
        ) : (
          <Palette className="h-3.5 w-3.5 text-[var(--primary)] shrink-0" />
        )}
        <span className="hidden lg:inline truncate max-w-[118px] font-bold">
          {themeId === "system" ? "Auto Theme" : activePreset?.name ?? "Theme"}
        </span>
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="nb-panel absolute right-0 top-11 w-80 max-w-[92vw] max-h-[78vh] overflow-y-auto p-3 space-y-3 z-40">
            <div className="flex items-center justify-between pb-2 border-b-2 border-[var(--border)]">
              <span className="text-xs font-extrabold uppercase tracking-wider">
                Theme Presets
              </span>
              <button
                type="button"
                onClick={() => {
                  setTheme("system");
                  setOpen(false);
                }}
                className={`nb-btn-sm inline-flex items-center gap-1 px-2 py-1 text-[11px] ${
                  themeId === "system"
                    ? "bg-[var(--primary)] text-[var(--primary-fg)]"
                    : "bg-[var(--surface-2)] text-[var(--fg)]"
                }`}
              >
                <Monitor className="h-3 w-3" />
                Auto OS
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-[var(--muted)]">
                <Sun className="h-3 w-3" /> Day Themes ({lightThemes.length})
              </div>
              <div className="space-y-1">
                {lightThemes.map((t) => {
                  const active = themeId === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setTheme(t.id);
                        setOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 rounded-[var(--radius-base)] px-2.5 py-2 text-xs border-2 transition ${
                        active
                          ? "border-[var(--border)] bg-[var(--primary)] text-[var(--primary-fg)] font-bold shadow-[var(--shadow-sm)]"
                          : "border-transparent hover:border-[var(--border)] hover:bg-[var(--surface-2)] font-medium"
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="flex items-center -space-x-1 shrink-0">
                          {t.swatches.map((hex, i) => (
                            <span
                              key={i}
                              className="h-3.5 w-3.5 rounded-[3px] border border-black"
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </span>
                        <span className="truncate">{t.name}</span>
                      </span>
                      {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5 pt-2 border-t-2 border-[var(--border)]">
              <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-[var(--muted)]">
                <Moon className="h-3 w-3" /> Night Themes ({darkThemes.length})
              </div>
              <div className="space-y-1">
                {darkThemes.map((t) => {
                  const active = themeId === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setTheme(t.id);
                        setOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 rounded-[var(--radius-base)] px-2.5 py-2 text-xs border-2 transition ${
                        active
                          ? "border-[var(--border)] bg-[var(--primary)] text-[var(--primary-fg)] font-bold shadow-[var(--shadow-sm)]"
                          : "border-transparent hover:border-[var(--border)] hover:bg-[var(--surface-2)] font-medium"
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="flex items-center -space-x-1 shrink-0">
                          {t.swatches.map((hex, i) => (
                            <span
                              key={i}
                              className="h-3.5 w-3.5 rounded-[3px] border border-black"
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </span>
                        <span className="truncate">{t.name}</span>
                      </span>
                      {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export function ThemeGallery() {
  const { themeId, effectiveMode, setTheme, toggleDayNight } = useAppTheme();
  const darkThemes = THEME_PRESETS.filter((t) => t.mode === "dark");
  const lightThemes = THEME_PRESETS.filter((t) => t.mode === "light");

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-[var(--muted)] font-medium">
          Saved per browser with zero-flash load. Every theme keeps hard neobrutalist borders &amp; block shadows.
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => toggleDayNight()}
            className="nb-btn-sm inline-flex items-center gap-1.5 bg-[var(--surface-2)] text-[var(--fg)] px-3 py-1.5 text-xs"
          >
            {effectiveMode === "light" ? (
              <>
                <Moon className="h-3.5 w-3.5 text-[var(--primary)]" /> Switch to Night
              </>
            ) : (
              <>
                <Sun className="h-3.5 w-3.5 text-[var(--warning)]" /> Switch to Day
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => setTheme("system")}
            className={`nb-btn-sm inline-flex items-center gap-1.5 px-3 py-1.5 text-xs ${
              themeId === "system"
                ? "bg-[var(--primary)] text-[var(--primary-fg)]"
                : "bg-[var(--surface-2)] text-[var(--fg)]"
            }`}
          >
            <Monitor className="h-3.5 w-3.5" />
            Auto (OS)
          </button>
        </div>
      </div>

      {[
        { title: "Day Modes (Light)", icon: Sun, items: lightThemes },
        { title: "Night Modes (Dark)", icon: Moon, items: darkThemes },
      ].map((group) => {
        const Icon = group.icon;
        return (
          <div key={group.title} className="space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[var(--muted)]">
              <Icon className="h-3.5 w-3.5" />
              {group.title}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {group.items.map((t) => {
                const active = themeId === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTheme(t.id)}
                    className={`text-left rounded-[var(--radius-base)] border-2 border-[var(--border)] overflow-hidden transition-[transform,box-shadow] duration-100 ${
                      active
                        ? "bg-[var(--primary-soft)] shadow-[var(--shadow)] -translate-x-[1px] -translate-y-[1px]"
                        : "bg-[var(--surface-2)] shadow-[var(--shadow-sm)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[var(--shadow)]"
                    }`}
                  >
                    {/* Mini Neobrutalism UI Preview */}
                    <div
                      className="p-2.5 border-b-2 border-[var(--border)] flex items-center justify-between gap-2"
                      style={{ backgroundColor: t.preview.bg }}
                    >
                      <div
                        className="flex-1 rounded-[4px] border-2 border-black px-2 py-1.5 flex items-center justify-between gap-2"
                        style={{
                          backgroundColor: t.preview.surface,
                          boxShadow: "2px 2px 0px 0px #000000",
                          color: t.preview.fg,
                        }}
                      >
                        <div className="space-y-1 min-w-0 flex-1">
                          <div
                            className="h-1.5 w-12 rounded-[1px]"
                            style={{ backgroundColor: t.preview.fg, opacity: 0.85 }}
                          />
                          <div
                            className="h-1.5 w-8 rounded-[1px]"
                            style={{ backgroundColor: t.preview.fg, opacity: 0.4 }}
                          />
                        </div>
                        <span
                          className="h-4 w-7 rounded-[3px] border border-black shrink-0"
                          style={{ backgroundColor: t.preview.primary }}
                        />
                      </div>
                    </div>

                    <div className="p-2.5 flex items-start justify-between gap-2 bg-[var(--surface)]">
                      <div className="space-y-0.5 min-w-0">
                        <div className="text-xs font-extrabold truncate">{t.name}</div>
                        <p className="text-[11px] text-[var(--muted)] truncate">{t.description}</p>
                      </div>
                      {active && (
                        <span className="shrink-0 inline-flex items-center gap-0.5 rounded-[4px] border-2 border-[var(--border)] bg-[var(--primary)] text-[var(--primary-fg)] px-1.5 py-0.5 text-[10px] font-extrabold">
                          <Check className="h-3 w-3" />
                        </span>
                      )}
                    </div>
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
