import { expect, test } from "@playwright/test";
import { type Game, type Catalog, type Extension, pile, promptName, extensions } from "../src/model";

const options: Extension[][] = [[], ["unseen"], ["echoes"], ["unseen", "echoes"]];
for (const width of [1440, 390]) {
  test(`choose and resume each extension combination at ${width}px`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("response", (response) => {
      if (response.status() >= 400) errors.push(response.url());
    });
    await page.setViewportSize({ width, height: width > 500 ? 900 : 844 });
    const catalog: Catalog = await (await page.request.get("/api/catalog")).json();
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const state = async (): Promise<Game> => (await page.request.get("/api/game")).json();
    const capture = async (name: string) => {
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          [...document.images].filter((i) => i.loading !== "lazy").map((i) => i.decode()),
        );
      });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await page.screenshot({ path: `.data/${name}-${width}.png`, fullPage: true });
    };
    await page.goto("/");
    let old = "";
    for (const enabled of options) {
      await button("New Game").click();
      const picker = page.getByRole("dialog", { name: "New Game" });
      await expect(picker).toBeVisible();
      if (!old) {
        await expect(picker).toContainText("Base only");
        await capture("extensions");
      }
      for (const id of extensions) {
        const option = button(promptName(id));
        if (((await option.getAttribute("aria-pressed")) === "true") !== enabled.includes(id))
          await option.click();
        await expect(option).toHaveAttribute("aria-pressed", String(enabled.includes(id)));
        const { available, total } = catalog.sets[id];
        await expect(option).toContainText(`${available} of ${total} cards available`);
      }
      const n = enabled.reduce(
        (acc, id) => acc + catalog.sets[id].available,
        catalog.sets.base.available,
      );
      await expect(picker.getByRole("status")).toContainText(`${n} cards`);
      if (enabled.length === 2) await capture("both");
      const response = page.waitForResponse("**/api/new");
      await button(old ? "Replace game" : "Start game").click();
      const res = await response;
      expect(res.ok()).toBe(true);
      const game: Game = await res.json();
      expect(game.extensions).toEqual(enabled);
      expect(game.view.matchId).not.toBe(old);
      expect(game.view.store.target).toBe(6 + enabled.length);
      expect(pile(game.view, "hand", "bot").cards).toBeUndefined();
      old = game.view.matchId;
      await expect(page.locator(".opener")).toHaveCount(2);
      await page.reload();
      await expect(page.locator(".opener")).toHaveCount(2);
      expect((await state()).extensions).toEqual(enabled);
      if (enabled.length === 2) await capture("expanded-opening");
      await button("Main menu").click();
      await button("New Game").click();
      await button("Unseen").click();
      await page.keyboard.press("Escape");
      expect((await state()).view.matchId).toBe(old);
      await page.getByRole("button", { name: /^Continue/ }).click();
      await expect(page.locator(".opener")).toHaveCount(2);
      await page.locator(".opener").first().click();
      await expect(page.locator(".mine .stack").first()).toBeVisible();
      if (enabled.length === 2) await capture("expanded-board");
      await button("Main menu").click();
    }
    expect(errors).toEqual([]);
  });
}
