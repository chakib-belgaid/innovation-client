import { expect, test } from "@playwright/test";
import { pile } from "../src/model";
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
