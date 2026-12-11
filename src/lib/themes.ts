export type ThemeMode = "dark" | "light";

export interface ThemePreset {
  id: string;
  name: string;
  mode: ThemeMode;
  description: string;
  swatches: [string, string, string];
  preview: {
    bg: string;
    surface: string;
    primary: string;
    fg: string;
  };
}

export const THEME_STORAGE_KEY = "sk-theme";
export const LIGHT_PREF_STORAGE_KEY = "sk-theme-light";
export const DARK_PREF_STORAGE_KEY = "sk-theme-dark";
export const THEME_CHANGE_EVENT = "sk-theme-change";

export const DEFAULT_LIGHT_THEME_ID = "clean-daylight";
export const DEFAULT_DARK_THEME_ID = "obsidian-indigo";

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: "obsidian-indigo",
    name: "Obsidian Indigo",
    mode: "dark",
    description: "Slate ink canvas with electric periwinkle",
    swatches: ["#1e2230", "#282d40", "#818cf8"],
    preview: { bg: "#1e2230", surface: "#282d40", primary: "#818cf8", fg: "#f3f5fa" },
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    mode: "dark",
    description: "Midnight blueprint & neon sky blue",
    swatches: ["#1c2030", "#272c42", "#7aa2f7"],
    preview: { bg: "#1c2030", surface: "#272c42", primary: "#7aa2f7", fg: "#c8d3f5" },
  },
  {
    id: "dracula",
    name: "Dracula",
    mode: "dark",
    description: "Velvet dark plum & vivid orchid",
    swatches: ["#21222e", "#2c2e3e", "#bd93f9"],
    preview: { bg: "#21222e", surface: "#2c2e3e", primary: "#bd93f9", fg: "#f8f8f2" },
  },
  {
    id: "monokai-pro",
    name: "Monokai Pro",
    mode: "dark",
    description: "Warm charcoal & punchy amber gold",
    swatches: ["#242126", "#312d33", "#ffd866"],
    preview: { bg: "#242126", surface: "#312d33", primary: "#ffd866", fg: "#fcfcfa" },
  },
  {
    id: "nord",
    name: "Nord Polar",
    mode: "dark",
    description: "Arctic slate & crisp frost cyan",
    swatches: ["#242a35", "#2f3644", "#88c0d0"],
    preview: { bg: "#242a35", surface: "#2f3644", primary: "#88c0d0", fg: "#eceff4" },
  },
  {
    id: "cyber-lime",
    name: "Cyber Lime",
    mode: "dark",
    description: "Dark graphite & high-voltage acid lime",
    swatches: ["#1e2226", "#282d33", "#a3e635"],
    preview: { bg: "#1e2226", surface: "#282d33", primary: "#a3e635", fg: "#f4f6f8" },
  },
  {
    id: "clean-daylight",
    name: "Blueprint Daylight",
    mode: "light",
    description: "Neobrutal periwinkle paper & cobalt ink",
    swatches: ["#dfe5f2", "#ffffff", "#5294ff"],
    preview: { bg: "#dfe5f2", surface: "#ffffff", primary: "#5294ff", fg: "#000000" },
  },
  {
    id: "sunbeam-yellow",
    name: "Sunbeam Yellow",
    mode: "light",
    description: "Warm cream paper & bold taxi yellow",
    swatches: ["#fef6d8", "#ffffff", "#ffdc58"],
    preview: { bg: "#fef6d8", surface: "#ffffff", primary: "#ffdc58", fg: "#000000" },
  },
  {
    id: "solarized-light",
    name: "Solarized Paper",
    mode: "light",
    description: "Vintage newsprint & vivid sky ink",
    swatches: ["#fdf0d5", "#fffdf7", "#4aa3df"],
    preview: { bg: "#fdf0d5", surface: "#fffdf7", primary: "#4aa3df", fg: "#073642" },
  },
  {
    id: "catppuccin-latte",
    name: "Catppuccin Latte",
    mode: "light",
    description: "Soft pastel lavender & vivid violet",
    swatches: ["#ebe6f7", "#ffffff", "#a875ff"],
    preview: { bg: "#ebe6f7", surface: "#ffffff", primary: "#a875ff", fg: "#181825" },
  },
  {
    id: "sage-mint",
    name: "Sage Mint",
    mode: "light",
    description: "Sunlit mint grid & crisp emerald",
    swatches: ["#dcf2e5", "#ffffff", "#10b981"],
    preview: { bg: "#dcf2e5", surface: "#ffffff", primary: "#10b981", fg: "#062016" },
  },
  {
    id: "coral-pop",
    name: "Coral Pop",
    mode: "light",
    description: "Blush editorial canvas & hot coral",
    swatches: ["#fce7f3", "#ffffff", "#ff7aa8"],
    preview: { bg: "#fce7f3", surface: "#ffffff", primary: "#ff7aa8", fg: "#160912" },
  },
];

export const VALID_THEME_IDS = new Set(THEME_PRESETS.map((t) => t.id));

export function getThemePreset(themeId: string): ThemePreset | undefined {
  return THEME_PRESETS.find((t) => t.id === themeId);
}

export function getStoredThemeId(): string {
  if (typeof window === "undefined") return "system";
  try {
    const val = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (val && VALID_THEME_IDS.has(val)) return val;
  } catch {
    // Ignore storage access errors
  }
  return "system";
}

export function getPreferredThemeForMode(mode: ThemeMode): string {
  const fallback = mode === "light" ? DEFAULT_LIGHT_THEME_ID : DEFAULT_DARK_THEME_ID;
  if (typeof window === "undefined") return fallback;
  try {
    const key = mode === "light" ? LIGHT_PREF_STORAGE_KEY : DARK_PREF_STORAGE_KEY;
    const saved = window.localStorage.getItem(key);
    if (saved) {
      const preset = getThemePreset(saved);
      if (preset && preset.mode === mode) return preset.id;
    }
  } catch {
    // Ignore storage access errors
  }
  return fallback;
}

export function getEffectiveThemeMode(themeId: string): ThemeMode {
  const preset = getThemePreset(themeId);
  if (preset) return preset.mode;
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches) {
    return "light";
  }
  return "dark";
}

export function applyThemeId(themeId: string) {
  if (typeof window === "undefined") return;
  const preset = getThemePreset(themeId);
  const isCustom = themeId !== "system" && Boolean(preset);
  try {
    if (!isCustom) {
      window.localStorage.removeItem(THEME_STORAGE_KEY);
    } else if (preset) {
      window.localStorage.setItem(THEME_STORAGE_KEY, preset.id);
      window.localStorage.setItem(
        preset.mode === "light" ? LIGHT_PREF_STORAGE_KEY : DARK_PREF_STORAGE_KEY,
        preset.id
      );
    }
  } catch {
    // Fallback to DOM attribute even if localStorage fails
  }
  if (!isCustom) {
    delete document.documentElement.dataset.theme;
  } else {
    document.documentElement.dataset.theme = themeId;
  }
  window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
}

export function toggleDayNightTheme(currentThemeId: string): string {
  const currentMode = getEffectiveThemeMode(currentThemeId);
  const nextMode: ThemeMode = currentMode === "dark" ? "light" : "dark";
  const nextId = getPreferredThemeForMode(nextMode);
  applyThemeId(nextId);
  return nextId;
}
