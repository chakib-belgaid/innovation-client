import { expect, test } from "@playwright/test";
import { position } from "./table.fixture";
import type { Catalog } from "../src/model";

for (const width of [1440, 390]) {
  test(`printed slots, splay geometry and compact totals at ${width}px`, async ({ page }) => {
    const game = position();
    const catalog: Catalog = await (await page.request.get("/api/catalog")).json();
    await page.route("**/api/game", (route) => route.fulfill({ json: game }));
    await page.setViewportSize({ width, height: width > 500 ? 900 : 844 });
    await page.goto("/#play");
    const table = page.locator(".mine");
    await expect(table.locator(".stack")).toHaveCount(5);
    await page.evaluate(() => document.fonts.ready);
    const counts: Record<string, number> = {};
    for (const p of game.view.piles.filter((p) => p.zone === "board" && p.seat === "you")) {
      const stack = table.locator(`[data-color="${p.key}"]`);
      const allowed = catalog.visible[p.attrs.splay ?? "none"];
      const expected =
        p.cards?.flatMap((id, i, ids) =>
          catalog.cards[id].slots.filter(
            (s) => s.icon !== null && (i === ids.length - 1 || allowed.includes(s.slot)),
          ),
        ) ?? [];
      for (const s of expected)
        if (s.icon && s.icon !== "hex") counts[s.icon] = (counts[s.icon] ?? 0) + 1;
      const rendered = await stack
        .locator("[data-slot]")
        .evaluateAll((nodes) => nodes.map((el) => el.getAttribute("data-slot")));
      expect(rendered).toEqual(expected.map((s) => s.slot));
      const geometry = await stack.evaluate((el) => {
        const layers = el.querySelectorAll(".layer");
        const b = layers[0].getBoundingClientRect();
        const t = layers[layers.length - 1].getBoundingClientRect();
        return [Math.sign(t.x - b.x), Math.sign(b.y - t.y)];
      });
      const directions: Record<string, number[]> = {
        none: [0, 0],
        left: [-1, 0],
        right: [1, 0],
        up: [0, 1],
        aslant: [1, 1],
      };
      expect(geometry).toEqual(directions[p.attrs.splay ?? "none"]);
      const occluded = await stack.evaluate((el) => {
        const layers = Array.from(el.querySelectorAll(".layer"));
        return layers.some((layer, i) =>
          Array.from(layer.querySelectorAll("[data-slot]")).some((slot) => {
            const s = slot.getBoundingClientRect();
            const card = layer.getBoundingClientRect();
            const name = slot.getAttribute("data-slot") ?? "";
            const x = s.left + s.width / 2,
              y = s.top + s.height / 2;
            if (name.startsWith("top") !== y < card.top + card.height / 2) return true;
            if (name.endsWith("Left") && x > card.left + card.width / 3) return true;
            if (name.endsWith("Right") && x < card.right - card.width / 3) return true;
            if (name.endsWith("Center") && Math.abs(x - card.left - card.width / 2) > 1) return true;
            return layers.slice(i + 1).some((l) => {
              const r = l.getBoundingClientRect();
              return x > r.left && x < r.right && y > r.top && y < r.bottom;
            });
          }),
        );
      });
      expect(occluded).toBe(false);
    }
    const totals = () =>
      table
        .locator("[data-icon]")
        .evaluateAll((nodes) =>
          Object.fromEntries(
            nodes.map((el) => [el.getAttribute("data-icon"), Number(el.lastChild?.textContent)]),
          ),
        );
    expect(await totals()).toEqual(counts);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.screenshot({ path: `.data/splay-${width}.png`, fullPage: true });
    await page.getByRole("button", { name: "Compact view" }).click();
    await expect(table.locator("[data-slot]")).toHaveCount(0);
    expect(await totals()).toEqual(counts);
    await page.reload();
    await expect(page.getByRole("button", { name: "Compact view" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.screenshot({ path: `.data/compact-${width}.png`, fullPage: true });
    await table.getByRole("button", { name: "You · Writing" }).click();
    await expect(page.locator(".stack-inspector .under")).toHaveCount(2);
    await page.screenshot({ path: `.data/inspect-${width}.png`, fullPage: true });
  });
}
