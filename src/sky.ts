import type { CSSProperties } from "react";

export type SkyPhase = "night" | "dawn" | "day" | "dusk";
export type SkyPaletteId = "christmas" | "classic";

export type SkyState = {
  phase: SkyPhase;
  hour: number;
  sunrise: number;
  sunset: number;
  daylight: number;
  twilight: number;
  sun: { x: number; y: number; opacity: number; scale: number };
  moon: { x: number; y: number; opacity: number };
  starOpacity: number;
  style: CSSProperties;
};

type Rgb = [number, number, number];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

function mixColor(a: Rgb, b: Rgb, t: number): Rgb {
  const k = clamp(t, 0, 1);
  return [
    Math.round(lerp(a[0], b[0], k)),
    Math.round(lerp(a[1], b[1], k)),
    Math.round(lerp(a[2], b[2], k)),
  ];
}

function rgbCss([r, g, b]: Rgb, alpha?: number): string {
  return alpha === undefined ? `rgb(${r} ${g} ${b})` : `rgb(${r} ${g} ${b} / ${alpha.toFixed(2)})`;
}

/** Approximate observer latitude from IANA timezone without requesting geolocation permissions. */
export function approximateLatitude(timeZone?: string): number {
  if (!timeZone) return 45;
  const tz = timeZone.toLowerCase();
  if (
    tz.startsWith("australia/") ||
    tz.startsWith("antarctica/") ||
    tz.includes("auckland") ||
    tz.includes("santiago") ||
    tz.includes("buenos_aires") ||
    tz.includes("montevideo") ||
    tz.includes("johannesburg") ||
    tz.includes("sao_paulo") ||
    tz.includes("rio_branco")
  )
    return -34;
  if (
    tz.includes("reykjavik") ||
    tz.includes("oslo") ||
    tz.includes("stockholm") ||
    tz.includes("helsinki")
  )
    return 60;
  if (
    tz.startsWith("europe/") ||
    tz.includes("vancouver") ||
    tz.includes("toronto") ||
    tz.includes("montreal")
  )
    return 48;
  if (tz.startsWith("america/")) {
    if (tz.includes("bogota") || tz.includes("lima") || tz.includes("caracas") || tz.includes("panama"))
      return 8;
    if (tz.includes("mexico") || tz.includes("havana")) return 21;
    return 40;
  }
  if (tz.startsWith("asia/")) {
    if (
      tz.includes("singapore") ||
      tz.includes("jakarta") ||
      tz.includes("bangkok") ||
      tz.includes("manila")
    )
      return 10;
    if (tz.includes("dubai") || tz.includes("kolkata") || tz.includes("riyadh")) return 24;
    return 36;
  }
  if (tz.startsWith("africa/")) return tz.includes("cairo") || tz.includes("casablanca") ? 31 : 5;
  return 45;
}

/** Day of year (1..366) in local calendar time. */
function dayOfYear(date: Date): number {
  const start = new Date(date.getFullYear(), 0, 0);
  const diff = date.getTime() - start.getTime();
  return clamp(Math.floor(diff / 86_400_000), 1, 366);
}

/** Approximate local sunrise and sunset hours (0..24) from day of year and latitude. */
export function solarWindow(date: Date, latitude: number): { sunrise: number; sunset: number } {
  const n = dayOfYear(date);
  const rad = Math.PI / 180;
  const declination = -23.44 * Math.cos((360 / 365) * (n + 10) * rad);
  const cosHourAngle = clamp(-Math.tan(latitude * rad) * Math.tan(declination * rad), -0.9, 0.9);
  const halfDayHours = Math.acos(cosHourAngle) / rad / 15;
  const solarNoon = 12.15;
  return {
    sunrise: clamp(solarNoon - halfDayHours, 4.2, 9.6),
    sunset: clamp(solarNoon + halfDayHours, 14.8, 20.4),
  };
}

/** Optional URL preview override (`?sky=HH:MM`) for inspecting specific hours without mutating system time. */
export function parseSkyOverride(search: string): number | null {
  const raw = new URLSearchParams(search).get("sky");
  if (!raw) return null;
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(raw.trim());
  if (!match) return null;
  return Number(match[1]) + Number(match[2]) / 60;
}

type PaletteSet = {
  night: [Rgb, Rgb, Rgb, Rgb];
  twilight: [Rgb, Rgb, Rgb, Rgb];
  day: [Rgb, Rgb, Rgb, Rgb];
};

const PALETTES: Record<SkyPaletteId, PaletteSet> = {
  christmas: {
    night: [
      [4, 14, 30],
      [10, 32, 60],
      [18, 52, 82],
      [24, 65, 92],
    ],
    twilight: [
      [18, 34, 68],
      [74, 64, 108],
      [182, 114, 102],
      [238, 174, 114],
    ],
    day: [
      [32, 74, 120],
      [74, 128, 178],
      [132, 176, 210],
      [186, 212, 232],
    ],
  },
  classic: {
    night: [
      [12, 14, 34],
      [22, 26, 62],
      [38, 39, 86],
      [56, 52, 98],
    ],
    twilight: [
      [44, 34, 86],
      [112, 68, 128],
      [208, 118, 122],
      [248, 186, 122],
    ],
    day: [
      [44, 88, 146],
      [92, 144, 198],
      [158, 194, 224],
      [224, 218, 216],
    ],
  },
};

/** Compute dynamic sky palette, celestial positions, and atmospheric layer grading. */
export function computeSkyState(
  date = new Date(),
  options: { timeZone?: string; hourOverride?: number | null; palette?: SkyPaletteId } = {},
): SkyState {
  const palette = PALETTES[options.palette ?? "christmas"];
  const timeZone = options.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const latitude = approximateLatitude(timeZone);
  const { sunrise, sunset } = solarWindow(date, latitude);
  const hour =
    options.hourOverride !== undefined && options.hourOverride !== null
      ? clamp(options.hourOverride, 0, 23.99)
      : date.getHours() + date.getMinutes() / 60;

  // Smooth daylight curve (0 at night, 1 during full winter day)
  const dawnRise = smoothstep(sunrise - 0.85, sunrise + 1.1, hour);
  const duskFall = 1 - smoothstep(sunset - 1.1, sunset + 0.85, hour);
  const daylight = clamp(dawnRise * duskFall, 0, 1);

  // Twilight bell peaking near sunrise and sunset
  const dawnGlow = Math.exp(-(((hour - sunrise) / 0.82) ** 2));
  const duskGlow = Math.exp(-(((hour - sunset) / 0.88) ** 2));
  const twilight = clamp(Math.max(dawnGlow, duskGlow), 0, 1);

  let phase: SkyPhase = "night";
  if (dawnGlow >= 0.5 && hour <= 12) phase = "dawn";
  else if (duskGlow >= 0.5 && hour > 12) phase = "dusk";
  else if (daylight >= 0.5) phase = "day";

  // Sun travels east -> west across the scenic upper sky (34% -> 86%), dipping behind mountains at horizon
  const dayDuration = Math.max(4, sunset - sunrise);
  const sunProgress = clamp((hour - sunrise) / dayDuration, -0.18, 1.18);
  const sunArc = Math.sin(clamp(sunProgress, 0, 1) * Math.PI);
  const sunX = 35 + clamp(sunProgress, 0, 1) * 51;
  const sunY = 47 - sunArc * 35;
  const sunOpacity = clamp(
    smoothstep(sunrise - 0.45, sunrise + 0.35, hour) *
      (1 - smoothstep(sunset - 0.35, sunset + 0.45, hour)),
    0,
    1,
  );
  const sunScale = lerp(1.16, 0.94, sunArc);

  // Moon arcs cleanly across the night sky from sunset through next sunrise
  const nightDuration = 24 - dayDuration;
  const hoursSinceSunset = (hour - sunset + 24) % 24;
  const moonProgress = clamp(hoursSinceSunset / nightDuration, 0, 1);
  const isNightArc = hoursSinceSunset <= nightDuration;
  const moonArc = isNightArc ? Math.sin(moonProgress * Math.PI) : 0;
  const moonX = 38 + moonProgress * 46;
  const moonY = 46 - moonArc * 34;
  const moonOpacity = isNightArc
    ? clamp(smoothstep(0, 0.08, moonProgress) * (1 - smoothstep(0.92, 1, moonProgress)), 0, 1) *
      lerp(1, 0.25, daylight)
    : 0;

  const starOpacity = clamp((1 - daylight * 1.35) * (1 - twilight * 0.52), 0, 0.96);

  // Blend night -> day base, then warm horizon/mid sky during twilight
  const baseTop = mixColor(palette.night[0], palette.day[0], daylight);
  const baseMid = mixColor(palette.night[1], palette.day[1], daylight);
  const baseLow = mixColor(palette.night[2], palette.day[2], daylight);
  const baseHorizon = mixColor(palette.night[3], palette.day[3], daylight);

  const skyTop = mixColor(baseTop, palette.twilight[0], twilight * 0.55);
  const skyMid = mixColor(baseMid, palette.twilight[1], twilight * 0.72);
  const skyLow = mixColor(baseLow, palette.twilight[2], twilight * 0.85);
  const skyHorizon = mixColor(baseHorizon, palette.twilight[3], twilight * 0.92);

  // Harmonized atmospheric grading so painted village/mountains/pines match the sky naturally
  const mountainBrightness = lerp(0.58, 1.03, daylight) + twilight * 0.08;
  const mountainSepia = twilight * 0.16;
  const villageBrightness = lerp(0.84, 1.03, daylight) + twilight * 0.04;
  const pineBrightness = lerp(0.66, 0.95, daylight) + twilight * 0.04;
  const treeGlow = clamp(lerp(0.95, 0.34, daylight) + twilight * 0.14, 0.3, 1);

  const style = {
    "--sky-top": rgbCss(skyTop),
    "--sky-mid": rgbCss(skyMid),
    "--sky-low": rgbCss(skyLow),
    "--sky-horizon": rgbCss(skyHorizon),
    "--star-opacity": starOpacity.toFixed(3),
    "--sun-x": `${sunX.toFixed(2)}%`,
    "--sun-y": `${sunY.toFixed(2)}%`,
    "--sun-opacity": sunOpacity.toFixed(3),
    "--sun-scale": sunScale.toFixed(3),
    "--sun-core": rgbCss(mixColor([255, 212, 138], [255, 249, 228], sunArc)),
    "--sun-halo": rgbCss(mixColor([244, 138, 72], [255, 224, 152], sunArc), 0.72),
    "--moon-x": `${moonX.toFixed(2)}%`,
    "--moon-y": `${moonY.toFixed(2)}%`,
    "--moon-opacity": moonOpacity.toFixed(3),
    "--mountain-filter": `brightness(${mountainBrightness.toFixed(2)}) sepia(${mountainSepia.toFixed(2)}) saturate(${(1 + twilight * 0.12).toFixed(2)})`,
    "--village-filter": `brightness(${villageBrightness.toFixed(2)}) contrast(${lerp(1.05, 0.98, daylight).toFixed(2)})`,
    "--pine-filter": `brightness(${pineBrightness.toFixed(2)}) contrast(${lerp(1.04, 0.98, daylight).toFixed(2)})`,
    "--tree-glow": treeGlow.toFixed(2),
    "--water-tint": rgbCss(skyLow, lerp(0.42, 0.24, daylight)),
    "--water-glint": rgbCss(skyHorizon, lerp(0.28, 0.36, daylight) + twilight * 0.22),
  } as CSSProperties;

  return {
    phase,
    hour,
    sunrise,
    sunset,
    daylight,
    twilight,
    sun: { x: sunX, y: sunY, opacity: sunOpacity, scale: sunScale },
    moon: { x: moonX, y: moonY, opacity: moonOpacity },
    starOpacity,
    style,
  };
}
