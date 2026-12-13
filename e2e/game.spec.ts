import { expect, test, type Page } from "@playwright/test";
import {
  type Game,
  type Catalog,
  board,
  extensions,
  nameOf,
  needsBot,
  pile,
  promptName,
} from "../src/model";
import { choose } from "../server/bot";

const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });
async function capture(page: Page, name: string) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].filter((i) => i.loading !== "lazy").map((i) => i.decode()));
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()?.width ?? 0,
  );
  await page.screenshot({ path: `.data/${name}.png`, fullPage: true });
}
async function state(page: Page): Promise<Game> {
  const game = await page.request.get("/api/game");
  expect(game.ok()).toBe(true);
  return game.json();
}
async function nextTurn(page: Page) {
  await expect.poll(async () => !needsBot(await state(page))).toBe(true);
  return state(page);
}
async function answer(page: Page, game: Game) {
  const a = game.legalActions[0];
  if (a.type !== "answer") throw Error("Expected an answer request");
  for (let i = 0; i < a.choice.min; i++) await page.locator(".choices button:enabled").nth(i).click();
  await button(page, /^(Skip|Confirm choice)$/).click();
}
async function normalTurn(page: Page) {
  let game = await nextTurn(page);
  while (game.legalActions[0]?.type === "answer") {
    const request = page.waitForResponse("**/api/move");
    await answer(page, game);
    await request;
    game = await nextTurn(page);
  }
  return game;
}

for (const device of ["desktop", "phone"]) {
  test(`play and resume on ${device}`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.location().url + m.text());
    });
    if (device === "phone") await page.setViewportSize({ width: 390, height: 844 });
    const get = (name: string | RegExp) => button(page, name);
    await page.goto("/");
    await expect(get("New Game")).toBeVisible();
    await capture(page, device);
    await get("Next illustration").click();
    await expect(page.getByText("Empire", { exact: true })).toBeVisible();
    await get("How to Play").click();
    await expect(page.getByText("Draw or meld")).toBeVisible();
    await get("Close").click();
    await get("Card Library").click();
    await expect(page.getByText("115 cards")).toBeVisible();
    await page
      .locator(".gallery img")
      .first()
      .evaluate((i: HTMLImageElement) => i.decode());
    await capture(page, `${device}-gallery`);
    await page.getByLabel("Search cards").fill("Pottery");
    await get("Pottery").click();
    await expect(page.getByText("Draw a 1.")).toBeVisible();
    await capture(page, `${device}-library`);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    const act = async (name: string | RegExp) => {
      const response = page.waitForResponse("**/api/move");
      await get(name).first().click();
      expect((await response).ok()).toBe(true);
      return normalTurn(page);
    };
    await get("New Game").click();
    await get("Start game").click();
    await expect(page.getByText("Choose your first card")).toBeVisible();
    await capture(page, `${device}-opening`);
    const first = get(/^Meld /).first();
    const id = await first.getAttribute("aria-label");
    await page.reload();
    await expect(first).toHaveAttribute("aria-label", id ?? "");
    await act(/^Meld /);
    let current = await act(/Draw · Age/);
    const log = page.getByRole("log");
    await expect(log).toContainText("You drew from Age");
    await expect(log).toContainText("Atlas opened with");
    const text = await log.innerText();
    await page.reload();
    await expect(log).toHaveText(text, { useInnerText: true });
    await capture(page, `${device}-board`);
    if (!current.legalActions.some((a) => a.type === "meld")) current = await act(/Draw · Age/);
    await get(/^Inspect /)
      .first()
      .click();
    current = await act("Meld card");
    await get(/^You · /)
      .first()
      .click();
    await expect(get("Activate dogma")).toBeVisible();
    await get("Close").click();
    await get(/^(Claim achievement|Achievements)$/).click();
    await expect(page.getByText("Special achievements")).toBeVisible();
    await get("Close").click();
    await get("Main menu").click();
    await get("Continue").click();
    expect((await state(page)).streamSeq).toBe(current.streamSeq);
    expect(errors).toEqual([]);
  });
}

for (const [players, combined] of [
  [2, false],
  [2, true],
  [4, true],
] as const) {
  const shot = (name: string) => (players === 4 ? `${name}-four` : combined ? `${name}-expanded` : name);
  test(`complete a live match with browser controls · ${players} players · ${combined ? "all extensions" : "base"}`, async ({
    page,
  }) => {
    test.setTimeout(240000);
    await page.goto("/");
    const catalog: Catalog = await (await page.request.get("/api/catalog")).json();
    const create = page.waitForResponse("**/api/new");
    await button(page, "New Game").click();
    if (players === 4) await button(page, "4 players").click();
    if (combined) {
      for (const id of extensions) await button(page, promptName(id)).click();
    }
    await button(page, "Start game").click();
    let game: Game = await (await create).json();
    let capturedChoice = false;
    const played = new Set<string>();
    for (let i = 0; i < 650 && !game.view.status.finished; i++) {
      const plan = choose(game, catalog);
      const a = game.legalActions[plan.index];
      played.add(a.type);
      const request = page.waitForResponse("**/api/move");
      switch (a.type) {
        case "initial_meld":
          await button(page, `Meld ${catalog.cards[a.card].name}`).click();
          break;
        case "draw":
          await button(page, /Draw · Age|End by draw/).click();
          break;
        case "meld": {
          const museum = pile(game.view, "museum", "you");
          const sharedSeat = game.view.seats.find(
            (s) => s !== "you" && pile(game.view, "hand", s).cards?.includes(a.card),
          );
          if (museum.cards?.includes(a.card)) {
            await button(page, `Museum · ${museum.count}`).last().click();
            await page
              .getByRole("dialog")
              .getByRole("button", { name: new RegExp(catalog.cards[a.card].name) })
              .first()
              .click();
            await button(page, "Meld from Museum").click();
          } else if (sharedSeat) {
            if (players > 2) await button(page, `View ${nameOf(game, sharedSeat)}’s board`).click();
            await button(page, /^Shared hand · /).click();
            await page
              .getByRole("dialog")
              .getByRole("button", { name: new RegExp(catalog.cards[a.card].name) })
              .first()
              .click();
            await button(page, `Meld from ${nameOf(game, sharedSeat)}’s hand`).click();
          } else {
            await button(page, `Inspect ${catalog.cards[a.card].name}`).click();
            await button(page, "Meld card").click();
          }
          break;
        }
        case "dogma": {
          const owner = a.boardOwner ?? "you";
          if (owner !== "you" && players > 2)
            await button(page, `View ${nameOf(game, owner)}’s board`).click();
          await button(page, `${nameOf(game, owner)} · ${catalog.cards[a.card].name}`).click();
          if (a.endorseCityColor && a.endorseJunkCard) {
            const city = board(game.view, "you", a.endorseCityColor).cards?.at(-1);
            await page
              .getByRole("dialog")
              .getByRole("button", {
                name: `Endorse with ${city ? catalog.cards[city].name : "City"} Junk ${catalog.cards[a.endorseJunkCard].name}`,
              })
              .click();
          } else if (a.auspice) {
            await button(page, "Activate with Auspice").click();
          } else {
            await button(
              page,
              owner !== "you" ? `Activate ${nameOf(game, owner)}’s dogma` : "Activate dogma",
            ).click();
          }
          break;
        }
        case "showcase":
          await button(page, "Showcase").click();
          await button(page, a.dogma ? "Showcase with dogma" : "Showcase without dogma").click();
          break;
        case "decree": {
          await button(page, "Issue Decree").click();
          const label = catalog.decrees?.[a.decreeId]?.name ?? promptName(a.decreeId);
          const holder = game.view.store.decrees?.[a.decreeId];
          await button(
            page,
            holder && holder !== "you" ? `Return ${label} Decree` : `Issue ${label} Decree`,
          ).click();
          break;
        }
        case "achieve":
          await button(page, "Claim achievement").click();
          if (a.fromSafeIndex !== undefined)
            await page.locator(".secret-options button").nth(a.fromSafeIndex).click();
          else if (a.fromBoardColor !== undefined) {
            const top = board(game.view, "you", a.fromBoardColor).cards?.at(-1);
            await page
              .getByRole("dialog")
              .getByRole("button", {
                name: new RegExp(top ? catalog.cards[top].name : promptName(a.fromBoardColor)),
              })
              .click();
          } else
            await page
              .locator(".claims button")
              .nth(a.age - 1)
              .click();
          break;
        case "answer":
          if (!capturedChoice) {
            await page.reload();
            await expect(page.locator(".choices")).toBeVisible();
            await capture(page, shot("choice"));
            capturedChoice = true;
          }
          await answer(page, game);
          break;
      }
      expect((await request).ok()).toBe(true);
      game = await nextTurn(page);
      if (i === 35) await capture(page, shot("midgame"));
    }
    expect(game.view.status.finished).toBe(true);
    await expect(button(page, "New Game")).toBeVisible();
    await capture(page, shot("result"));
    console.log({
      played: [...played],
      result: game.view.status,
      turn: game.view.store.turn.turnNumber,
    });
  });
}

test("previews show a blocked demand and an unshared regular effect", async ({ page }) => {
  // A fixed public position keeps both icon comparisons reproducible despite shuffled deals.
  const game: Game = {
    version: 4,
    streamSeq: 10,
    resolution: null,
    history: [],
    legalActions: [
      { type: "dogma", color: "purple", card: "B013" },
      { type: "dogma", color: "yellow", card: "B004" },
    ],
    view: {
      matchId: "preview",
      viewer: "you",
      seats: ["you", "bot"],
      pending: null,
      status: { finished: false, winners: [], reason: null },
      piles: [
        { zone: "board", seat: "you", key: "purple", count: 1, cards: ["B013"], attrs: {} },
        { zone: "board", seat: "you", key: "yellow", count: 1, cards: ["B004"], attrs: {} },
        { zone: "board", seat: "bot", key: "green", count: 1, cards: ["B008"], attrs: {} },
      ],
      store: {
        turn: { phase: "playing", turnNumber: 3, actionsRemaining: 2, active: 0 },
        target: 6,
        specials: { you: [], bot: [] },
        specialPool: [],
        meldCommitted: { you: false, bot: false },
      },
    },
  };
  await page.route("**/api/game", (route) => route.fulfill({ json: game }));
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/#play");
  await button(page, "You · City States").click();
  await expect(page.getByText("No dogma effects")).toBeVisible();
  await capture(page, "preview-demand");
  await button(page, "Close").click();
  await button(page, "You · Agriculture").click();
  await expect(page.getByText("Only you")).toBeVisible();
  await capture(page, "preview-regular");
});
