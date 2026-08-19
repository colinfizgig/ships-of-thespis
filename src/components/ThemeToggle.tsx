import { useEffect, useState } from "react";

// Night mode for the paper screens. Three states: follow the system (no
// attribute), or an explicit "light" / "dark" stamped on <html> and remembered.
type Theme = "light" | "dark";
const KEY = "off-book-theme";

function stored(): Theme | null {
  try {
    const value = window.localStorage.getItem(KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}

function systemPrefersDark() {
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}

export function applyTheme(theme: Theme | null) {
  const root = document.documentElement;
  if (theme) root.dataset.theme = theme;
  else delete root.dataset.theme;
}

let inlineCount = 0;
function markInline(delta: number) {
  inlineCount = Math.max(0, inlineCount + delta);
  const root = document.documentElement;
  if (inlineCount > 0) root.dataset.themeInline = "1";
  else delete root.dataset.themeInline;
}

export function ThemeToggle({ variant = "fixed" }: { variant?: "fixed" | "inline" }) {
  const [choice, setChoice] = useState<Theme | null>(() => stored());
  const [system, setSystem] = useState(() => systemPrefersDark());

  useEffect(() => {
    applyTheme(choice);
    try {
      if (choice) window.localStorage.setItem(KEY, choice);
      else window.localStorage.removeItem(KEY);
    } catch {
      // Private mode: the choice lasts the session.
    }
    // Several toggles may be mounted (header + fallback); keep them in step.
    window.dispatchEvent(new CustomEvent("off-book-theme", { detail: choice }));
  }, [choice]);

  useEffect(() => {
    const onTheme = (event: Event) => {
      const next = (event as CustomEvent<Theme | null>).detail ?? null;
      setChoice((current) => (current === next ? current : next));
    };
    window.addEventListener("off-book-theme", onTheme);
    return () => window.removeEventListener("off-book-theme", onTheme);
  }, []);

  useEffect(() => {
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!media) return;
    const onChange = () => setSystem(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (variant !== "inline") return;
    markInline(1);
    return () => markInline(-1);
  }, [variant]);

  const dark = choice ? choice === "dark" : system;
  const label = dark ? "House lights" : "Lights down";
  return (
    <button
      type="button"
      className={`theme-toggle ${variant}`}
      onClick={() => setChoice(dark ? "light" : "dark")}
      aria-label={dark ? "Switch to light reading" : "Switch to night reading"}
      title={choice ? "Click to switch · double-click to follow the system" : "Following the system"}
      onDoubleClick={(event) => {
        event.preventDefault();
        setChoice(null);
      }}
    >
      {dark ? (
        <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="3.2" fill="currentColor" /><g stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" /></g></svg>
      ) : (
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 1.8a6.4 6.4 0 1 0 3.7 9.6A5.4 5.4 0 0 1 10.5 1.8Z" fill="currentColor" /></svg>
      )}
      <span>{label}</span>
    </button>
  );
}
