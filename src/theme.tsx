import { Sparkle, TreePine } from "lucide-react";
import { createContext, type ReactNode, useContext, useState } from "react";

type Theme = "classic" | "christmas";
const ThemeContext = createContext<{ theme: Theme; choose: (theme: Theme) => void } | null>(null);

export function GameTheme({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() =>
    localStorage.getItem("theme") === "christmas" ? "christmas" : "classic",
  );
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
