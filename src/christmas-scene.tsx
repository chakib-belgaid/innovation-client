import { useEffect, useState } from "react";
import { computeSkyState, parseSkyOverride, type SkyState } from "./sky";

const STARS = Array.from({ length: 28 }, (_, i) => ({
  id: i + 1,
  left: ((i * 37 + 19) % 92) + 4,
  top: ((i * 19 + 5) % 36) + 3,
  size: i % 5 === 0 ? 3 : i % 2 === 0 ? 2 : 1.5,
  delay: -(i * 0.85),
  duration: 3.8 + (i % 5) * 0.9,
}));

const FAR_SNOW = Array.from({ length: 18 }, (_, i) => ({
  id: i + 1,
  left: (i * 47 + 7) % 96,
  top: (i * 31) % 100,
  delay: -(i * 1.6),
  duration: 11 + (i % 6) * 1.4,
}));

function readSky(): SkyState {
  const override = typeof window !== "undefined" ? parseSkyOverride(window.location.search) : null;
  return computeSkyState(new Date(), { hourOverride: override });
}

export function ChristmasScene() {
  const [sky, setSky] = useState<SkyState>(readSky);

  useEffect(() => {
    const refresh = () => setSky(readSky());
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="xmas-scene" data-sky-phase={sky.phase} style={sky.style} aria-hidden="true">
      <div className="xmas-sky" />

      <div className="xmas-stars">
        {STARS.map((star) => (
          <i
            key={star.id}
            style={{
              left: `${star.left}%`,
              top: `${star.top}%`,
              width: `${star.size}px`,
              height: `${star.size}px`,
              animationDelay: `${star.delay}s`,
              animationDuration: `${star.duration}s`,
            }}
          />
        ))}
      </div>

      <div className="xmas-layer xmas-celestial">
        <div className="xmas-sun">
          <div className="xmas-sun-aura" />
          <div className="xmas-sun-disc" />
        </div>
        <div className="xmas-moon">
          <div className="xmas-moon-aura" />
          <div className="xmas-moon-disc" />
        </div>
      </div>

      <div className="xmas-layer xmas-mountains">
        <div className="xmas-mountains-art" />
      </div>

      <div className="xmas-layer xmas-village">
        <div className="xmas-village-stage">
          <div className="xmas-village-art" />
          <div className="xmas-tree-wrap">
            <div className="xmas-tree-inner">
              <div className="xmas-tree-bounce" />
              <div className="xmas-tree-shadow" />
              <div className="xmas-tree-glow" />
              <div className="xmas-tree-art" />
              <div className="xmas-tree-star" />
            </div>
          </div>
          <div className="xmas-characters-wrap">
            <div className="xmas-characters-bounce" />
            <div className="xmas-characters-shadow" />
            <div className="xmas-characters-art" />
          </div>
        </div>
      </div>

      <div className="xmas-snow-far">
        {FAR_SNOW.map((flake) => (
          <i
            key={flake.id}
            style={{
              left: `${flake.left}%`,
              top: `${flake.top}%`,
              animationDelay: `${flake.delay}s`,
              animationDuration: `${flake.duration}s`,
            }}
          />
        ))}
      </div>

      <div className="xmas-layer xmas-pines">
        <div className="xmas-pines-art" />
      </div>
    </div>
  );
}
