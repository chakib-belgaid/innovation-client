import { describe, expect, test } from "bun:test";
import { approximateLatitude, computeSkyState, parseSkyOverride, solarWindow } from "../src/sky";

describe("Christmas celestial sky", () => {
  const winterDate = new Date(2026, 11, 13, 12, 0);
  const summerDate = new Date(2026, 5, 21, 12, 0);

  test("approximates northern vs southern hemisphere winter day lengths", () => {
    const paris = solarWindow(winterDate, approximateLatitude("Europe/Paris"));
    const sydney = solarWindow(winterDate, approximateLatitude("Australia/Sydney"));
    const parisSummer = solarWindow(summerDate, approximateLatitude("Europe/Paris"));
    expect(paris.sunset - paris.sunrise).toBeLessThan(9.5);
    expect(sydney.sunset - sydney.sunrise).toBeGreaterThan(13);
    expect(parisSummer.sunset - parisSummer.sunrise).toBeGreaterThan(14);
  });

  test("positions sun high during winter day and moon high during night", () => {
    const noon = computeSkyState(winterDate, { timeZone: "Europe/Paris", hourOverride: 12.2 });
    const midnight = computeSkyState(winterDate, { timeZone: "Europe/Paris", hourOverride: 23.5 });

    expect(noon.phase).toBe("day");
    expect(noon.sun.opacity).toBeGreaterThan(0.95);
    expect(noon.sun.y).toBeLessThan(20);
    expect(noon.moon.opacity).toBe(0);
    expect(noon.starOpacity).toBe(0);

    expect(midnight.phase).toBe("night");
    expect(midnight.sun.opacity).toBe(0);
    expect(midnight.moon.opacity).toBeGreaterThan(0.9);
    expect(midnight.moon.y).toBeLessThan(22);
    expect(midnight.starOpacity).toBeGreaterThan(0.8);
  });

  test("produces warm dawn and dusk transitions around local sunrise and sunset", () => {
    const { sunrise, sunset } = solarWindow(winterDate, approximateLatitude("Europe/Paris"));
    const dawn = computeSkyState(winterDate, { timeZone: "Europe/Paris", hourOverride: sunrise });
    const dusk = computeSkyState(winterDate, { timeZone: "Europe/Paris", hourOverride: sunset });

    expect(dawn.phase).toBe("dawn");
    expect(dawn.twilight).toBeGreaterThan(0.9);
    expect(dusk.phase).toBe("dusk");
    expect(dusk.twilight).toBeGreaterThan(0.9);
  });

  test("supports distinct Classic dusk/night palette alongside Christmas", () => {
    const { sunset } = solarWindow(winterDate, approximateLatitude("Europe/Paris"));
    const xmasDusk = computeSkyState(winterDate, {
      timeZone: "Europe/Paris",
      hourOverride: sunset,
      palette: "christmas",
    });
    const classicDusk = computeSkyState(winterDate, {
      timeZone: "Europe/Paris",
      hourOverride: sunset,
      palette: "classic",
    });
    expect(classicDusk.phase).toBe("dusk");
    expect((classicDusk.style as Record<string, string>)["--sky-mid"]).not.toBe(
      (xmasDusk.style as Record<string, string>)["--sky-mid"],
    );
    expect((classicDusk.style as Record<string, string>)["--water-tint"]).toBeDefined();
  });

  test("parses valid ?sky=HH:MM overrides and rejects malformed input", () => {
    expect(parseSkyOverride("?sky=07:30")).toBeCloseTo(7.5);
    expect(parseSkyOverride("?sky=23:15")).toBeCloseTo(23.25);
    expect(parseSkyOverride("?sky=25:00")).toBeNull();
    expect(parseSkyOverride("?sky=noon")).toBeNull();
    expect(parseSkyOverride("")).toBeNull();
  });
});
