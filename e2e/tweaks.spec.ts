import { expect, test } from "@playwright/test";
import { pile } from "../src/model";
import { position } from "./table.fixture";

test("bonus symbol icons stay centered and scaled inside their badges", async ({ page, request }) => {
  const catalog = await (await request.get("/api/catalog")).json();
  const echoesBonus = Object.values(
    catalog.cards as Record<
      string,
      {
        id: string;
        set: string;
        color: string;
        slots: { icon: string | null; bonus_points?: number | null }[];
      }
    >,
  ).find((c) => c.set === "echoes" && c.slots.some((s) => s.icon === "bonus" && s.bonus_points === 3));
  if (!echoesBonus) throw new Error("Expected an Echoes card with a 3-point bonus slot");

  const game = position();
  game.extensions = ["echoes"];
  game.view.piles = game.view.piles.filter((p) => !(p.zone === "board" && p.seat === "bot"));
  game.view.piles.push({
    zone: "board",
    seat: "bot",
    key: echoesBonus.color,
    count: 1,
    cards: [echoesBonus.id],
    attrs: { splay: "none" },
  });

  await page.route("**/api/game", (route) => route.fulfill({ json: game }));
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/#play");
  await expect(page.locator(".opponent .totals .symbol.bonus")).toBeVisible();
  await expect(page.locator(".opponent .stacks .symbol.bonus")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  const metrics = await page.evaluate(() => {
    const totalBonus = document.querySelector(".opponent .totals .symbol.bonus");
    const totalSvg = totalBonus?.querySelector("svg");
    const cardBonus = document.querySelector(".opponent .stacks .symbol.bonus");
    const cardValue = cardBonus?.querySelector(".bonus-value");
    if (!totalBonus || !totalSvg || !cardBonus || !cardValue) return null;
    const tb = totalBonus.getBoundingClientRect();
    const ts = totalSvg.getBoundingClientRect();
    const cb = cardBonus.getBoundingClientRect();
    const cv = cardValue.getBoundingClientRect();
    return {
      totalDeltaY: Math.abs(ts.top + ts.height / 2 - (tb.top + tb.height / 2)),
      totalDeltaX: Math.abs(ts.left + ts.width / 2 - (tb.left + tb.width / 2)),
      cardDeltaY: Math.abs(cv.top + cv.height / 2 - (cb.top + cb.height / 2)),
      cardFits: cv.height <= cb.height && cv.width <= cb.width,
    };
  });
  expect(metrics).not.toBeNull();
  expect(metrics?.totalDeltaY).toBeLessThanOrEqual(1.5);
  expect(metrics?.totalDeltaX).toBeLessThanOrEqual(1.5);
  expect(metrics?.cardDeltaY).toBeLessThanOrEqual(2.5);
  expect(metrics?.cardFits).toBe(true);
});

test("turn notifications fire on transition to your turn, update tab title, and toggle cleanly", async ({
  page,
}) => {
  const waiting = position();
  waiting.legalActions = [];
  waiting.view.store.turn.active = 1;

  const yours = structuredClone(waiting);
  yours.streamSeq++;
  yours.view.store.turn.active = 0;
  yours.view.store.turn.turnNumber = 12;
  yours.legalActions = [{ type: "draw", age: 3 }];
  yours.history.unshift("Atlas drew a card.");

  await page.route("**/api/game", (route) => route.fulfill({ json: waiting }));
  await page.route("**/api/move", (route) => route.fulfill({ json: yours }));
  await page.addInitScript(() => {
    (window as unknown as { __notifications?: { title: string; body?: string }[] }).__notifications = [];
    class FakeNotification {
      static permission: NotificationPermission = "granted";
      static requestPermission = async () => "granted" as NotificationPermission;
      onclick: (() => void) | null = null;
      constructor(title: string, options?: NotificationOptions) {
        (
          window as unknown as { __notifications: { title: string; body?: string }[] }
        ).__notifications.push({
          title,
          body: options?.body,
        });
      }
      close() {}
    }
    Object.defineProperty(window, "Notification", { value: FakeNotification, configurable: true });
  });

  await page.goto("/#play");
  await expect(page).toHaveTitle("Innovation");
  // Bot advances to your turn -> triggers in-app toast and tab title indicator.
  const toast = page.locator(".turn-toast");
  await expect(toast).toBeVisible();
  await expect(toast).toContainText("Your turn");
  await expect(page).toHaveTitle("● Your turn — Innovation");

  // Dismissing the toast hides it cleanly.
  await toast.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(toast).toBeHidden();

  // Muting alerts in the toolbar clears the active tab indicator.
  const toggle = page.locator(".turn-alert-toggle");
  await toggle.click();
  await expect(toggle).toHaveAttribute("data-alerts", "off");
  await expect(page).toHaveTitle("Innovation");
});

test("self-executed dogma animates departing card, arriving draw, callout, and dogma banner", async ({
  page,
}) => {
  const initial = position();
  const next = structuredClone(initial);
  next.streamSeq++;
  // Simulate a self-executed dogma: B018 returned from hand to Age 2 deck, B027 drawn from Age 3 deck.
  const hand = pile(next.view, "hand", "you");
  hand.cards = ["B024", "B027"];
  hand.count = 2;
  pile(next.view, "deck", undefined, "2").count = 1;
  pile(next.view, "deck", undefined, "3").count = 7;
  next.history.unshift("You activated Writing.");

  await page.route("**/api/game", (route) => route.fulfill({ json: initial }));
  await page.route("**/api/move", (route) => route.fulfill({ json: next }));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const anim = animate.apply(this, args);
      if (
        this.classList.contains("flying") ||
        this.classList.contains("dogma-banner") ||
        this.classList.contains("zone-callout")
      ) {
        anim.pause();
        anim.currentTime = 420;
      }
      return anim;
    };
  });

  await page.goto("/#play");
  await page.locator('.mine .stack[data-color="blue"]').click();
  await page.getByRole("button", { name: "Activate dogma" }).click();

  await expect(page.locator(".dogma-banner")).toContainText("You activated Writing.");
  await expect(page.locator(".flying")).toHaveCount(2);
  await expect(page.locator(".zone-callout")).toHaveCount(2);
});

for (const width of [1440, 390]) {
  test(`opponent face-down hand, score pile, and Forecast render inline backs and modals at ${width}px`, async ({
    page,
  }) => {
    const game = position();
    game.extensions = ["echoes"];
    game.view.piles = game.view.piles.filter(
      (p) =>
        !(p.zone === "score" && p.seat === "bot") &&
        !(p.zone === "hand" && p.seat === "bot") &&
        !(p.zone === "forecast" && p.seat === "bot"),
    );
    game.view.piles.push(
      {
        zone: "hand",
        seat: "bot",
        count: 2,
        backs: [
          { age: 4, set: "echoes" },
          { age: 2, set: "base" },
        ],
        attrs: {},
      },
      {
        zone: "score",
        seat: "bot",
        count: 3,
        backs: [
          { age: 5, set: "echoes" },
          { age: 1, set: "base" },
          { age: 3, set: "base" },
        ],
        attrs: {},
      },
      {
        zone: "forecast",
        seat: "bot",
        count: 2,
        backs: [
          { age: 6, set: "base" },
          { age: 3, set: "echoes" },
        ],
        attrs: {},
      },
    );

    await page.route("**/api/game", (route) => route.fulfill({ json: game }));
    await page.setViewportSize({ width, height: width > 500 ? 900 : 844 });
    await page.goto("/#play");
    await page.evaluate(() => document.fonts.ready);

    // Inline strips show sorted face-down mini card backs for hand, score, and Forecast.
    const handStrip = page.locator(".opponent .opponent-hand-backs");
    const scoreStrip = page.locator(".opponent .opponent-score-backs");
    const forecastStrip = page.locator(".opponent .opponent-forecast-backs");
    await expect(handStrip.locator(".card-back-mini .card-back-age")).toHaveText(["2", "4"]);
    await expect(scoreStrip.locator(".card-back-mini .card-back-age")).toHaveText(["1", "3", "5"]);
    await expect(forecastStrip.locator(".card-back-mini .card-back-age")).toHaveText(["3", "6"]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);

    // Clicking the hand strip opens Atlas's face-down hand modal.
    await handStrip.click();
    const handDialog = page.getByRole("dialog", { name: "Atlas’s hand" });
    await expect(handDialog).toBeVisible();
    await expect(handDialog.locator(".card-back-face .card-back-age")).toHaveText(["2", "4"]);
    await handDialog.getByRole("button", { name: "Close" }).click();
    await expect(handDialog).toBeHidden();

    // Clicking the score strip opens Atlas's face-down score pile modal.
    await scoreStrip.click();
    const scoreDialog = page.getByRole("dialog", { name: "Atlas’s score pile" });
    await expect(scoreDialog).toBeVisible();
    await expect(scoreDialog.locator(".card-back-face .card-back-age")).toHaveText(["1", "3", "5"]);
    await expect(scoreDialog).toContainText("9 total points");
    await scoreDialog.getByRole("button", { name: "Close" }).click();
    await expect(scoreDialog).toBeHidden();

    // Clicking the Forecast strip opens Atlas's face-down Forecast modal.
    await forecastStrip.click();
    const forecastDialog = page.getByRole("dialog", { name: "Atlas’s Forecast" });
    await expect(forecastDialog).toBeVisible();
    await expect(forecastDialog.locator(".card-back-face .card-back-age")).toHaveText(["3", "6"]);
    await forecastDialog.getByRole("button", { name: "Close" }).click();
    await expect(forecastDialog).toBeHidden();
  });
}

test("claimed regular achievements use the same player colors and emblems as special achievements", async ({
  page,
}) => {
  const game = position();
  game.view.seats = ["you", "bot", "bot2", "bot3"];
  game.view.store.specials = {
    you: ["wonder"],
    bot: ["empire"],
    bot2: ["universe"],
    bot3: ["world"],
  };
  game.view.store.specialPool = ["monument"];
  game.view.piles.push(
    { zone: "achievements", seat: "you", key: "1", count: 1, attrs: {} },
    { zone: "achievements", seat: "bot", key: "2", count: 1, attrs: {} },
    { zone: "achievements", seat: "bot2", key: "3", count: 1, attrs: {} },
    { zone: "achievements", seat: "bot3", key: "4", count: 1, attrs: {} },
    { zone: "achievementPool", key: "5", count: 1, attrs: {} },
  );

  await page.route("**/api/game", (route) => route.fulfill({ json: game }));
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/#play");
  await page.getByRole("button", { name: "Achievements", exact: true }).click();
  await expect(page.locator(".claims button")).toHaveCount(10);

  for (const [age, seat, special] of [
    [1, "you", "wonder"],
    [2, "bot", "empire"],
    [3, "bot2", "universe"],
    [4, "bot3", "world"],
  ] as const) {
    const claim = page.locator(`.claims button[data-age="${age}"]`);
    const specialRow = page.locator(`.special[data-special="${special}"]`);
    await expect(claim).toHaveAttribute("data-player", seat);
    await expect(claim.locator(".claim-owner svg")).toHaveCount(1);
    const specialBg = await specialRow.evaluate((el) => getComputedStyle(el).backgroundColor);
    await expect(claim).toHaveCSS("background-color", specialBg);
    await expect(claim).toHaveCSS("opacity", "1");
  }

  // Unclaimed available (Age 5) and removed (Age 6) regular achievements stay uncolored.
  await expect(page.locator('.claims button[data-age="5"]')).not.toHaveAttribute("data-player", /.+/);
  await expect(page.locator('.claims button[data-age="5"]')).toContainText("25 points");
  await expect(page.locator('.claims button[data-age="6"]')).not.toHaveAttribute("data-player", /.+/);
  await expect(page.locator('.claims button[data-age="6"]')).toContainText("Removed");
});

test("splayed stack inspector highlights active Echoes, fades covering cards to 15% after 200ms hover, and clicks through to front", async ({
  page,
  request,
}) => {
  const catalog = await (await request.get("/api/catalog")).json();
  type CardEntry = {
    id: string;
    name: string;
    set: string;
    color: string;
    slots: { slot: string; icon: string | null }[];
    effects: { kind: string; text: string }[];
  };
  const allCards = Object.values(catalog.cards as Record<string, CardEntry>);
  const echoCard = allCards.find(
    (c) =>
      c.effects.some((e) => e.kind === "echo") &&
      c.slots.some((s) => s.icon === "echo" && (s.slot === "bottomRight" || s.slot === "bottomLeft")),
  );
  if (!echoCard) throw new Error("Expected an Echoes card with a bottom echo icon");
  const echoSlot = echoCard.slots.find((s) => s.icon === "echo")?.slot;
  const splay = echoSlot === "bottomRight" ? "left" : "right";
  const sameColor = allCards.filter((c) => c.color === echoCard.color && c.id !== echoCard.id);
  const middleCard = sameColor[0];
  const topCard = sameColor[1];
  if (!middleCard || !topCard) throw new Error("Expected at least two other cards of the same color");

  const game = position();
  game.extensions = ["echoes"];
  game.view.piles = game.view.piles.filter(
    (p) => !(p.zone === "board" && p.seat === "you" && p.key === echoCard.color),
  );
  game.view.piles.push({
    zone: "board",
    seat: "you",
    key: echoCard.color,
    count: 3,
    cards: [echoCard.id, middleCard.id, topCard.id],
    attrs: { splay },
  });
  game.legalActions = [{ type: "dogma", color: echoCard.color as "blue", card: topCard.id }];

  await page.route("**/api/game", (route) => route.fulfill({ json: game }));
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/#play");
  await page.locator(`.mine .stack[data-color="${echoCard.color}"]`).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  // 1. Active Echoes section highlights the visible under-card echo when inspecting top card.
  const activeEchoes = dialog.locator(".active-echoes");
  await expect(activeEchoes).toBeVisible();
  await expect(activeEchoes).toContainText(echoCard.name);
  await expect(dialog.locator(`.choices button[data-active-echo="true"]`)).toContainText(echoCard.name);
  await expect(
    dialog.locator(`.stack-inspector .interactive-layer[data-card="${echoCard.id}"]`),
  ).toHaveAttribute("data-active-echo", "true");

  // 2. Hovering the bottom splayed card's exposed strip keeps covering cards opaque for <200ms,
  // then turns cards above it to 15% opacity with pointer-events: none after 200ms.
  const underLayer = dialog.locator(`.stack-inspector .interactive-layer[data-card="${echoCard.id}"]`);
  const topLayer = dialog.locator(`.stack-inspector .interactive-layer[data-card="${topCard.id}"]`);
  await underLayer.scrollIntoViewIfNeeded();
  const underBox = await underLayer.boundingBox();
  if (!underBox) throw new Error("Expected underLayer bounding box");
  const exposedX = splay === "left" ? underBox.x + underBox.width - 10 : underBox.x + 10;
  const exposedY = underBox.y + underBox.height / 2;

  await page.mouse.move(exposedX, exposedY);
  await expect(topLayer).not.toHaveAttribute("data-ghosted", "true");
  await page.waitForTimeout(260);
  await expect(topLayer).toHaveAttribute("data-ghosted", "true");
  await expect(topLayer).toHaveCSS("opacity", "0.15");
  await expect(topLayer).toHaveCSS("pointer-events", "none");

  // 3. Moving across into the middle of the under-card (right through transparent covering cards)
  // and clicking selects it and brings it to front just like clicking the list below.
  await page.mouse.click(underBox.x + underBox.width / 2, underBox.y + underBox.height / 2);
  await expect(dialog.locator(".face.full .card-title")).toHaveText(echoCard.name);
  await expect(underLayer).toHaveAttribute("aria-pressed", "true");
  await expect(underLayer).toHaveAttribute("data-front", "true");
  await expect(dialog.locator('.choices button[aria-pressed="true"]')).toContainText(echoCard.name);
});

test("Game Log collapses via arrow, tracks unread moves, fixes punctuation clusters, previews cards on hover, filters Match History, and responds to L/H shortcuts", async ({
  page,
}) => {
  const game = position();
  game.extensions = ["echoes"];
  game.history = [
    "You activated Hot Air Balloon's foreseen dogma.",
    "Atlas responded to Writing.",
    "You melded Writing.",
    "You claimed Age 1 achievement.",
  ];
  // Build a second state with an additional opponent move to verify unread badge when collapsed.
  const next = structuredClone(game);
  next.streamSeq += 1;
  next.history = ["Atlas melded Sailing.", ...game.history];
  let step = 0;

  await page.route("**/api/game", (route) => route.fulfill({ json: step === 0 ? game : next }));
  await page.route("**/api/move", (route) => {
    step = 1;
    return route.fulfill({ json: next });
  });

  await page.setViewportSize({ width: 1360, height: 860 });
  await page.goto("/#play");

  const layout = page.locator(".match-layout");
  const playfield = page.locator(".playfield");
  await expect(playfield).toBeVisible();
  const expandedBox = await playfield.boundingBox();
  if (!expandedBox) throw new Error("Expected playfield bounding box");
  const expandedWidth = expandedBox.width;

  // 1. Clicking a card link punctuation cluster keeps trailing '.' or "'s" attached with nowrap.
  const writingCluster = page.locator(".journal .log-card-cluster", { hasText: "Writing." }).first();
  await expect(writingCluster).toBeVisible();
  await expect(writingCluster).toHaveCSS("white-space", "nowrap");

  // 2. Desktop hovercard preview appears after ~200ms over a log card link without opening a modal,
  // and dismisses on Escape.
  const writingLink = page.locator(".journal").getByRole("button", { name: "Read Writing" }).first();
  await writingLink.hover();
  const hovercard = page.locator(".log-hovercard");
  await expect(hovercard).toBeVisible();
  await expect(hovercard.locator(".face.full .card-title")).toHaveText("Writing");
  await page.keyboard.press("Escape");
  await expect(hovercard).toBeHidden();

  // 3. Clicking the arrow collapses the log rail and widens the playfield; clicking title opens Match history.
  await page.getByRole("button", { name: "Collapse game log" }).click();
  await expect(layout).toHaveAttribute("data-log-collapsed", "true");
  const collapsedBox = await playfield.boundingBox();
  if (!collapsedBox) throw new Error("Expected collapsed playfield bounding box");
  expect(collapsedBox.width).toBeGreaterThan(expandedWidth + 150);

  // 4. Keyboard shortcut 'L' expands it back, and 'L' again collapses it.
  await page.keyboard.press("l");
  await expect(layout).not.toHaveAttribute("data-log-collapsed", "true");
  await page.keyboard.press("l");
  await expect(layout).toHaveAttribute("data-log-collapsed", "true");

  // 5. While collapsed, a new move updates the unread badge; expanding clears it.
  await page.getByRole("button", { name: /^Draw · Age/ }).click();
  const unreadBadge = page.locator(".journal-expand .journal-unread");
  await expect(unreadBadge).toBeVisible();
  await expect(unreadBadge).toHaveText("1");
  await page.getByRole("button", { name: /^Expand game log/ }).click();
  await expect(layout).not.toHaveAttribute("data-log-collapsed", "true");
  await expect(unreadBadge).toHaveCount(0);

  // 6. Clicking "Game log" title opens Match History modal with search & filters (and H toggles it).
  await page.getByRole("button", { name: "Open full game log" }).click();
  const historyDialog = page.getByRole("dialog", { name: "Match history" });
  await expect(historyDialog).toBeVisible();

  await historyDialog.getByRole("button", { name: "Achievements" }).click();
  await expect(historyDialog.locator(".entries li")).toHaveCount(1);
  await expect(historyDialog.locator(".entries")).toContainText("claimed Age 1");

  await historyDialog.getByRole("button", { name: "All moves" }).click();
  await historyDialog.getByRole("button", { name: "Atlas" }).click();
  await expect(historyDialog.locator(".entries li")).toHaveCount(1);
  await expect(historyDialog.locator(".entries")).toContainText("Atlas responded to Writing.");

  await historyDialog.getByRole("button", { name: "All players" }).click();
  const search = historyDialog.getByRole("searchbox", { name: "Search match history" });
  await search.fill("Sailing");
  await expect(historyDialog.locator(".entries li")).toHaveCount(1);
  await expect(historyDialog.locator(".entries")).toContainText("Sailing");

  // Typing 'h' inside search input must NOT close the modal.
  await search.press("h");
  await expect(historyDialog).toBeVisible();
  await historyDialog.getByRole("button", { name: "Reset filters" }).click();
  await search.blur();
  await page.keyboard.press("h");
  await expect(historyDialog).toBeHidden();
});

test("hovering a board stack shows a quick dogma-share and Echo preview tooltip", async ({
  page,
  request,
}) => {
  const catalog = await (await request.get("/api/catalog")).json();
  type CardEntry = {
    id: string;
    name: string;
    color: string;
    featured: string | null;
    slots: { slot: string; icon: string | null }[];
    effects: { kind: string; text: string }[];
  };
  const allCards = Object.values(catalog.cards as Record<string, CardEntry>);
  const echoCard = allCards.find(
    (c) =>
      c.effects.some((e) => e.kind === "echo") &&
      c.slots.some((s) => s.icon === "echo" && s.slot === "bottomRight"),
  );
  if (!echoCard) throw new Error("Expected Echoes card with bottomRight echo icon");
  const topCard = allCards.find(
    (c) =>
      c.color === echoCard.color && c.id !== echoCard.id && Boolean(c.featured) && c.effects.length > 0,
  );
  if (!topCard) throw new Error("Expected dogma card of same color");

  const game = position();
  game.extensions = ["echoes"];
  game.view.piles = game.view.piles.filter(
    (p) => !(p.zone === "board" && p.seat === "you" && p.key === echoCard.color),
  );
  game.view.piles.push({
    zone: "board",
    seat: "you",
    key: echoCard.color,
    count: 2,
    cards: [echoCard.id, topCard.id],
    attrs: { splay: "left" },
  });

  await page.route("**/api/game", (route) => route.fulfill({ json: game }));
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/#play");

  const stackBtn = page.locator(`.mine .stack[data-color="${echoCard.color}"]`);
  await stackBtn.hover();
  const tooltip = page.locator(".mine .dogma-tooltip");
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText(topCard.name);
  await expect(tooltip).toContainText("+1 Echo");
  await expect(tooltip).toContainText("Atlas");

  // Pressing Escape dismisses the tooltip without leaving focus trapped.
  await page.keyboard.press("Escape");
  await expect(tooltip).toBeHidden();
});

test("Achievements modal shows live progress for Base and expansion special achievements and hides it once claimed", async ({
  page,
  request,
}) => {
  const catalog = await (await request.get("/api/catalog")).json();
  type CardEntry = {
    id: string;
    color: string;
    value: number;
    slots: { slot: string; icon: string | null }[];
    effects: { kind: string; text: string }[];
  };
  const allCards = Object.values(catalog.cards as Record<string, CardEntry>);
  const blueCards = allCards.filter((c) => c.color === "blue");
  const redCards = allCards.filter((c) => c.color === "red");
  const clockCard =
    allCards.find((c) => c.slots.filter((s) => s.icon === "clock").length >= 2) ?? blueCards[0];
  if (!clockCard || !redCards[0]) throw new Error("Expected cards in catalog");

  const game = position();
  game.extensions = ["echoes", "unseen"];
  game.view.store.specials = { you: ["monument"], bot: [] };
  game.view.store.specialPool = [
    "world",
    "empire",
    "wonder",
    "universe",
    ...Object.keys(catalog.special ?? {}).filter((id) => id !== "monument"),
  ];
  // Reset viewer board stacks so splay count is deterministic.
  game.view.piles = game.view.piles.filter((p) => !(p.zone === "board" && p.seat === "you"));
  game.view.piles.push(
    {
      zone: "board",
      seat: "you",
      key: "blue",
      count: 2,
      cards: [blueCards[0].id, clockCard.id],
      attrs: { splay: "right" },
    },
    {
      zone: "board",
      seat: "you",
      key: "red",
      count: 1,
      cards: [redCards[0].id],
      attrs: { splay: "none" },
    },
    {
      zone: "forecast",
      seat: "you",
      count: 2,
      cards: [blueCards[0].id, redCards[0].id],
      attrs: {},
    },
    {
      zone: "safe",
      seat: "you",
      count: 3,
      backs: [
        { age: 1, set: "unseen" },
        { age: 2, set: "unseen" },
        { age: 3, set: "base" },
      ],
      attrs: {},
    },
  );

  await page.route("**/api/game", (route) => route.fulfill({ json: game }));
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/#play");

  await page.getByRole("button", { name: "Achievements", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Achievements" });
  await expect(dialog).toBeVisible();

  const world = dialog.locator('.special[data-special="world"]');
  await expect(world.locator(".special-progress-value")).toContainText("/12 clocks");
  await expect(world.getByRole("progressbar", { name: "World progress" })).toBeVisible();

  const wonder = dialog.locator('.special[data-special="wonder"]');
  await expect(wonder.locator(".special-progress-value")).toHaveText("1/5 colors splayed");

  const empire = dialog.locator('.special[data-special="empire"]');
  await expect(empire.locator(".special-progress-value")).toContainText("/6 icons ≥3");

  // Expansion specials in catalog also render live progress (if present in catalog).
  if (catalog.special?.["echoes-destiny"]) {
    await expect(
      dialog.locator('.special[data-special="echoes-destiny"] .special-progress-value'),
    ).toHaveText("2/5 in Forecast");
  }
  if (catalog.special?.["unseen-confidence"]) {
    await expect(
      dialog.locator('.special[data-special="unseen-confidence"] .special-progress-value'),
    ).toHaveText("3/4 secrets");
  }

  // Claimed special achievement keeps its player badge without a progress bar.
  const monument = dialog.locator('.special[data-special="monument"]');
  await expect(monument.locator(".special-progress")).toHaveCount(0);
  // Bold color-coded current/target numbers are rendered with progress bands.
  await expect(world.locator(".special-progress")).toHaveAttribute(
    "data-band",
    /^(zero|mid|close|ready)$/,
  );
  await expect(world.locator(".special-progress .num-current")).toBeVisible();
  await expect(world.locator(".special-progress .num-target")).toHaveText("12");
});

test("face-down cards show age and set, supply decks separate Base from extensions, and multi-step dogmas support manual stepping plus Auto toggle", async ({
  page,
  request,
}) => {
  const catalog = await (await request.get("/api/catalog")).json();
  type CardEntry = {
    id: string;
    name: string;
    color: "red" | "yellow" | "green" | "blue" | "purple";
    age?: number;
    value: number;
  };
  const before = position();
  const cards = Object.values(catalog.cards as Record<string, CardEntry>);
  const alchemy = cards.find((c) => c.id === "alchemy") ?? cards[0];
  const age4Cards = cards.filter((c) => (c.age ?? c.value) === 4 && c.id !== alchemy.id);
  const drawnA = age4Cards[0] ?? cards[1];
  const drawnB = age4Cards[1] ?? cards[2];
  const returnedCard =
    cards.find((c) => c.id !== alchemy.id && c.id !== drawnA.id && c.id !== drawnB.id) ?? cards[3];

  before.extensions = ["echoes", "unseen", "figures"];
  before.view.piles = before.view.piles.filter(
    (p) =>
      !(
        (p.zone === "hand" || p.zone === "score" || p.zone === "forecast" || p.zone === "safe") &&
        p.seat === "bot"
      ) &&
      !(p.zone === "hand" && p.seat === "you") &&
      !(p.zone === "board" && p.seat === "you" && p.key === alchemy.color),
  );
  before.view.piles.push(
    { zone: "echoesDeck", key: "1", count: 6, attrs: {} },
    { zone: "echoesDeck", key: "3", count: 4, attrs: {} },
    { zone: "unseenDeck", key: "2", count: 5, attrs: {} },
    { zone: "figuresDeck", key: "0", count: 15, attrs: {} },
    { zone: "figuresDeck", key: "1", count: 3, attrs: {} },
    { zone: "figuresDeck", key: "3", count: 2, attrs: {} },
    {
      zone: "board",
      seat: "you",
      key: alchemy.color,
      count: 1,
      cards: [alchemy.id],
      attrs: { splay: "none" },
    },
    {
      zone: "hand",
      seat: "you",
      count: 1,
      cards: [returnedCard.id],
      attrs: {},
    },
    {
      zone: "hand",
      seat: "bot",
      count: 2,
      backs: [
        { age: 2, set: "echoes" },
        { age: 5, set: "cities" },
      ],
      attrs: {},
    },
    {
      zone: "score",
      seat: "bot",
      count: 1,
      backs: [{ age: 4, set: "artifacts" }],
      attrs: {},
    },
    {
      zone: "safe",
      seat: "bot",
      count: 1,
      backs: [{ age: 3, set: "unseen" }],
      attrs: {},
    },
  );
  before.legalActions = [
    { type: "dogma", color: alchemy.color, card: alchemy.id },
    { type: "draw", age: 3 },
  ];

  const after = structuredClone(before);
  after.streamSeq = before.streamSeq + 1;
  after.history = [`You activated ${alchemy.name}.`, ...before.history];
  after.view.piles = after.view.piles.map((p) => {
    if (p.zone === "hand" && p.seat === "you") {
      return { ...p, count: 2, cards: [drawnA.id, drawnB.id] };
    }
    if (p.zone === "deck" && p.key === String(drawnA.age ?? drawnA.value)) {
      return { ...p, count: Math.max(0, p.count - 2) };
    }
    if (p.zone === "deck" && p.key === String(returnedCard.age ?? returnedCard.value)) {
      return { ...p, count: p.count + 1 };
    }
    return p;
  });

  await page.route("**/api/game", (route) => route.fulfill({ json: before }));
  await page.route("**/api/move", (route) => route.fulfill({ json: after }));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/#play");

  // 1. Face-down mini cards in opponent Hand, Score, and Safe show BOTH age and expansion set label.
  const botHandCards = page.locator(".opponent-hand-backs .card-back-mini");
  await expect(botHandCards).toHaveCount(2);
  await expect(botHandCards.nth(0).locator(".card-back-age")).toHaveText("2");
  await expect(botHandCards.nth(0).locator(".card-back-mini-set")).toHaveText("Ech");
  await expect(botHandCards.nth(1).locator(".card-back-age")).toHaveText("5");
  await expect(botHandCards.nth(1).locator(".card-back-mini-set")).toHaveText("Cit");

  const botScoreMini = page.locator(".opponent-score-backs .card-back-mini").first();
  await expect(botScoreMini.locator(".card-back-age")).toHaveText("4");
  await expect(botScoreMini.locator(".card-back-mini-set")).toHaveText("Art");

  const botSafeMini = page.locator(".opponent-safe-backs .card-back-mini").first();
  await expect(botSafeMini.locator(".card-back-age")).toHaveText("3");
  await expect(botSafeMini.locator(".card-back-mini-set")).toHaveText("Uns");

  // 2. Supply decks render separate Base and per-extension rows with independent counts and next-draw highlight.
  await expect(page.locator('.decks .deck-row[data-set="base"]')).toBeVisible();
  await expect(page.locator('.decks .deck-row[data-set="echoes"]')).toBeVisible();
  await expect(page.locator('.decks .deck-row[data-set="unseen"]')).toBeVisible();
  await expect(page.locator('.decks .deck-row[data-set="figures"]')).toBeVisible();
  await expect(page.locator('[data-deck-set="echoes"][data-deck-age="1"]')).toContainText("×6");
  await expect(page.locator('[data-deck-set="unseen"][data-deck-age="2"]')).toContainText("×5");
  await expect(page.locator('[data-deck-set="figures"][data-deck-age="0"]')).toContainText("×15");
  await expect(page.locator('[data-deck-set="base"][data-deck-age="3"]')).toHaveAttribute(
    "data-next-draw",
    "true",
  );
  await expect(page.locator('[data-deck-set="echoes"][data-deck-age="3"]')).toHaveAttribute(
    "data-next-draw",
    "true",
  );
  await expect(page.locator('[data-deck-set="figures"][data-deck-age="3"]')).not.toHaveAttribute(
    "data-next-draw",
    "true",
  );

  // 3. Bold color-coded player stat numbers are present.
  await expect(page.locator('.player[data-player="you"] .stat-score-num')).toBeVisible();
  await expect(page.locator('.player[data-player="you"] .stat-trophy-num')).toBeVisible();

  // 4. Multi-draw + return dogma opens in MANUAL mode by default so the user controls stepping and closing.
  await page.locator(`.player[data-player="you"] .stack[data-color="${alchemy.color}"]`).click();
  await page.getByRole("button", { name: "Activate dogma" }).click();

  const stage = page.locator(".dogma-stage");
  await expect(stage).toBeVisible();
  await expect(stage).toHaveAttribute("data-mode", "manual");
  await expect(stage).toHaveAttribute("data-hold-ms", "500");
  await expect(stage.locator(".dogma-stage-step-count")).toHaveText("Step 1/3");
  await expect(stage.locator('.dogma-stage-slot[data-arrived="true"]')).toHaveCount(1);

  // Stays open at Step 1/3 without auto-advancing or auto-closing in manual mode.
  await page.waitForTimeout(700);
  await expect(stage).toBeVisible();
  await expect(stage.locator(".dogma-stage-step-count")).toHaveText("Step 1/3");

  // Step 2: advance to second draw.
  await stage.getByRole("button", { name: "Next step" }).click();
  await expect(stage.locator(".dogma-stage-step-count")).toHaveText("Step 2/3");
  await expect(stage.locator('.dogma-stage-slot[data-arrived="true"]')).toHaveCount(2);

  // Step 3: advance to discard/return phase -> Complete, still stays open until user clicks Done.
  await stage.getByRole("button", { name: "Next: Discard" }).click();
  await expect(stage.locator(".dogma-stage-step-count")).toHaveText("Step 3/3");
  await expect(stage).toHaveAttribute("data-phase", "hold");
  await page.waitForTimeout(700);
  await expect(stage).toBeVisible();

  // User decides when to close.
  await stage.getByRole("button", { name: "Done" }).click();
  await expect(stage).toHaveCount(0);

  // 5. Toggling Auto switch ON persists preference and auto-advances + auto-closes after 500ms.
  await page.reload();
  await page.locator(`.player[data-player="you"] .stack[data-color="${alchemy.color}"]`).click();
  await page.getByRole("button", { name: "Activate dogma" }).click();
  await expect(stage).toBeVisible();
  const autoSwitch = stage.getByRole("switch", { name: "Auto" });
  await expect(autoSwitch).not.toBeChecked();
  await autoSwitch.click();
  await expect(autoSwitch).toBeChecked();
  await expect(stage).toHaveAttribute("data-mode", "auto");
  expect(await page.evaluate(() => localStorage.getItem("innovation.dogmaAutoStep"))).toBe("on");
  await expect(stage).toHaveCount(0, { timeout: 6000 });

  // 6. Multi-extension Supply Decks do not cause horizontal overflow on 390px mobile screens.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
