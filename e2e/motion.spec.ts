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
