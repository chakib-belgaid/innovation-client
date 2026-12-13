import { Sparkle, TreePine } from "lucide-react";
import { createContext, type ReactNode, useContext, useLayoutEffect, useState } from "react";
import { setMusicTheme } from "./sound";

export type Theme = "classic" | "christmas";
const ThemeContext = createContext<{ theme: Theme; choose: (theme: Theme) => void } | null>(null);

export function GameTheme({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() =>
    localStorage.getItem("theme") === "christmas" ? "christmas" : "classic",
  );
  useLayoutEffect(() => setMusicTheme(theme), [theme]);
  function choose(next: Theme) {
    localStorage.setItem("theme", next);
    setTheme(next);
  }
  return (
    <ThemeContext value={{ theme, choose }}>
      <div data-theme={theme}>{children}</div>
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
  if (table && !christmas) return null;
  return (
    <div className={christmas ? "snow" : "fireflies"} aria-hidden="true">
      {Array.from({ length: table ? 54 : 30 }, (_, i) => i + 1).map((i) => (
        <i
          key={i}
          style={{
            left: `${(i * 53) % 97}%`,
            top: `${christmas ? (i * 29) % 100 : 32 + ((i * 29) % 65)}%`,
            animationDelay: `-${i * 1.35}s`,
            animationDuration: `${7 + (i % 8)}s`,
          }}
        />
      ))}
    </div>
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
