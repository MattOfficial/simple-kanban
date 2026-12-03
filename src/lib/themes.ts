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
export const THEME_CHANGE_EVENT = "sk-theme-change";

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: "obsidian-indigo",
    name: "Obsidian Indigo",
    mode: "dark",
    description: "Deep obsidian canvas with crisp indigo",
    swatches: ["#0b0d12", "#131620", "#6366f1"],
    preview: { bg: "#0b0d12", surface: "#131620", primary: "#6366f1", fg: "#f3f5fa" },
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    mode: "dark",
    description: "Midnight slate & electric sky blue",
    swatches: ["#1a1b26", "#24283b", "#7aa2f7"],
    preview: { bg: "#1a1b26", surface: "#24283b", primary: "#7aa2f7", fg: "#c0caf5" },
  },
  {
    id: "dracula",
    name: "Dracula",
    mode: "dark",
    description: "Velvet purple charcoal & orchid",
    swatches: ["#1e1f29", "#282a36", "#bd93f9"],
    preview: { bg: "#1e1f29", surface: "#282a36", primary: "#bd93f9", fg: "#f8f8f2" },
  },
  {
    id: "monokai-pro",
    name: "Monokai Pro",
    mode: "dark",
    description: "Warm espresso dark & golden amber",
    swatches: ["#221f22", "#2d2a2e", "#ffd866"],
    preview: { bg: "#221f22", surface: "#2d2a2e", primary: "#ffd866", fg: "#fcfcfa" },
  },
  {
    id: "nord",
    name: "Nord Polar",
    mode: "dark",
    description: "Arctic slate & frost cyan accents",
    swatches: ["#242933", "#2e3440", "#88c0d0"],
    preview: { bg: "#242933", surface: "#2e3440", primary: "#88c0d0", fg: "#eceff4" },
  },
  {
    id: "clean-daylight",
    name: "Clean Daylight",
    mode: "light",
    description: "Crisp white cards on cool paper",
    swatches: ["#f6f7fb", "#ffffff", "#4f46e5"],
    preview: { bg: "#f6f7fb", surface: "#ffffff", primary: "#4f46e5", fg: "#111827" },
  },
  {
    id: "solarized-light",
    name: "Solarized Light",
    mode: "light",
    description: "Warm cream paper & cobalt ink",
    swatches: ["#fdf6e3", "#fffdf7", "#268bd2"],
    preview: { bg: "#fdf6e3", surface: "#fffdf7", primary: "#268bd2", fg: "#073642" },
  },
  {
    id: "catppuccin-latte",
    name: "Catppuccin Latte",
    mode: "light",
    description: "Soft pastel slate & vivid mauve",
    swatches: ["#eff1f5", "#ffffff", "#8839ef"],
    preview: { bg: "#eff1f5", surface: "#ffffff", primary: "#8839ef", fg: "#4c4f69" },
  },
  {
    id: "sage-mint",
    name: "Sage Mint",
    mode: "light",
    description: "Fresh sunlit mist & emerald studio",
    swatches: ["#f2f7f4", "#ffffff", "#059669"],
    preview: { bg: "#f2f7f4", surface: "#ffffff", primary: "#059669", fg: "#0f241d" },
  },
];

export const VALID_THEME_IDS = new Set(THEME_PRESETS.map((t) => t.id));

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

export function applyThemeId(themeId: string) {
  if (typeof window === "undefined") return;
  const isCustom = themeId !== "system" && VALID_THEME_IDS.has(themeId);
  try {
    if (!isCustom) {
      window.localStorage.removeItem(THEME_STORAGE_KEY);
    } else {
      window.localStorage.setItem(THEME_STORAGE_KEY, themeId);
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
