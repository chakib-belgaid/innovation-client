import { expect, test } from "@playwright/test";
import { playerName, seatOrder, type Game } from "../src/model";
import { position } from "./table.fixture";

for (const width of [1440, 390]) {
  test(`Hitchhiking names each opponent and submits the selected seat at ${width}px`, async ({
    page,
  }) => {
    const game = position();
    game.view.seats = [...seatOrder];
    game.extensions = ["unseen"];
    const prompt = "U081.choose_hitchhiker";
    game.view.pending = { own: true, seat: "you", prompt };
    const options = seatOrder.slice(1).map((id) => ({ id, enabled: true }));
    game.legalActions = [
      { type: "answer", choice: { prompt, options, min: 1, max: 1, ordered: false } },
    ];
    await page.route("**/api/game", (route) => route.fulfill({ json: game }));
    await page.route("**/api/move", (route) => route.fulfill({ json: position() }));
    await page.setViewportSize({ width, height: width > 500 ? 900 : 844 });
    await page.goto("/#play");
    const choices = page.locator(".choices button");
    await expect(choices).toHaveText(["Atlas", "Sage", "Iris"]);
    for (const { id } of options) {
      const target = page.getByRole("button", { name: playerName[id], exact: true });
      await expect(target).toHaveAttribute("data-player", id);
      await expect(target.locator("svg")).toHaveCount(1);
    }
    await page.getByRole("button", { name: "Iris", exact: true }).click();
    await page.screenshot({ path: `.data/hitchhiking-${width}.png` });
    const move = page.waitForRequest("**/api/move");
    await page.getByRole("button", { name: "Confirm choice" }).click();
    expect((await move).postDataJSON().selected).toEqual(["bot3"]);
  });

  test(`new game, private openings and opponent boards at ${width}px`, async ({ page }) => {
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width, height: width > 500 ? 900 : 844 });
    const capture = async (name: string) => {
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].map((img) => img.decode()));
      });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await page.screenshot({ path: `.data/${name}-${width}.png`, fullPage: true });
    };
    const game = async (): Promise<Game> => (await page.request.get("/api/game")).json();
    await page.goto("/");
    for (const count of [3, 4]) {
      await button("New Game").click();
      await expect(button(`${count - 1} players`)).toHaveAttribute("aria-pressed", "true");
      await button(`${count} players`).click();
      await expect(page.locator(".lineup [data-player]")).toHaveCount(count);
      if (count === 4) {
        await button("Unseen").click();
        await button("Echoes").click();
        await capture("players");
      }
      const res = page.waitForResponse("**/api/new");
      await button(count === 3 ? "Start game" : "Replace game").click();
      const initial: Game = await (await res).json();
      expect(initial.view.seats).toEqual(seatOrder.slice(0, count));
      expect(initial.view.store.target).toBe(count === 3 ? 5 : 6);
      expect(initial.view.viewer).toBe("you");
      for (const p of initial.view.piles.filter((p) => p.seat !== "you" && p.zone === "hand"))
        expect(p.cards).toBeUndefined();
      await page.reload();
      await page.locator(".opener").first().click();
      await expect(page.locator(".mine .stack").first()).toBeVisible();
      await expect
        .poll(async () => (await game()).legalActions.length, { timeout: 15000 })
        .toBeGreaterThan(0);
      if (await page.getByRole("dialog").isVisible()) await page.keyboard.press("Escape");
      await expect(page.locator(".opponent-tabs button")).toHaveCount(count - 1);
      await button("Match history").click();
      for (const seat of initial.view.seats)
        await expect(page.getByRole("dialog")).toContainText(`${playerName[seat]} opened with`);
      await button("Close").click();
      for (const seat of initial.view.seats.slice(1)) {
        const name = playerName[seat];
        await button(`View ${name}’s board`).click();
        await expect(page.getByRole("region", { name: `${name} board` })).toBeVisible();
        await expect(page.locator(".opponent")).toHaveAttribute("data-player", seat);
      }
      if (count === 4) await capture("four");
      await page.reload();
      await expect(page.locator(".opponent-tabs button")).toHaveCount(count - 1);
      expect((await game()).view.matchId).toBe(initial.view.matchId);
      if (await page.getByRole("dialog").isVisible()) await page.keyboard.press("Escape");
      await button("Main menu").click();
    }
    expect(errors).toEqual([]);
  });
}
