import { expect, test, type Page } from "@playwright/test";
import type { Game } from "../src/model";
import { position } from "./table.fixture";

function finishedWinGame(): Game {
  const base = position();
  base.legalActions = [];
  base.moves = 48;
  base.extensions = ["unseen", "echoes"];
  base.view.status = { finished: true, winners: ["you"], reason: "achievements" };
  base.view.store.turn = { phase: "playing", turnNumber: 21, actionsRemaining: 0, active: 0 };
  base.view.store.target = 8;
  base.view.store.specials = { you: ["wonder", "empire"], bot: ["world"] };
  base.view.piles.push(
    { zone: "achievements", seat: "you", key: "1", count: 1, attrs: {} },
    { zone: "achievements", seat: "you", key: "2", count: 1, attrs: {} },
    { zone: "achievements", seat: "you", key: "4", count: 1, attrs: {} },
    { zone: "achievements", seat: "you", key: "5", count: 1, attrs: {} },
    { zone: "achievements", seat: "you", key: "6", count: 1, attrs: {} },
    { zone: "achievements", seat: "you", key: "7", count: 1, attrs: {} },
    { zone: "achievements", seat: "bot", key: "3", count: 1, attrs: {} },
    { zone: "achievements", seat: "bot", key: "8", count: 1, attrs: {} },
    {
      zone: "score",
      seat: "you",
      count: 6,
      cards: ["B001", "B002", "B005", "B009", "B012", "B015"],
      attrs: {},
    },
    { zone: "score", seat: "bot", count: 4, attrs: {} },
  );
  base.summary = {
    startedAt: 1_700_000_000_000,
    finishedAt: 1_700_000_000_000 + 342_000, // 5m 42s
    seats: {
      you: {
        points: 38,
        scoreCards: 6,
        bonusPoints: 3,
        actions: { draws: 11, melds: 7, dogmas: 9, achieves: 6, showcases: 0, decrees: 0 },
      },
      bot: {
        points: 22,
        scoreCards: 4,
        bonusPoints: 0,
        actions: { draws: 10, melds: 5, dogmas: 6, achieves: 2, showcases: 0, decrees: 0 },
      },
    },
  };
  return base;
}

function finishedFourPlayerLossGame(): Game {
  const base = position();
  base.legalActions = [];
  base.moves = 64;
  base.extensions = ["unseen", "echoes"];
  base.view.seats = ["you", "bot", "bot2", "bot3"];
  base.players = {
    you: { name: "You", kind: "human" },
    bot: { name: "Atlas", kind: "bot" },
    bot2: { name: "Sage", kind: "bot" },
    bot3: { name: "Iris", kind: "bot" },
  };
  base.view.status = { finished: true, winners: ["bot"], reason: "achievements" };
  base.view.store.turn = { phase: "playing", turnNumber: 26, actionsRemaining: 0, active: 1 };
  base.view.store.target = 6;
  base.view.store.eliminated = ["you"];
  base.view.store.specials = { you: ["empire"], bot: ["wonder", "world"], bot2: [], bot3: [] };
  base.view.piles.push(
    {
      zone: "board",
      seat: "bot2",
      key: "green",
      count: 2,
      cards: ["B007", "B017"],
      attrs: { splay: "left" },
    },
    { zone: "board", seat: "bot2", key: "yellow", count: 1, cards: ["B004"], attrs: {} },
    { zone: "board", seat: "bot3", key: "purple", count: 1, cards: ["B013"], attrs: {} },
    { zone: "achievements", seat: "bot", key: "1", count: 1, attrs: {} },
    { zone: "achievements", seat: "bot", key: "3", count: 1, attrs: {} },
    { zone: "achievements", seat: "bot", key: "5", count: 1, attrs: {} },
    { zone: "achievements", seat: "bot", key: "7", count: 1, attrs: {} },
    { zone: "achievements", seat: "bot2", key: "2", count: 1, attrs: {} },
    { zone: "achievements", seat: "bot2", key: "4", count: 1, attrs: {} },
    { zone: "achievements", seat: "you", key: "6", count: 1, attrs: {} },
    { zone: "score", seat: "you", count: 3, cards: ["B001", "B006", "B011"], attrs: {} },
    { zone: "score", seat: "bot", count: 5, attrs: {} },
    { zone: "score", seat: "bot2", count: 3, attrs: {} },
    { zone: "score", seat: "bot3", count: 1, attrs: {} },
  );
  base.summary = {
    startedAt: 1_700_000_000_000,
    finishedAt: 1_700_000_000_000 + 515_000, // 8m 35s
    seats: {
      bot: {
        points: 34,
        scoreCards: 5,
        bonusPoints: 2,
        actions: { draws: 8, melds: 6, dogmas: 7, achieves: 4, showcases: 0, decrees: 0 },
      },
      bot2: {
        points: 18,
        scoreCards: 3,
        bonusPoints: 0,
        actions: { draws: 7, melds: 4, dogmas: 5, achieves: 2, showcases: 0, decrees: 0 },
      },
      you: {
        points: 12,
        scoreCards: 3,
        bonusPoints: 0,
        actions: { draws: 6, melds: 4, dogmas: 9, achieves: 1, showcases: 0, decrees: 0 },
      },
      bot3: {
        points: 4,
        scoreCards: 1,
        bonusPoints: 0,
        actions: { draws: 5, melds: 2, dogmas: 1, achieves: 0, showcases: 0, decrees: 0 },
      },
    },
  };
  return base;
}

function finishedDrawFallbackGame(): Game {
  const base = position();
  base.legalActions = [];
  base.summary = undefined;
  base.view.status = { finished: true, winners: [], reason: "score" };
  base.view.store.turn = { phase: "playing", turnNumber: 15, actionsRemaining: 0, active: 0 };
  base.view.piles.push(
    { zone: "score", seat: "you", count: 2, cards: ["B001", "B012"], attrs: {} },
    { zone: "score", seat: "bot", count: 2, attrs: {} },
  );
  return base;
}

async function assertNoHorizontalOverflow(page: Page) {
  const viewportWidth = page.viewportSize()?.width ?? 0;
  const docOverflow = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(docOverflow).toBeLessThanOrEqual(viewportWidth);
  const bodyOverflow = await page.locator(".endgame-body").evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(bodyOverflow.scrollWidth).toBeLessThanOrEqual(bodyOverflow.clientWidth + 1);
}

test("winner endgame screen animates, respects pause and reduced motion, themes, mobile layout, and navigation", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.route("**/api/game", (route) => route.fulfill({ json: finishedWinGame() }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#play");

  const dialog = page.locator("dialog.endgame-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute("data-outcome", "win");
  await expect(dialog.getByRole("heading", { level: 1, name: "Victory" })).toBeVisible();
  await expect(dialog.locator(".endgame-sunburst")).toBeVisible();
  await expect(dialog.locator(".endgame-halo")).toBeVisible();
  await expect(dialog.locator(".endgame-sparks i")).toHaveCount(18);
  await expect(dialog).toContainText("5m 42s");
  await expect(dialog).toContainText("38 pts");
  await expect(dialog).toContainText("22 pts");
  await expect(dialog).toContainText("Top Scorer");
  await expect(dialog).toContainText("Most Dogmas");
  await expect(dialog).toContainText("Largest Board");

  // Running animations under no-preference.
  const runningAnimations = await dialog.evaluate((el) =>
    el
      .getAnimations({ subtree: true })
      .filter((a): a is CSSAnimation => a instanceof CSSAnimation && a.playState === "running")
      .map((a) => a.animationName),
  );
  expect(runningAnimations.length).toBeGreaterThan(0);

  await assertNoHorizontalOverflow(page);
  await page.waitForTimeout(700);
  await page.screenshot({ path: ".data/endgame-win-desktop.png" });

  // Inspect board dismisses dialog and View result reopens it cleanly.
  await dialog.getByRole("button", { name: "Inspect board" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "View result" })).toBeVisible();

  // Pause ambient motion via the table toolbar, then reopen endgame and verify 0 running CSSAnimations.
  await page.getByRole("button", { name: "Ambient motion" }).click();
  await page.getByRole("button", { name: "View result" }).click();
  await expect(dialog).toBeVisible();
  const pausedRunning = await page.evaluate(() =>
    document
      .getAnimations()
      .filter(
        (a): a is CSSAnimation =>
          a instanceof CSSAnimation && a.playState === "running" && a.timeline === document.timeline,
      )
      .map((a) => a.animationName),
  );
  expect(pausedRunning).toEqual([]);

  // Re-enable ambient motion and switch to Christmas theme on desktop.
  await dialog.getByRole("button", { name: "Inspect board" }).click();
  await page.getByRole("button", { name: "Ambient motion" }).click();
  await page.getByRole("button", { name: "Christmas theme" }).click();
  await page.getByRole("button", { name: "View result" }).click();
  await expect(page.locator('[data-theme="christmas"]')).toBeVisible();
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(700);
  await page.screenshot({ path: ".data/endgame-win-christmas-desktop.png" });

  // Verify reduced motion leaves zero animations and zero transitions on endgame controls.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await expect(dialog).toBeVisible();
  const reducedAnims = await page.evaluate(() => document.getAnimations().length);
  expect(reducedAnims).toBe(0);
  await expect(dialog).toHaveCSS("transition-duration", "0s");
  await expect(dialog.getByRole("button", { name: "New Game" })).toHaveCSS("transition-duration", "0s");

  // Capture Classic mobile (390x844) winner screen and verify zero horizontal overflow.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => localStorage.setItem("theme", "classic"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.locator('[data-theme="classic"]')).toBeVisible();
  await expect(dialog).toBeVisible();
  await assertNoHorizontalOverflow(page);
  await page.waitForTimeout(700);
  await page.screenshot({ path: ".data/endgame-win-mobile.png" });

  // Verify New Game and Main menu footer controls.
  await dialog.getByRole("button", { name: "New Game" }).click();
  await expect(page.getByRole("button", { name: "Start game" })).toBeVisible();
  await page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: "Main menu" }).click();
  await expect(page.locator(".menu")).toBeVisible();
});

test("loser screen for 4-player match shows defeat stage, eliminated badge, winner attribution, and exact scores", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => localStorage.setItem("theme", "classic"));
  await page.route("**/api/game", (route) => route.fulfill({ json: finishedFourPlayerLossGame() }));

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#play");

  const dialog = page.locator("dialog.endgame-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute("data-outcome", "loss");
  await expect(dialog.getByRole("heading", { level: 1, name: "Defeat" })).toBeVisible();
  await expect(dialog.locator(".endgame-eliminated-pill")).toHaveText("Eliminated");
  await expect(dialog.locator(".endgame-winner-pill")).toContainText("Atlas");
  await expect(dialog.locator(".endgame-sunburst")).toHaveCount(0);
  await expect(dialog.locator(".endgame-sparks")).toHaveCount(0);
  await expect(dialog.locator(".endgame-embers i")).toHaveCount(12);
  await expect(dialog.locator(".endgame-table tbody tr")).toHaveCount(4);
  await expect(dialog).toContainText("34 pts");
  await expect(dialog).toContainText("18 pts");
  await expect(dialog).toContainText("12 pts");
  await expect(dialog).toContainText("4 pts");
  await assertNoHorizontalOverflow(page);
  await page.waitForTimeout(650);
  await page.screenshot({ path: ".data/endgame-loss-4p-desktop.png" });

  // Mobile 390x844 layout with 4 players.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: ".data/endgame-loss-4p-mobile.png" });
  await dialog.locator(".endgame-body").evaluate((el) => {
    el.scrollTop = 260;
  });
  await page.waitForTimeout(100);
  await page.screenshot({ path: ".data/endgame-loss-4p-mobile-cards.png" });
});

test("draw screen and fallback stats handle missing summary cleanly", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => localStorage.setItem("theme", "classic"));
  await page.route("**/api/game", (route) => route.fulfill({ json: finishedDrawFallbackGame() }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#play");

  const dialog = page.locator("dialog.endgame-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute("data-outcome", "draw");
  await expect(dialog.getByRole("heading", { level: 1, name: "Draw" })).toBeVisible();
  // No bogus Duration tile when summary timestamps are absent.
  await expect(dialog.locator(".endgame-overview")).not.toContainText("Duration");
  // Opponent falls back to scored-card count while viewer still shows exact points.
  await expect(dialog).toContainText("2 scored");
  await expect(dialog).toContainText("2 pts");
  // History-inferred action breakdown is present.
  await expect(dialog).toContainText("2 meld");
  await assertNoHorizontalOverflow(page);
  await page.waitForTimeout(650);
  await page.screenshot({ path: ".data/endgame-draw-desktop.png" });
});

test("finishing a live move automatically opens the endgame dialog", async ({ page }) => {
  const initial = position();
  const finished = finishedWinGame();
  finished.streamSeq = initial.streamSeq + 1;
  finished.history = ["You drew a card.", ...initial.history];

  await page.route("**/api/game", (route) => route.fulfill({ json: initial }));
  await page.route("**/api/move", (route) => route.fulfill({ json: finished }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#play");

  await expect(page.locator("dialog.endgame-dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Draw · Age 3" }).click();
  await expect(page.locator("dialog.endgame-dialog")).toBeVisible();
  await expect(page.locator("dialog.endgame-dialog")).toHaveAttribute("data-outcome", "win");
});
