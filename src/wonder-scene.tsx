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

const PETALS = Array.from({ length: 14 }, (_, i) => ({
  id: i + 1,
  left: (i * 41 + 12) % 94,
  top: (i * 23) % 72,
  size: i % 3 === 0 ? 7 : 5,
  delay: -(i * 1.45),
  duration: 9.5 + (i % 5) * 1.5,
}));

function readWonderSky(): SkyState {
  const override = typeof window !== "undefined" ? parseSkyOverride(window.location.search) : null;
  return computeSkyState(new Date(), { hourOverride: override, palette: "classic" });
}

export function WonderScene({ className = "" }: { className?: string }) {
  const [sky, setSky] = useState<SkyState>(readWonderSky);

  useEffect(() => {
    const refresh = () => setSky(readWonderSky());
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div
      className={`wonder-scene ${className}`.trim()}
      data-sky-phase={sky.phase}
      style={sky.style}
      aria-hidden="true"
    >
      <div className="wonder-sky" />

      <div className="wonder-stars">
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

      <div className="wonder-layer wonder-celestial">
        <div className="wonder-sun">
          <div className="wonder-sun-aura" />
          <div className="wonder-sun-disc" />
        </div>
        <div className="wonder-moon">
          <div className="wonder-moon-aura" />
          <div className="wonder-moon-disc" />
        </div>
      </div>

      <div className="wonder-layer wonder-mountains">
        <div className="wonder-mountains-art" />
      </div>

      <div className="wonder-layer wonder-pagoda">
        <div className="wonder-pagoda-stage">
          <div className="wonder-pagoda-art" />
          <div className="wonder-water-glaze" />
          <div className="wonder-lantern-glow" />
        </div>
      </div>

      <div className="wonder-petals">
        {PETALS.map((petal) => (
          <i
            key={petal.id}
            style={{
              left: `${petal.left}%`,
              top: `${petal.top}%`,
              width: `${petal.size}px`,
              height: `${Math.round(petal.size * 0.65)}px`,
              animationDelay: `${petal.delay}s`,
              animationDuration: `${petal.duration}s`,
            }}
          />
        ))}
      </div>

      <div className="wonder-layer wonder-blossom">
        <div className="wonder-blossom-art" />
      </div>
    </div>
  );
}
