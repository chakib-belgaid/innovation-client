import { test, expect } from "@playwright/test";
import { position } from "./table.fixture";
import { playerName, seatOrder, type Catalog } from "../src/model";

for (const width of [1440, 390]) {
  test(`claimed achievements match player colors and labels across all sets at ${width}px`, async ({
    page,
  }) => {
    const game = position();
    const catalog: Catalog = await (await page.request.get("/api/catalog")).json();
    const store = game.view.store;
    game.view.seats = [...seatOrder];
    game.extensions = ["unseen", "echoes"];
    store.specials = {
      you: ["wonder", "unseen-anonymity"],
      bot: ["empire", "echoes-destiny"],
      bot2: ["universe", "unseen-zen"],
      bot3: ["world", "echoes-wealth"],
    };
    const owned = Object.values(store.specials).flat();
    store.specialPool = Object.keys(catalog.special).filter(
      (id) => !owned.includes(id) && id !== "unseen-mystery",
    );
    await page.route("**/api/game", (route) => route.fulfill({ json: game }));
    await page.setViewportSize({ width, height: width > 500 ? 900 : 844 });
    await page.goto("/#play");
    const open = async () => {
      await page.getByRole("button", { name: "Achievements", exact: true }).click();
      await expect(page.locator(".special")).toHaveCount(15);
      await page
        .locator(".special img")
        .evaluateAll((images) => Promise.all(images.map((i) => (i as HTMLImageElement).decode())));
    };
    await open();
    const colors = new Map<string, string>();
    for (const seat of game.view.seats) {
      const rows = page.locator(`.special[data-player="${seat}"]`);
      await expect(rows).toHaveCount(2);
      const color = await rows.first().evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(color).not.toBe("rgba(0, 0, 0, 0)");
      colors.set(seat, color);
      for (const id of store.specials[seat] ?? []) {
        const row = page.locator(`[data-special="${id}"]`);
        await expect(row.locator(".special-state")).toHaveText(playerName[seat]);
        await expect(row.locator("svg")).toHaveCount(1);
        await expect(row).toHaveCSS("background-color", color);
      }
    }
    expect(new Set(colors.values()).size).toBe(4);
    for (const [id, state] of [
      ["monument", "Available"],
      ["unseen-mystery", "Removed"],
    ]) {
      const row = page.locator(`[data-special="${id}"]`);
      await expect(row.locator(".special-state")).toHaveText(state);
      await expect(row).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    }
    await page
      .locator("dialog h3")
      .last()
      .evaluate((el) => el.scrollIntoView({ block: "start" }));
    expect(await page.locator(".dialog-body").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
    await page.screenshot({ path: `.data/claimed-${width}.png` });
    await page.reload();
    await open();
    for (const [seat, color] of colors)
      await expect(page.locator(`.special[data-player="${seat}"]`).first()).toHaveCSS(
        "background-color",
        color,
      );
  });
}
