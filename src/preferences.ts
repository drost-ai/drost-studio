import { useSyncExternalStore } from "react";
import "./preferences.css";

export const DEFAULT_SHORTCUTS = {
  new: "mod+n",
  search: "mod+k",
  sidebar: "mod+b",
  details: "mod+i",
  settings: "mod+,",
  stop: "mod+.",
  unread: "mod+shift+u",
  back: "mod+[",
  forward: "mod+]",
  review: "mod+shift+d",
  activity: "mod+shift+a",
  source: "mod+shift+e",
  focus: "mod+shift+f",
  reopen: "mod+shift+t",
};

export type ModelPrice = { input: number; output: number };
export type Preferences = {
  // The host still owns the choice between Midnight and Graphite.
  appearance: "dark" | "light" | "system";
  reduceMotion: boolean;
  density: "comfortable" | "compact";
  font: "studio" | "system" | "mono";
  textSize: "small" | "standard" | "large";
  width: "focused" | "standard" | "wide" | "full";
  toolTargets: boolean;
  reasoningPreviews: boolean;
  notifications: boolean;
  sound: boolean;
  shortcuts: Record<string, string>;
  favorites: string[];
  recents: string[];
  prices: Record<string, ModelPrice>;
  welcomeDismissed: boolean;
};

const STORAGE_KEY = "drost.studio.preferences.v1";
const RECENT_LIMIT = 5;
const defaults: Preferences = {
  appearance: "dark",
  reduceMotion: false,
  density: "comfortable",
  font: "studio",
  textSize: "standard",
  width: "standard",
  toolTargets: true,
  reasoningPreviews: true,
  notifications: false,
  sound: false,
  shortcuts: DEFAULT_SHORTCUTS,
  favorites: [],
  recents: [],
  prices: {},
  welcomeDismissed: false,
};

// Leave common editing, zoom, application and window commands to the native menu.
const reserved = new Set([
  "mod+a",
  "mod+c",
  "mod+h",
  "mod+m",
  "mod+q",
  "mod+r",
  "mod+v",
  "mod+w",
  "mod+x",
  "mod+y",
  "mod+z",
  "mod+0",
  "mod+shift+v",
  "mod+shift+z",
  "mod+shift+w",
  "mod+shift+q",
  "mod+shift+r",
]);

function validShortcut(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^mod\+(?:shift\+[a-z]|[a-z0-9,./\[\]])$/.test(value) &&
    !reserved.has(value)
  );
}

/** Shared by the recorder and the workspace keydown handler. */
export function shortcutForEvent(event: KeyboardEvent): string | null {
  if (event.isComposing || event.altKey || event.metaKey === event.ctrlKey) return null;
  const value = `mod+${event.shiftKey ? "shift+" : ""}${event.key.toLowerCase()}`;
  return validShortcut(value) ? value : null;
}

function choice<T extends string>(value: unknown, fallback: T, ...other: T[]): T {
  return other.find((option) => value === option) ?? fallback;
}

function ids(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id): id is string => typeof id === "string" && id.length > 0))];
}

function readPreferences(): Preferences {
  try {
    const data: Partial<Preferences> = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    // Only copy recognized settings. In particular, never persist a provider,
    // session, consent flag or usage record as part of a picker preference.
    const shortcuts: Record<string, string> = {};
    const used = new Set<string>();
    for (const [action, fallback] of Object.entries(DEFAULT_SHORTCUTS)) {
      const saved = data.shortcuts?.[action];
      const key = saved === "" || validShortcut(saved) ? saved : fallback;
      shortcuts[action] = used.has(key) ? "" : key;
      used.add(key);
    }
    const prices: Record<string, ModelPrice> = Object.create(null);
    for (const [model, rate] of Object.entries(data.prices ?? {})) {
      if (
        model &&
        Number.isFinite(rate?.input) &&
        rate.input >= 0 &&
        Number.isFinite(rate.output) &&
        rate.output >= 0
      ) {
        prices[model] = { input: rate.input, output: rate.output };
      }
    }
    return {
      appearance: choice(data.appearance, "dark", "light", "system"),
      reduceMotion: data.reduceMotion === true,
      density: choice(data.density, "comfortable", "compact"),
      font: choice(data.font, "studio", "system", "mono"),
      textSize: choice(data.textSize, "standard", "small", "large"),
      width: choice(data.width, "standard", "focused", "wide", "full"),
      toolTargets: data.toolTargets !== false,
      reasoningPreviews: data.reasoningPreviews !== false,
      notifications: data.notifications === true,
      sound: data.sound === true,
      shortcuts,
      favorites: ids(data.favorites),
      recents: ids(data.recents).slice(0, RECENT_LIMIT),
      prices,
      welcomeDismissed: data.welcomeDismissed === true,
    };
  } catch {
    return defaults;
  }
}

let current = readPreferences();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPreferences(): Preferences {
  return current;
}

export function usePreferences() {
  return useSyncExternalStore(subscribe, getPreferences);
}

export function updatePreferences(patch: Partial<Preferences>) {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Preferences still work in memory when storage is unavailable.
  }
  listeners.forEach((notify) => notify());
}

export function toggleFavorite(id: string) {
  const others = current.favorites.filter((item) => item !== id);
  updatePreferences({
    favorites: others.length === current.favorites.length ? [id, ...others] : others,
  });
}

export function rememberModel(id: string) {
  updatePreferences({
    recents: [id, ...current.recents.filter((item) => item !== id)].slice(0, RECENT_LIMIT),
  });
}

export function applyPreferences(): () => void {
  const light = window.matchMedia("(prefers-color-scheme: light)");
  const root = document.documentElement.dataset;
  const render = () => {
    const p = getPreferences();
    root.studioColor =
      p.appearance === "system" ? (light.matches ? "light" : "dark") : p.appearance;
    root.studioMotion = p.reduceMotion ? "reduce" : "system";
    root.studioDensity = p.density;
    root.studioFont = p.font;
    root.studioSize = p.textSize;
    root.studioWidth = p.width;
    root.studioToolTargets = String(p.toolTargets);
    root.studioReasoning = String(p.reasoningPreviews);
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    current = readPreferences();
    listeners.forEach((notify) => notify());
  };
  render();
  const unsubscribe = subscribe(render);
  light.addEventListener("change", render);
  window.addEventListener("storage", onStorage);
  return () => {
    unsubscribe();
    light.removeEventListener("change", render);
    window.removeEventListener("storage", onStorage);
    delete root.studioColor;
    delete root.studioMotion;
    delete root.studioDensity;
    delete root.studioFont;
    delete root.studioSize;
    delete root.studioWidth;
    delete root.studioToolTargets;
    delete root.studioReasoning;
  };
}
