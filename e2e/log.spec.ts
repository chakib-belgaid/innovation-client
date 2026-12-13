import { expect, test } from "@playwright/test";
import { pile } from "../src/model";
import { position } from "./table.fixture";

test("pending choice instructions expire after the response, including in history", async ({ page }) => {
  const initial = position();
  const waiting = structuredClone(initial);
  waiting.streamSeq++;
  waiting.view.pending = { seat: "bot", own: false, prompt: "B012.pick" };
  waiting.legalActions = [];
  waiting.history.unshift("You activated Writing.");
  const resolved = structuredClone(waiting);
  resolved.streamSeq++;
  resolved.view.pending = null;
  resolved.legalActions = initial.legalActions;
  let finish: () => void = () => {};
  const decision = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let step = 0;
  await page.route("**/api/game", (route) => route.fulfill({ json: step ? resolved : initial }));
  await page.route("**/api/move", async (route) => {
    if (++step === 1) return route.fulfill({ json: waiting });
    await decision;
    return route.fulfill({ json: resolved });
  });
  await page.goto("/#play");
  await page.getByRole("button", { name: "You · Writing" }).click();
  await page.getByRole("button", { name: "Activate dogma" }).click();
  const log = page.getByRole("log");
  await expect(log).toContainText("Waiting for Atlas.");
  finish();
  await expect(log).toContainText("Atlas responded to Writing.");
  await expect(log).not.toContainText("Waiting for Atlas.");
  await page.reload();
  await page.getByRole("button", { name: "Open full game log" }).click();
  await expect(page.getByRole("dialog")).toContainText("Atlas responded to Writing.");
  await expect(page.getByRole("dialog")).not.toContainText("Waiting for Atlas.");
});

for (const width of [1440, 390]) {
  test(`clickable log cards and all six card family highlights at ${width}px`, async ({ page }) => {
    const game = position();
    game.extensions = ["unseen", "echoes", "cities", "artifacts", "figures"];
    game.view.store.target = 11;
    // Place color-matched cards from all 6 families on the table: Base, Unseen, Echoes, Cities, Artifacts, Figures.
    const red = pile(game.view, "board", "you", "red");
    red.cards = ["B001", "C001"]; // Base (Archery) under Cities (Athens)
    red.count = 2;
    const yellow = pile(game.view, "board", "you", "yellow");
    yellow.cards = ["E004", "U004"]; // Echoes (Chopsticks) under Unseen (Handshake)
    yellow.count = 2;
    const green = pile(game.view, "board", "you", "green");
    green.cards = ["A007", "F007"]; // Artifacts (Priest-king) under Figures (Hatshepsut)
    green.count = 2;
    const purple = pile(game.view, "board", "you", "purple");
    purple.cards = ["E013"]; // Echoes (Bell)
    purple.count = 1;
    const hand = pile(game.view, "hand", "you");
    hand.cards = ["B010", "U001", "E001", "C004", "A013", "F001"];
    hand.count = hand.cards.length;
    game.history = [
      "Atlas melded Hammurabi.",
      "You activated Writing.",
      "You showcased Mask of Warka and activated its dogma.",
      "Atlas melded Athens.",
      "You drew a card.",
    ];
    await page.route("**/api/game", (route) => route.fulfill({ json: game }));
    await page.setViewportSize({ width, height: width > 500 ? 900 : 844 });
    await page.goto("/#play");
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((img) => img.decode()));
    });

    // Verify all 6 card family badges render distinctly on cards without overflowing their card faces.
    for (const [family, label] of [
      ["base", "Base"],
      ["unseen", "Unseen"],
      ["echoes", "Echoes"],
      ["cities", "Cities"],
      ["artifacts", "Artifacts"],
      ["figures", "Figures"],
    ]) {
      const badge = page
        .locator(`.face[data-set="${family}"] > .set-badge[data-set="${family}"]`)
        .first();
      await expect(badge).toBeVisible();
      await expect(badge).toHaveText(label);
    }
    const badgeOverflows = await page.locator(".mine .face > .set-badge").evaluateAll((nodes) =>
      nodes.some((el) => {
        const badge = el.getBoundingClientRect();
        const face = el.parentElement?.getBoundingClientRect();
        return !face || el.scrollWidth > Math.ceil(el.clientWidth) + 1 || badge.right > face.right + 1;
      }),
    );
    expect(badgeOverflows).toBe(false);

    // Verify Cities printed slots (topCenter, topRight, etc.) do not clip or occlude on the board.
    const citiesOccluded = await page.locator('.mine [data-color="red"]').evaluate((el) => {
      const layer = el.querySelector(".layer.top");
      if (!layer) return true;
      const card = layer.getBoundingClientRect();
      return Array.from(layer.querySelectorAll("[data-slot]")).some((slot) => {
        const s = slot.getBoundingClientRect();
        const name = slot.getAttribute("data-slot") ?? "";
        const x = s.left + s.width / 2,
          y = s.top + s.height / 2;
        if (name.startsWith("top") !== y < card.top + card.height / 2) return true;
        if (name.endsWith("Left") && x > card.left + card.width / 3) return true;
        if (name.endsWith("Right") && x < card.right - card.width / 3) return true;
        if (name.endsWith("Center") && Math.abs(x - card.left - card.width / 2) > 1.5) return true;
        return false;
      });
    });
    expect(citiesOccluded).toBe(false);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.screenshot({ path: `.data/families-board-${width}.png`, fullPage: true });

    // Click a card name directly in the live log -> opens read-only Card details with dogma/karma.
    const liveLog = page.getByRole("log");
    await liveLog.getByRole("button", { name: "Read Hammurabi" }).click();
    const cardDialog = page.getByRole("dialog", { name: "Card details" });
    await expect(cardDialog).toBeVisible();
    await expect(cardDialog.locator(".face.full")).toHaveAttribute("data-set", "figures");
    await expect(cardDialog.locator(".effects")).toContainText("Karma");
    await expect(cardDialog.getByRole("button", { name: /Activate|Meld/ })).toHaveCount(0);
    await page.screenshot({ path: `.data/log-card-modal-${width}.png` });
    await cardDialog.getByRole("button", { name: "Close" }).click();
    await expect(cardDialog).toBeHidden();

    // On desktop, also click the thumbnail image directly in the live log.
    if (width > 1040) {
      await liveLog.getByRole("button", { name: "View Writing card" }).click();
      await expect(cardDialog).toBeVisible();
      await expect(cardDialog.locator(".face.full")).toHaveAttribute("data-set", "base");
      await expect(cardDialog.locator(".effects")).toContainText("Draw a");
      await expect(cardDialog.getByRole("button", { name: /Activate|Meld/ })).toHaveCount(0);
      await cardDialog.getByRole("button", { name: "Close" }).click();
      await expect(cardDialog).toBeHidden();
    }

    // Open full Match history modal, click a thumbnail there, verify stacking & return to Match history.
    await page.getByRole("button", { name: "Open full game log" }).click();
    const historyDialog = page.getByRole("dialog", { name: "Match history" });
    await expect(historyDialog).toBeVisible();
    await historyDialog.getByRole("button", { name: "View Mask of Warka card" }).click();
    await expect(cardDialog).toBeVisible();
    await expect(cardDialog.locator(".face.full")).toHaveAttribute("data-set", "artifacts");
    await expect(cardDialog.locator(".face.full > .set-badge")).toHaveText("Artifacts");
    await cardDialog.getByRole("button", { name: "Close" }).click();
    await expect(cardDialog).toBeHidden();
    await expect(historyDialog).toBeVisible();
    await historyDialog.getByRole("button", { name: "Close" }).click();

    // Check stack inspector shows distinct family pills for mixed stacks.
    await page.locator('.mine [data-color="green"]').click();
    const stackDialog = page.getByRole("dialog", { name: "Green stack" });
    await expect(stackDialog.locator('.choices .set-badge[data-set="figures"]')).toHaveText("Figures");
    await expect(stackDialog.locator('.choices .set-badge[data-set="artifacts"]')).toHaveText(
      "Artifacts",
    );
    await page.screenshot({ path: `.data/families-stack-${width}.png` });
    await stackDialog.getByRole("button", { name: "Close" }).click();
  });
}
