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

const RIPPLES = [
  { id: 1, left: 48, top: 75, size: 88, delay: -1.8, duration: 6.4 },
  { id: 2, left: 73, top: 82, size: 108, delay: -4.2, duration: 7.6 },
  { id: 3, left: 58, top: 89, size: 76, delay: -2.6, duration: 5.8 },
];

const KOI = [
  { id: "kohaku", variant: "koi-a", body: "#fff4e2", spot: "#ef4d23", fin: "#ffd3b6" },
  { id: "gold", variant: "koi-b", body: "#ffca52", spot: "#e87822", fin: "#ffeaac" },
  { id: "calico", variant: "koi-c", body: "#f46334", spot: "#fff6e6", fin: "#ffc5a4" },
] as const;

function KoiFish({
  body,
  spot,
  fin,
  variant,
}: {
  body: string;
  spot: string;
  fin: string;
  variant: string;
}) {
  return (
    <div className={`wonder-koi ${variant}`}>
      <svg className="koi-svg" viewBox="0 0 68 28" aria-hidden="true">
        <g className="koi-tail">
          <path
            d="M16 14 C10 8, 4 5, 1 6 C5 11, 5 17, 1 22 C4 23, 10 20, 16 14 Z"
            fill={fin}
            opacity="0.82"
          />
          <path d="M22 14 C18 11, 14 11, 12 14 C14 17, 18 17, 22 14 Z" fill={body} />
        </g>
        <path d="M38 9 C35 2, 28 2, 25 7 C30 8, 33 10, 38 9 Z" fill={fin} opacity="0.72" />
        <path d="M38 19 C35 26, 28 26, 25 21 C30 20, 33 18, 38 19 Z" fill={fin} opacity="0.72" />
        <path
          d="M19 14 C25 7.5, 42 6.5, 55 10.5 C61 12.2, 64 13.4, 64 14 C64 14.6, 61 15.8, 55 17.5 C42 21.5, 25 20.5, 19 14 Z"
          fill={body}
        />
        <ellipse cx="45" cy="13.5" rx="8.5" ry="4.2" fill={spot} opacity="0.92" />
        <ellipse cx="30" cy="14.5" rx="5.2" ry="3.1" fill={spot} opacity="0.85" />
        <path
          d="M26 14 Q40 12.5 52 14"
          stroke="#ffffff66"
          strokeWidth="1.2"
          fill="none"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}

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
          <div className="wonder-pond-life">
            {KOI.map((fish) => (
              <KoiFish key={fish.id} {...fish} />
            ))}
          </div>
          <div className="wonder-water-glaze" />
          <div className="wonder-water-sheen" />
          <div className="wonder-ripples">
            {RIPPLES.map((ring) => (
              <span
                key={ring.id}
                className="wonder-ring"
                style={{
                  left: `${ring.left}%`,
                  top: `${ring.top}%`,
                  width: `${ring.size}px`,
                  height: `${ring.size}px`,
                  animationDelay: `${ring.delay}s`,
                  animationDuration: `${ring.duration}s`,
                }}
              />
            ))}
          </div>
          <div className="wonder-lantern-glow" />
          <div className="wonder-characters-wrap">
            <div className="wonder-characters-bounce" />
            <div className="wonder-characters-shadow" />
            <div className="wonder-characters-art" />
          </div>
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
