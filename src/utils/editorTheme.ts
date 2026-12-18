import { useSyncExternalStore } from "react";
import { resolveParentOrigin } from "./parentMessaging";

type Theme = "light" | "dark";
const key = "innoprog-task-ide-theme";
const isTheme = (value: unknown): value is Theme => value === "light" || value === "dark";

function savedTheme() {
  try {
    const saved = localStorage.getItem(key);
    if (isTheme(saved)) return saved;
  } catch {
    // Third-party storage can be blocked in an iframe.
  }
  return undefined;
}

const params = new URLSearchParams(location.search);
const launch = params.get("theme");
const embedded = window.parent !== window &&
  (params.get("platform") === "app" || params.get("platforma") === "app");
const dark = window.matchMedia?.("(prefers-color-scheme: dark)");
let selected = isTheme(launch) ? launch : embedded ? undefined : savedTheme();
const listeners = new Set<() => void>();
const snapshot = (): Theme => selected ?? (dark?.matches ? "dark" : "light");

function refresh() {
  const light = snapshot() === "light";
  document.documentElement.classList.toggle("ide-loading-light", light);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", light ? "#f4f1f8" : "#1E1F26");
  listeners.forEach(listener => listener());
}

function receive(event: MessageEvent) {
  if (!embedded || event.source !== window.parent || !event.origin ||
      event.origin !== resolveParentOrigin() || event.data?.type !== "innoprog:theme" ||
      !isTheme(event.data.theme)) return;
  selected = event.data.theme;
  refresh();
}

// Subscribe before the first React mount so slow authentication cannot lose the
// initial iframe message. Parent and OS changes never overwrite editor settings.
export function startEditorTheme() {
  dark?.addEventListener?.("change", refresh);
  window.addEventListener("message", receive);
  refresh();
  return () => {
    dark?.removeEventListener?.("change", refresh);
    window.removeEventListener("message", receive);
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useEditorTheme() {
  return useSyncExternalStore(subscribe, snapshot);
}

export function setEditorTheme(theme: Theme) {
  if (embedded) return;
  selected = theme;
  try {
    localStorage.setItem(key, theme);
  } catch {
    // Keep an in-memory override when storage is unavailable.
  }
  refresh();
}
