import { position } from "./table.fixture";
import { expect, test } from "@playwright/test";
import { type Game, type Catalog, type Extension, pile, promptName, extensions } from "../src/model";

const options: Extension[][] = [
  [],
  ["unseen"],
  ["echoes"],
  ["cities"],
  ["artifacts"],
  ["figures"],
  ["unseen", "echoes", "cities", "artifacts", "figures"],
];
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
    await button("Card Library").click();
    for (const id of extensions) {
      await page.getByLabel("Card set").selectOption(id);
      await expect(page.locator(".gallery button")).toHaveCount(catalog.sets[id].available);
    }
    await page.getByLabel("Age", { exact: true }).selectOption("0");
    await expect(page.locator(".gallery button")).toHaveCount(15);
    await button("Close").click();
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
      if (enabled.length === extensions.length) await capture("all-five");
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
      if (enabled.length === extensions.length) await capture("expanded-opening");
      await button("Main menu").click();
      await button("New Game").click();
      await button("Unseen").click();
      await page.keyboard.press("Escape");
      expect((await state()).view.matchId).toBe(old);
      await page.getByRole("button", { name: /^Continue/ }).click();
      await expect(page.locator(".opener")).toHaveCount(2);
      await page.locator(".opener").first().click();
      await expect(page.locator(".mine .stack").first()).toBeVisible();
      if (enabled.length === extensions.length) await capture("expanded-board");
      if (await page.locator("dialog[open]").count()) await page.keyboard.press("Escape");
      await button("Main menu").click();
    }
    expect(errors).toEqual([]);
  });
}

test("extension actions use the correct pile and keep secrets face down", async ({ page }) => {
  const game = position();
  game.extensions = ["unseen", "echoes"];
  const catalog: Catalog = await (await page.request.get("/api/catalog")).json();
  game.view.store.specialPool = Object.keys(catalog.special);
  game.view.store.target = 8;
  const red = pile(game.view, "board", "you", "red");
  red.cards = ["B001", "E001"];
  red.count = 2;
  game.view.piles.push(
    { zone: "unseenDeck", key: "1", count: 5, attrs: {} },
    { zone: "forecast", seat: "you", count: 1, cards: ["E030"], attrs: {} },
    { zone: "safe", seat: "you", count: 1, backs: [{ set: "unseen", age: 1 }], attrs: {} },
  );
  game.legalActions.push(
    { type: "achieve", age: 1, required: 5 },
    { type: "achieve", age: 1, fromSafeIndex: 0, required: 5 },
  );
  const index = game.legalActions.length - 1;
  await page.route("**/api/game", (route) => route.fulfill({ json: game }));
  await page.route("**/api/move", (route) =>
    route.fulfill({ json: { ...game, streamSeq: game.streamSeq + 1 } }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#play");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(button("Draw · Age 1")).toBeEnabled();
  await expect(button("Score: 1")).toBeVisible();
  await expect(page.locator(".mine .stack .bonus")).toHaveText("1");
  await button("Forecast · 1").click();
  await expect(page.locator("dialog .gallery img")).toHaveAttribute("src", "/art/E030.webp");
  await button("Close").click();
  await button("Safe · 1").click();
  await expect(page.locator("dialog .special")).toHaveCount(15);
  await expect(page.locator("dialog .secret-options img")).toHaveCount(0);
  await expect(page.locator(".claims button").first()).toBeEnabled();
  await expect(page.locator(".secret-options button")).toContainText("Unseen · Age 1");
  await page
    .locator("dialog .special img")
    .evaluateAll((images) => Promise.all(images.map((img) => (img as HTMLImageElement).decode())));
  await page.screenshot({ path: ".data/secret-390.png" });
  const move = page.waitForRequest("**/api/move");
  await page.locator(".secret-options button").click();
  expect((await move).postDataJSON().index).toBe(index);
});

for (const width of [1440, 390]) {
  test(`Echoes foresee choice shows full card effects, score badge, and larger icons at ${width}px`, async ({
    page,
  }) => {
    const game = position();
    game.extensions = ["echoes"];
    const catalog: Catalog = await (await page.request.get("/api/catalog")).json();
    const candidates = ["E004", "E013"];
    game.view.piles.push(
      { zone: "forecast", seat: "you", count: 2, cards: candidates, attrs: {} },
      { zone: "score", seat: "you", count: 2, cards: ["B001", "B016"], attrs: {} },
      { zone: "score", seat: "bot", count: 3, attrs: {} },
    );
    game.view.pending = { own: true, seat: "you", prompt: "echoes.promote" };
    game.legalActions = [
      {
        type: "answer",
        choice: {
          prompt: "echoes.promote",
          min: 0,
          max: 1,
          ordered: false,
          options: candidates.map((id) => ({ id, enabled: true })),
        },
      },
    ];
    await page.route("**/api/game", (route) => route.fulfill({ json: game }));
    await page.route("**/api/move", (route) =>
      route.fulfill({
        json: {
          ...game,
          streamSeq: game.streamSeq + 1,
          view: { ...game.view, pending: null },
          legalActions: [{ type: "draw", age: 1 }],
        },
      }),
    );
    await page.setViewportSize({ width, height: width > 500 ? 900 : 844 });
    await page.goto("/#play");
    await page.evaluate(() => document.fonts.ready);

    // Choice modal renders full Echoes cards with printed symbols and full effects.
    const dialog = page.getByRole("dialog", { name: "Foresee a card" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Promote from Forecast");
    const cards = dialog.locator(".choices.card-choices .choice-card");
    await expect(cards).toHaveCount(2);
    for (let i = 0; i < candidates.length; i++) {
      const id = candidates[i];
      const card = catalog.cards[id];
      const option = cards.nth(i);
      await expect(option.locator(".face.full")).toHaveAttribute("data-set", "echoes");
      await expect(option.locator(".symbols [data-slot]").first()).toBeVisible();
      for (const effect of card.effects) {
        await expect(option.locator(".effects")).toContainText(effect.text);
      }
    }
    await dialog
      .locator("img")
      .evaluateAll((imgs) => Promise.all(imgs.map((img) => (img as HTMLImageElement).decode())));
    await cards.nth(1).click();
    await expect(cards.nth(1)).toHaveAttribute("aria-pressed", "true");
    await expect(cards.nth(1).locator(".choice-pick")).toHaveText("Selected");
    const [top0, top1] = await dialog
      .locator(".choices.card-choices .choice-card .face.full")
      .evaluateAll((els) =>
        els.map(
          (el) =>
            el.getBoundingClientRect().top -
            (el.closest(".choice-card")?.getBoundingClientRect().top ?? 0),
        ),
      );
    expect(Math.abs(top1 - top0)).toBeLessThan(0.5);
    const dialogLayout = await dialog.evaluate((el) => {
      const body = el.querySelector(".dialog-body");
      const actions = el.querySelector(".choice-actions");
      if (!body || !actions) return null;
      const bodyRect = body.getBoundingClientRect();
      const actionsRect = actions.getBoundingClientRect();
      return {
        overflowX: body.scrollWidth - body.clientWidth,
        bottomOvershoot: actionsRect.bottom - bodyRect.bottom,
      };
    });
    expect(dialogLayout).not.toBeNull();
    expect(dialogLayout?.overflowX).toBeLessThanOrEqual(0);
    expect(dialogLayout?.bottomOvershoot).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.screenshot({ path: `.data/echoes-foresee-choice-${width}.png` });

    const move = page.waitForRequest("**/api/move");
    await dialog.getByRole("button", { name: "Confirm choice" }).click();
    expect((await move).postDataJSON().selected).toEqual([candidates[1]]);
    await expect(dialog).toBeHidden();

    // Score badge and scaled icons remain visible and crisp on both player and opponent boards.
    const myBadge = page.locator('.mine [data-stat="score"] .score-badge');
    const oppBadge = page.locator('.opponent [data-stat="score"] .score-badge');
    await expect(myBadge).toBeVisible();
    await expect(oppBadge).toBeVisible();
    const metrics = await page.evaluate(() => {
      const badge = document.querySelector('.mine [data-stat="score"] .score-badge');
      const totalSymbol = document.querySelector(".mine .totals .symbol");
      const slotSymbol = document.querySelector(".mine .stacks .symbol");
      let maxSymbolOverlap = 0;
      for (const face of document.querySelectorAll(".mine .stacks .face")) {
        const symbols = Array.from(face.querySelectorAll(".symbols .symbol")).map((el) =>
          el.getBoundingClientRect(),
        );
        for (let i = 0; i < symbols.length; i++) {
          for (let j = i + 1; j < symbols.length; j++) {
            const a = symbols[i];
            const b = symbols[j];
            const sameRow = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
            if (!sameRow) continue;
            const overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            if (overlap > maxSymbolOverlap) maxSymbolOverlap = overlap;
          }
        }
      }
      return {
        badgeW: badge?.getBoundingClientRect().width ?? 0,
        totalSymbolW: totalSymbol?.getBoundingClientRect().width ?? 0,
        slotSymbolW: slotSymbol?.getBoundingClientRect().width ?? 0,
        maxSymbolOverlap,
      };
    });
    expect(metrics.badgeW).toBeGreaterThanOrEqual(width > 500 ? 23 : 20);
    expect(metrics.totalSymbolW).toBeGreaterThanOrEqual(width > 500 ? 22 : 18);
    expect(metrics.slotSymbolW).toBeGreaterThanOrEqual(width > 500 ? 19 : 14);
    expect(metrics.maxSymbolOverlap).toBeLessThanOrEqual(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.screenshot({ path: `.data/table-icons-${width}.png`, fullPage: true });
  });

  test(`opponent bonus score and Telescope achievement labels render cleanly at ${width}px`, async ({
    page,
    request,
  }) => {
    const catalog = await (await request.get("/api/catalog")).json();
    const echoesBonuses = Object.values(
      catalog.cards as Record<
        string,
        {
          id: string;
          set: string;
          color: string;
          slots: { icon: string | null; bonus_points?: number | null }[];
        }
      >,
    ).filter(
      (c) => c.set === "echoes" && c.slots.some((s) => s.icon === "bonus" && (s.bonus_points ?? 0) > 0),
    );
    const bonus3 = echoesBonuses.find((c) => c.slots.some((s) => s.bonus_points === 3));
    const bonus1a = echoesBonuses.find(
      (c) => bonus3 && c.color !== bonus3.color && c.slots.some((s) => s.bonus_points === 1),
    );
    const bonus1b = echoesBonuses.find(
      (c) =>
        bonus3 &&
        bonus1a &&
        c.color !== bonus3.color &&
        c.color !== bonus1a.color &&
        c.slots.some((s) => s.bonus_points === 1),
    );
    if (!bonus3 || !bonus1a || !bonus1b) {
      throw new Error("Expected Echoes bonus cards (3, 1, 1) in catalog");
    }

    const game = position();
    game.extensions = ["echoes"];
    // Bot has 2 scored cards (8 + 9 = 17) plus 3+1+1 = 5 visible bonus points = 22 points!
    game.view.piles = game.view.piles.filter(
      (p) => !(p.zone === "score" && p.seat === "bot") && !(p.zone === "board" && p.seat === "bot"),
    );
    game.view.piles.push(
      {
        zone: "score",
        seat: "bot",
        count: 2,
        backs: [
          { age: 8, set: "base" },
          { age: 9, set: "echoes" },
        ],
        attrs: {},
      },
      {
        zone: "board",
        seat: "bot",
        key: bonus3.color,
        count: 1,
        cards: [bonus3.id],
        attrs: { splay: "none" },
      },
      {
        zone: "board",
        seat: "bot",
        key: bonus1a.color,
        count: 1,
        cards: [bonus1a.id],
        attrs: { splay: "none" },
      },
      {
        zone: "board",
        seat: "bot",
        key: bonus1b.color,
        count: 1,
        cards: [bonus1b.id],
        attrs: { splay: "none" },
      },
    );
    game.view.pending = { own: true, seat: "you", prompt: "E043.choose_achievements_exchange" };
    game.legalActions = [
      {
        type: "answer",
        choice: {
          prompt: "E043.choose_achievements_exchange",
          min: 2,
          max: 2,
          ordered: false,
          options: ["3_0", "3_1", "4_0", "5_0"].map((id) => ({ id, enabled: true })),
        },
      },
    ];
    await page.route("**/api/game", (route) => route.fulfill({ json: game }));
    await page.setViewportSize({ width, height: width > 500 ? 900 : 844 });
    await page.goto("/#play");
    await page.evaluate(() => document.fonts.ready);

    // Verify Telescope dialog labels (Age 3 (#1), Age 3 (#2), Age 4, Age 5 — never "4 0").
    const dialog = page.getByRole("dialog", { name: "Telescope" });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".choices button")).toHaveText([
      "Age 3 (#1)",
      "Age 3 (#2)",
      "Age 4",
      "Age 5",
    ]);
    await page.screenshot({ path: `.data/telescope-choice-${width}.png`, fullPage: true });

    // Close dialog and inspect opponent's public score pill showing 17 + 5 = 22 points.
    await dialog.getByRole("button", { name: "Close" }).click();
    const botScore = page.locator('[data-player="bot"] [data-stat="score"]');
    await expect(botScore).toContainText("22");
    await expect(botScore).toContainText("points");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.screenshot({ path: `.data/opponent-bonus-${width}.png`, fullPage: true });
  });

  test(`end screen scores, card-scoped Parley/foreseen prompts, and board scroll cue (${width}px)`, async ({
    page,
  }) => {
    const res = await page.request.get("/api/catalog");
    const catalog = await res.json();
    const game = position();
    game.extensions = ["unseen", "echoes"];
    game.view.seats = ["you", "bot", "bot2", "bot3"];
    game.view.store.specials = { you: ["unseen-zen"], bot: [], bot2: [], bot3: ["monument"] };
    game.view.piles = game.view.piles.filter((p) => !(p.zone === "board" && p.seat === "you"));
    // Splay 4 stacks right with 6 cards each so purple scrolls off-screen to the right.
    const redIds = Object.keys(catalog.cards)
      .filter((id) => catalog.cards[id].color === "red")
      .slice(0, 6);
    const yellowIds = Object.keys(catalog.cards)
      .filter((id) => catalog.cards[id].color === "yellow")
      .slice(0, 6);
    const greenIds = Object.keys(catalog.cards)
      .filter((id) => catalog.cards[id].color === "green")
      .slice(0, 6);
    const blueIds = Object.keys(catalog.cards)
      .filter((id) => catalog.cards[id].color === "blue")
      .slice(0, 6);
    const purpleIds = Object.keys(catalog.cards)
      .filter((id) => catalog.cards[id].color === "purple")
      .slice(0, 2);
    game.view.piles.push(
      { zone: "board", seat: "you", key: "red", count: 6, cards: redIds, attrs: { splay: "right" } },
      {
        zone: "board",
        seat: "you",
        key: "yellow",
        count: 6,
        cards: yellowIds,
        attrs: { splay: "right" },
      },
      { zone: "board", seat: "you", key: "green", count: 6, cards: greenIds, attrs: { splay: "right" } },
      { zone: "board", seat: "you", key: "blue", count: 6, cards: blueIds, attrs: { splay: "right" } },
      {
        zone: "board",
        seat: "you",
        key: "purple",
        count: 2,
        cards: purpleIds,
        attrs: { splay: "none" },
      },
      { zone: "score", seat: "you", count: 2, cards: ["B095", "B096"], attrs: {} },
      {
        zone: "score",
        seat: "bot3",
        count: 3,
        backs: [
          { age: 10, set: "base" },
          { age: 9, set: "base" },
          { age: 8, set: "echoes" },
        ],
        attrs: {},
      },
      { zone: "achievements", seat: "bot3", key: "1", count: 1, attrs: {} },
    );

    // 1. Parley prompt with source card context (B001 Archery).
    game.view.pending = { own: true, seat: "you", prompt: "base.parley_avoid_demand:B001" };
    game.legalActions = [
      {
        type: "answer",
        choice: {
          prompt: "base.parley_avoid_demand:B001",
          min: 0,
          max: 1,
          ordered: false,
          options: [{ id: "B018", enabled: true }],
        },
      },
    ];
    await page.route("**/api/game", (route) => route.fulfill({ json: game }));
    await page.setViewportSize({ width, height: width > 500 ? 900 : 844 });
    await page.goto("/#play");
    await page.evaluate(() => document.fonts.ready);

    const parleyDialog = page.getByRole("dialog", { name: /Parley against demand · Archery/ });
    await expect(parleyDialog).toBeVisible();
    await expect(parleyDialog.locator('.choice-context[data-card="B001"]')).toBeVisible();
    await page.screenshot({ path: `.data/parley-context-${width}.png`, fullPage: true });
    await parleyDialog.getByRole("button", { name: "Close" }).click();

    // 1b. Foreseen dogma prompt with source card context (Toilet).
    const toilet = (Object.values(catalog.cards) as { id: string; name: string }[]).find(
      (card) => card.name === "Toilet",
    );
    if (!toilet) throw new Error("Expected Toilet in Echoes catalog");
    const foreseen = structuredClone(game);
    foreseen.view.pending = { own: true, seat: "you", prompt: `echoes.foreseen_dogma:${toilet.id}` };
    foreseen.legalActions = [
      {
        type: "answer",
        choice: {
          prompt: `echoes.foreseen_dogma:${toilet.id}`,
          min: 1,
          max: 1,
          ordered: false,
          options: [
            { id: "yes", enabled: true },
            { id: "no", enabled: true },
          ],
        },
      },
    ];
    await page.unroute("**/api/game");
    await page.route("**/api/game", (route) => route.fulfill({ json: foreseen }));
    await page.reload();
    await page.evaluate(() => document.fonts.ready);
    const foreseenDialog = page.getByRole("dialog", { name: /Foreseen dogma · Toilet/ });
    await expect(foreseenDialog).toBeVisible();
    await expect(foreseenDialog.locator(`.choice-context[data-card="${toilet.id}"]`)).toBeVisible();
    const actionsBox = await foreseenDialog.locator(".choice-actions").boundingBox();
    const yesBox = await foreseenDialog.getByRole("button", { name: "Yes" }).boundingBox();
    const noBox = await foreseenDialog.getByRole("button", { name: "No" }).boundingBox();
    expect(actionsBox && yesBox && noBox).toBeTruthy();
    if (actionsBox && yesBox && noBox) {
      expect(yesBox.y + yesBox.height).toBeLessThanOrEqual(actionsBox.y + 1);
      expect(noBox.y + noBox.height).toBeLessThanOrEqual(actionsBox.y + 1);
    }
    await page.screenshot({ path: `.data/foreseen-context-${width}.png`, fullPage: true });
    await foreseenDialog.getByRole("button", { name: "Close" }).click();

    // 2. Verify horizontal scroll affordance on splayed board stacks and clicking scrolls right.
    const scrollRight = page.getByRole("button", { name: "Scroll You board right" });
    await expect(scrollRight).toBeVisible();
    await page.screenshot({ path: `.data/stacks-scroll-${width}.png`, fullPage: true });
    await scrollRight.click();
    await expect(page.getByRole("button", { name: "Scroll You board left" })).toBeVisible();

    // 3. Verify How to Play explains Parley.
    await page.getByRole("button", { name: "How to Play" }).click();
    const guide = page.getByRole("dialog", { name: "How to Play" });
    await expect(guide).toContainText("Parley (4+ players)");
    await guide.getByRole("button", { name: "Close" }).click();

    // 4. Verify end screen lists both scores and achievements on deck exhaustion.
    const finished = structuredClone(game);
    finished.view.pending = null;
    finished.legalActions = [];
    finished.view.status = { finished: true, winners: ["bot3"], reason: "deck_exhaustion" };
    await page.unroute("**/api/game");
    await page.route("**/api/game", (route) => route.fulfill({ json: finished }));
    await page.reload();
    await page.evaluate(() => document.fonts.ready);

    const resultDialog = page.locator("dialog.endgame-dialog");
    await expect(resultDialog).toBeVisible();
    await expect(resultDialog).toHaveAttribute("data-outcome", "loss");
    await expect(resultDialog.locator(".endgame-winner-pill")).toContainText("Iris");
    const standings = resultDialog.locator(".endgame-table tbody");
    await expect(standings.locator('[data-player="bot3"]')).toContainText("27 pts");
    await expect(standings.locator('[data-player="bot3"]')).toContainText("2/6");
    await expect(standings.locator('[data-player="you"]')).toContainText("19 pts");
    await page.screenshot({ path: `.data/end-standings-${width}.png`, fullPage: true });
  });
}
