import { Sparkle, Sparkles, TreePine } from "lucide-react";
import { createContext, type ReactNode, useContext, useEffect, useLayoutEffect, useState } from "react";
import { flushSync } from "react-dom";
import { setMusicTheme } from "./sound";

export type Theme = "classic" | "christmas";
type ThemeState = {
  theme: Theme;
  choose: (theme: Theme) => void;
  ambient: boolean;
  toggleAmbient: () => void;
};
const ThemeContext = createContext<ThemeState | null>(null);

export function withViewTransition(update: () => void) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const start = (
    document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } }
  ).startViewTransition;
  if (reduced || typeof start !== "function") {
    update();
    return;
  }
  try {
    start.call(document, () => {
      flushSync(update);
    });
  } catch {
    update();
  }
}

export function GameTheme({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() =>
    localStorage.getItem("theme") === "christmas" ? "christmas" : "classic",
  );
  const [ambient, setAmbient] = useState<boolean>(() => localStorage.getItem("motion") !== "paused");
  useLayoutEffect(() => setMusicTheme(theme), [theme]);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea && event.storageArea !== localStorage) return;
      if (event.key === null) {
        setTheme("classic");
        setAmbient(true);
      } else if (event.key === "theme") {
        setTheme(event.newValue === "christmas" ? "christmas" : "classic");
      } else if (event.key === "motion") {
        setAmbient(event.newValue !== "paused");
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  function choose(next: Theme) {
    if (next === theme) return;
    localStorage.setItem("theme", next);
    withViewTransition(() => setTheme(next));
  }
  function toggleAmbient() {
    setAmbient((current) => {
      const next = !current;
      localStorage.setItem("motion", next ? "on" : "paused");
      return next;
    });
  }
  return (
    <ThemeContext value={{ theme, choose, ambient, toggleAmbient }}>
      <div data-theme={theme} data-motion={ambient ? "on" : "paused"}>
        {children}
      </div>
    </ThemeContext>
  );
}

export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw Error("Missing game theme");
  return value;
}

export function Particles({ table = false }: { table?: boolean }) {
  const christmas = useTheme().theme === "christmas";
  const count = christmas ? (table ? 54 : 30) : table ? 18 : 30;
  return (
    <>
      <div className={table ? "light-rays table-rays" : "light-rays"} aria-hidden="true" />
      <div
        className={christmas ? "snow" : table ? "fireflies table-motes" : "fireflies"}
        aria-hidden="true"
      >
        {Array.from({ length: count }, (_, i) => i + 1).map((i) => (
          <i
            key={i}
            style={{
              left: `${(i * 53) % 97}%`,
              top: `${christmas || table ? (i * 29) % 100 : 32 + ((i * 29) % 65)}%`,
              animationDelay: `-${i * 1.35}s`,
              animationDuration: `${7 + (i % 8)}s`,
            }}
          />
        ))}
      </div>
    </>
  );
}

export function MotionToggle() {
  const { ambient, toggleAmbient } = useTheme();
  return (
    <button
      className="circle motion-toggle"
      type="button"
      aria-label="Ambient motion"
      aria-pressed={ambient}
      title={ambient ? "Pause ambient motion" : "Enable ambient motion"}
      onClick={toggleAmbient}
    >
      <Sparkles />
    </button>
  );
}

export function ThemePicker() {
  const { theme, choose } = useTheme();
  return (
    <fieldset className="theme-picker" aria-label="Game theme">
      <button type="button" aria-pressed={theme === "classic"} onClick={() => choose("classic")}>
        <Sparkle aria-hidden="true" />
        Classic
      </button>
      <button type="button" aria-pressed={theme === "christmas"} onClick={() => choose("christmas")}>
        <TreePine aria-hidden="true" />
        Christmas
      </button>
    </fieldset>
  );
}

export function ThemeToggle() {
  const { theme, choose } = useTheme();
  const active = theme === "christmas";
  return (
    <button
      className="circle tree"
      type="button"
      aria-label="Christmas theme"
      aria-pressed={active}
      title={active ? "Use Classic theme" : "Use Christmas theme"}
      onClick={() => choose(active ? "classic" : "christmas")}
    >
      <TreePine />
    </button>
  );
}
