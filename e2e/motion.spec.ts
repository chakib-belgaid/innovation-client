import { expect, test } from "@playwright/test";
import { pile } from "../src/model";
import { approximateLatitude, solarWindow } from "../src/sky";
import { position } from "./table.fixture";

for (const mode of ["human", "bot", "reduced"]) {
  test(`draw effects · ${mode}`, async ({ page }) => {
    const initial = position();
    const bot = mode === "bot";
    if (bot) {
      initial.legalActions = [];
      initial.view.store.turn.active = 1;
    }
    const next = structuredClone(initial);
    next.streamSeq++;
    const hand = pile(next.view, "hand", bot ? "bot" : "you");
    hand.count++;
    if (!bot) hand.cards?.push("B027");
    pile(next.view, "deck", undefined, "3").count--;
    next.legalActions = [{ type: "draw", age: 3 }];
    const player = bot ? "Atlas" : "You";
    next.history.unshift(`${player} drew a card.`);
    await page.route("**/api/game", (route) => route.fulfill({ json: initial }));
    await page.route("**/api/move", (route) => route.fulfill({ json: next }));
    await page.emulateMedia({ reducedMotion: mode === "reduced" ? "reduce" : "no-preference" });
    // Freeze a genuine flight half way, independent of how fast the test runner paints.
    await page.addInitScript(() => {
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...args) {
        const a = animate.apply(this, args);
        if (this.classList.contains("flying")) {
          a.pause();
          a.currentTime = 170;
        }
        return a;
      };
    });
    await page.goto("/#play");
    if (!bot) await page.getByRole("button", { name: "Draw · Age 3" }).click();
    await expect(page.getByRole("log")).toContainText(`${player} drew from Age 3.`);
    const flight = page.locator(".flying");
    if (mode === "reduced") {
      await expect(flight).toHaveCount(0);
      await expect(page.locator(".hand-cards [data-card=B027]")).toBeVisible();
      return;
    }
    await expect(flight).toHaveCSS("position", "fixed");
    await expect(flight).toHaveCSS("pointer-events", "none");
    await expect(flight).toHaveAttribute("aria-hidden", "true");
    if (bot) {
      await expect(flight).toHaveClass(/card-back/);
      await expect(flight).toBeEmpty();
    } else {
      await expect(flight.locator("img")).toHaveAttribute("src", "/art/B027.webp");
      await page.screenshot({ path: ".data/flight.png" });
    }
    await flight.evaluate((el) => el.getAnimations()[0].play());
    await expect(flight).toHaveCount(0);
  });
}

test("living main screen assets, ambient toggle, and reduced motion", async ({ page }) => {
  for (const path of ["/art/card-back.webp", "/art/astrolabe-halo.webp", "/art/celestial-rays.webp"]) {
    const res = await page.request.get(path);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("image/webp");
  }

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  await expect(page.locator(".astrolabe-halo")).toBeVisible();
  await expect(page.locator(".light-rays")).toBeVisible();

  const running = await page
    .locator(".astrolabe-halo")
    .evaluate((el) => el.getAnimations().map((a) => a.playState));
  expect(running.length).toBeGreaterThan(0);
  expect(running.every((state) => state === "running")).toBe(true);

  await page.screenshot({ path: ".data/menu-classic-desktop.png", fullPage: true });
  await page.getByRole("button", { name: "Christmas" }).click();
  await expect(page.locator('[data-theme="christmas"]')).toBeVisible();
  await page.waitForTimeout(420);
  await page.screenshot({ path: ".data/menu-christmas-desktop.png", fullPage: true });
  await page.getByRole("button", { name: "Classic" }).click();
  await expect(page.locator('[data-theme="classic"]')).toBeVisible();
  await page.waitForTimeout(420);

  const toggle = page.getByRole("button", { name: "Ambient motion" });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  const stillRunning = await page.evaluate(() =>
    document
      .getAnimations()
      .filter((a): a is CSSAnimation => a instanceof CSSAnimation && a.playState === "running")
      .map((a) => a.animationName),
  );
  expect(stillRunning).toEqual([]);

  // Scene switching stays immediately visible when ambient motion is paused.
  await page.getByRole("button", { name: "Next illustration" }).click();
  await expect(page.getByText("Empire", { exact: true })).toBeVisible();
  await expect(page.locator(".scene.active.empire")).toHaveCSS("opacity", "1");

  await page.reload();
  await expect(page.getByRole("button", { name: "Ambient motion" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await page.getByRole("button", { name: "Ambient motion" }).click();
  await expect(page.getByRole("button", { name: "Ambient motion" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  const reducedCount = await page.evaluate(() => document.getAnimations().length);
  expect(reducedCount).toBe(0);
});

test("layered Christmas scene responds to time of day, parallax, pause, and reduced motion", async ({
  page,
}) => {
  for (const path of [
    "/art/christmas-layer-mountains.webp",
    "/art/christmas-layer-village.webp",
    "/art/christmas-layer-tree.webp",
    "/art/christmas-layer-pines.webp",
    "/art/christmas-layer-moon.webp",
    "/art/christmas-layer-characters.webp",
  ]) {
    const res = await page.request.get(path);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("image/webp");
  }

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => localStorage.setItem("theme", "christmas"));

  await page.goto("/?sky=22:30");
  await expect(page.locator(".xmas-scene")).toHaveAttribute("data-sky-phase", "night");
  await expect(page.locator(".xmas-moon")).toHaveCSS("opacity", "1");
  await expect(page.locator(".xmas-characters-art")).toBeVisible();
  const xmasCharAnims = await page.locator(".xmas-characters-art").evaluate((el) =>
    el
      .getAnimations()
      .filter((a): a is CSSAnimation => a instanceof CSSAnimation && a.playState === "running")
      .map((a) => a.animationName),
  );
  expect(xmasCharAnims).toContain("characters-breathe");
  await page.waitForTimeout(350);
  const xmasDesktopChars = await page.locator(".xmas-characters-wrap").boundingBox();
  const xmasDesktopNav = await page.locator(".title-block nav").boundingBox();
  expect(xmasDesktopChars && xmasDesktopNav).toBeTruthy();
  if (xmasDesktopChars && xmasDesktopNav) {
    expect(xmasDesktopChars.x).toBeGreaterThan(xmasDesktopNav.x + xmasDesktopNav.width);
  }
  await page.screenshot({ path: ".data/xmas-night-desktop.png", fullPage: true });

  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const { sunset } = solarWindow(new Date(), approximateLatitude(tz));
  const totalMinutes = Math.round(sunset * 60);
  const duskHour = Math.floor(totalMinutes / 60) % 24;
  const duskMinute = totalMinutes % 60;
  const duskParam = `${String(duskHour).padStart(2, "0")}:${String(duskMinute).padStart(2, "0")}`;

  await page.goto(`/?sky=${duskParam}`);
  await expect(page.locator(".xmas-scene")).toHaveAttribute("data-sky-phase", "dusk");
  await page.waitForTimeout(350);
  await page.screenshot({ path: ".data/xmas-dusk-desktop.png", fullPage: true });

  await page.goto("/?sky=12:15");
  await expect(page.locator(".xmas-scene")).toHaveAttribute("data-sky-phase", "day");
  await expect(page.locator(".xmas-sun")).toHaveCSS("opacity", "1");
  await page.waitForTimeout(350);
  await page.screenshot({ path: ".data/xmas-day-desktop.png", fullPage: true });

  // Verify multi-depth parallax responds to pointer movement and resets when paused.
  await page.mouse.move(1200, 180);
  await page.waitForTimeout(120);
  const shiftedPines = await page
    .locator(".xmas-pines")
    .evaluate((el) => getComputedStyle(el).transform);
  const shiftedMountains = await page
    .locator(".xmas-mountains")
    .evaluate((el) => getComputedStyle(el).transform);
  expect(shiftedPines).not.toBe("none");
  expect(shiftedMountains).not.toBe("none");
  expect(shiftedPines).not.toBe(shiftedMountains);

  // Verify pause stops every animation on the layered Christmas scene and resets parallax.
  const toggle = page.getByRole("button", { name: "Ambient motion" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".xmas-pines")).toHaveCSS("transform", "none");
  const pausedRunning = await page.evaluate(() =>
    document
      .getAnimations()
      .filter((a): a is CSSAnimation => a instanceof CSSAnimation && a.playState === "running")
      .map((a) => a.animationName),
  );
  expect(pausedRunning).toEqual([]);
  await toggle.click();

  // Verify reduced motion leaves zero running animations and zero transitions on the Christmas scene.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  const reducedXmas = await page.evaluate(() => document.getAnimations().length);
  expect(reducedXmas).toBe(0);
  await expect(page.locator(".xmas-sky")).toHaveCSS("transition-duration", "0s");
  await expect(page.locator(".xmas-pines")).toHaveCSS("transition-duration", "0s");
  await expect(page.locator(".xmas-characters-art")).toHaveCSS("transition-duration", "0s");
  await expect(page.locator(".xmas-characters-bounce")).toHaveCSS("transition-duration", "0s");

  // Capture mobile portrait night, dusk, and day views for visual inspection.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?sky=22:30");
  await page.waitForTimeout(350);
  const xmasMobileChars = await page.locator(".xmas-characters-wrap").boundingBox();
  const xmasMobileHalo = await page.locator(".astrolabe-halo").boundingBox();
  expect(xmasMobileChars && xmasMobileHalo).toBeTruthy();
  if (xmasMobileChars && xmasMobileHalo) {
    expect(xmasMobileChars.y + xmasMobileChars.height).toBeLessThanOrEqual(xmasMobileHalo.y + 2);
  }
  await page.screenshot({ path: ".data/xmas-night-mobile.png", fullPage: true });
  await page.goto(`/?sky=${duskParam}`);
  await page.waitForTimeout(350);
  await page.screenshot({ path: ".data/xmas-dusk-mobile.png", fullPage: true });
  await page.goto("/?sky=12:15");
  await page.waitForTimeout(350);
  await page.screenshot({ path: ".data/xmas-day-mobile.png", fullPage: true });
});

test("layered Classic Wonder scene responds to time of day, parallax, carousel switching, pause, and reduced motion", async ({
  page,
}) => {
  for (const path of [
    "/art/wonder-layer-mountains.webp",
    "/art/wonder-layer-pagoda.webp",
    "/art/wonder-layer-blossom.webp",
    "/art/wonder-layer-characters.webp",
  ]) {
    const res = await page.request.get(path);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("image/webp");
  }

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => localStorage.setItem("theme", "classic"));

  await page.goto("/?sky=22:30");
  await expect(page.locator(".wonder-scene")).toHaveAttribute("data-sky-phase", "night");
  await expect(page.locator(".wonder-moon")).toHaveCSS("opacity", "1");
  await expect(page.locator(".wonder-characters-art")).toBeVisible();
  const wonderCharAnims = await page.locator(".wonder-characters-art").evaluate((el) =>
    el
      .getAnimations()
      .filter((a): a is CSSAnimation => a instanceof CSSAnimation && a.playState === "running")
      .map((a) => a.animationName),
  );
  expect(wonderCharAnims).toContain("characters-breathe");
  await page.waitForTimeout(350);
  const wonderDesktopChars = await page.locator(".wonder-characters-wrap").boundingBox();
  const wonderDesktopNav = await page.locator(".title-block nav").boundingBox();
  const wonderDesktopScenes = await page.locator(".scenes").boundingBox();
  expect(wonderDesktopChars && wonderDesktopNav && wonderDesktopScenes).toBeTruthy();
  if (wonderDesktopChars && wonderDesktopNav && wonderDesktopScenes) {
    expect(wonderDesktopChars.x).toBeGreaterThan(wonderDesktopNav.x + wonderDesktopNav.width);
    expect(wonderDesktopChars.y + wonderDesktopChars.height).toBeLessThan(wonderDesktopScenes.y);
  }
  await page.screenshot({ path: ".data/wonder-night-desktop.png", fullPage: true });

  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const { sunset } = solarWindow(new Date(), approximateLatitude(tz));
  const totalMinutes = Math.round(sunset * 60);
  const duskHour = Math.floor(totalMinutes / 60) % 24;
  const duskMinute = totalMinutes % 60;
  const duskParam = `${String(duskHour).padStart(2, "0")}:${String(duskMinute).padStart(2, "0")}`;

  await page.goto(`/?sky=${duskParam}`);
  await expect(page.locator(".wonder-scene")).toHaveAttribute("data-sky-phase", "dusk");
  await page.waitForTimeout(350);
  await page.screenshot({ path: ".data/wonder-dusk-desktop.png", fullPage: true });

  await page.goto("/?sky=12:15");
  await expect(page.locator(".wonder-scene")).toHaveAttribute("data-sky-phase", "day");
  await expect(page.locator(".wonder-sun")).toHaveCSS("opacity", "1");
  await expect(page.locator(".wonder-koi")).toHaveCount(3);
  await expect(page.locator(".wonder-ring")).toHaveCount(3);
  await page.waitForTimeout(350);
  await page.screenshot({ path: ".data/wonder-day-desktop.png", fullPage: true });

  // Verify multi-depth pointer parallax and pause reset.
  await page.mouse.move(1200, 180);
  await page.waitForTimeout(120);
  const shiftedBlossom = await page
    .locator(".wonder-blossom")
    .evaluate((el) => getComputedStyle(el).transform);
  const shiftedMountains = await page
    .locator(".wonder-mountains")
    .evaluate((el) => getComputedStyle(el).transform);
  expect(shiftedBlossom).not.toBe("none");
  expect(shiftedMountains).not.toBe("none");
  expect(shiftedBlossom).not.toBe(shiftedMountains);

  const toggle = page.getByRole("button", { name: "Ambient motion" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".wonder-blossom")).toHaveCSS("transform", "none");
  const pausedRunning = await page.evaluate(() =>
    document
      .getAnimations()
      .filter((a): a is CSSAnimation => a instanceof CSSAnimation && a.playState === "running")
      .map((a) => a.animationName),
  );
  expect(pausedRunning).toEqual([]);
  await toggle.click();

  // Verify carousel switching away from Wonder and back works cleanly.
  await page.getByRole("button", { name: "Next illustration" }).click();
  await expect(page.getByText("Empire", { exact: true })).toBeVisible();
  await expect(page.locator(".scene.active.empire")).toBeVisible();
  await page.getByRole("button", { name: "Previous illustration" }).click();
  await expect(page.getByText("Wonder", { exact: true })).toBeVisible();
  await expect(page.locator(".wonder-scene.active")).toBeVisible();

  // Verify reduced motion leaves zero running animations and zero transitions on Classic Wonder.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  const reducedWonder = await page.evaluate(() => document.getAnimations().length);
  expect(reducedWonder).toBe(0);
  for (const selector of [
    ".wonder-sky",
    ".wonder-layer",
    ".wonder-stars",
    ".wonder-sun",
    ".wonder-moon",
    ".wonder-mountains-art",
    ".wonder-pagoda-art",
    ".wonder-water-glaze",
    ".wonder-water-sheen",
    ".wonder-lantern-glow",
    ".wonder-characters-bounce",
    ".wonder-characters-art",
    ".wonder-blossom-art",
  ]) {
    await expect(page.locator(selector).first()).toHaveCSS("transition-duration", "0s");
  }

  // Capture mobile portrait night, dusk, and day screenshots for visual inspection.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/?sky=${duskParam}`);
  await page.waitForTimeout(350);
  const wonderMobileChars = await page.locator(".wonder-characters-wrap").boundingBox();
  const wonderMobileHalo = await page.locator(".astrolabe-halo").boundingBox();
  expect(wonderMobileChars && wonderMobileHalo).toBeTruthy();
  if (wonderMobileChars && wonderMobileHalo) {
    expect(wonderMobileChars.y + wonderMobileChars.height).toBeLessThanOrEqual(wonderMobileHalo.y + 2);
  }
  await page.screenshot({ path: ".data/wonder-dusk-mobile.png", fullPage: true });
  await page.goto("/?sky=22:30");
  await page.waitForTimeout(350);
  await page.screenshot({ path: ".data/wonder-night-mobile.png", fullPage: true });
  await page.goto("/?sky=12:15");
  await page.waitForTimeout(350);
  await page.screenshot({ path: ".data/wonder-day-mobile.png", fullPage: true });
});
