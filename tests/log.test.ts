import { expect, test } from "bun:test";
import { position } from "../e2e/table.fixture";
import { appendLog, describeMove, describeMoves, detailSegments, entryTextSegments } from "../src/log";
import { type Catalog, pile } from "../src/model";

const catalog = {
  cards: {
    ...Object.fromEntries(
      position()
        .view.piles.flatMap((p) => p.cards ?? [])
        .map((id) => [id, { slots: [] }]),
    ),
    B012: { id: "B012", set: "base", name: "Writing", slots: [] },
    B020: { id: "B020", set: "base", name: "Currency", value: 2 },
    B104: { id: "B104", set: "base", name: "A.I.", value: 10, slots: [] },
    A055: { id: "A055", set: "artifacts", name: "Almira, Queen of Castile", value: 5, slots: [] },
    F012: { id: "F012", set: "figures", name: "Plato", value: 2, slots: [] },
    E065: {
      id: "E065",
      set: "echoes",
      name: "Kaleidoscope",
      value: 6,
      slots: [{ slot: "bottomLeft", icon: "bonus", bonus_points: 6 }],
    },
  },
  special: { wonder: { name: "Wonder" } },
  visible: {},
} as unknown as Catalog;

test("the log reports an actual draw age without naming hidden cards", () => {
  const before = position();
  before.legalActions = [];
  before.view.store.turn.active = 1;
  const after = structuredClone(before);
  after.history.unshift("Atlas drew a card.");
  pile(after.view, "deck", undefined, "3").count--;
  const hand = pile(after.view, "hand", "bot");
  hand.count++;
  hand.cards = ["B020"];
  const entry = describeMove(before, after, catalog);
  expect(entry.text).toBe("Atlas drew from Age 3.");
  expect(entry.seat).toBe("bot");
  expect(entry.card).toBeUndefined();
  expect(entry.details).toEqual([]);
});
test("the log reports Age 0 draws when Age 0 is introduced", () => {
  const before = position();
  before.view.store.age0Introduced = true;
  before.view.piles.push({ zone: "figuresDeck", key: "0", count: 15, attrs: {} });
  const after = structuredClone(before);
  after.history.unshift("You drew a card.");
  pile(after.view, "figuresDeck", undefined, "0").count--;
  const entry = describeMove(before, after, catalog);
  expect(entry.text).toBe("You drew from Age 0.");
});
test("a choice reports the visible effects, without repeating the dogma or leaking an answer", () => {
  const before = position();
  before.history.unshift("You activated Writing.");
  before.view.pending = { seat: "bot", own: false, prompt: "B012.pick" };
  const after = structuredClone(before);
  after.view.pending = null;
  pile(after.view, "board", "you", "blue").attrs.splay = "right";
  after.view.piles.push({ zone: "score", seat: "bot", cards: ["B020"], count: 1, attrs: {} });
  expect(describeMove(before, after, catalog)).toMatchObject({
    turn: 11,
    seat: "bot",
    card: "B012",
    text: "Atlas responded to Writing.",
    details: ["You · blue splayed right", "Atlas · +1 scored card"],
  });
});

test("the chooser, special achievement owner and winner can all be different seats", () => {
  const before = position();
  before.view.seats = ["you", "bot", "bot2", "bot3"];
  before.view.store.turn.active = 1;
  before.view.pending = { seat: "bot2", own: false, prompt: "B012.pick" };
  const after = structuredClone(before);
  after.view.pending = null;
  after.view.store.specials.bot3 = ["wonder"];
  after.view.status = { finished: true, winners: ["bot2"], reason: "card_effect" };
  expect(describeMove(before, after, catalog)).toMatchObject({
    seat: "bot2",
    text: "Sage responded to Writing.",
    details: ["Iris · claimed Wonder", "Sage won · Card effect"],
  });
});

test("a refresh that skipped moves rebuilds the log from the server instead of guessing one move", async () => {
  const { catchUp } = await import("../src/log");
  const before = { ...position(), moves: 4 };
  const after = structuredClone(before);
  after.view.store.turn.active = 0;
  after.streamSeq += 2;
  after.moves = 6;
  after.history.unshift("Atlas drew a card.", "Atlas melded Writing.");
  const old = [{ id: 1, seat: "you" as const, text: "You melded Writing.", details: [] }];
  const skipped = catchUp(before, after, catalog, old);
  expect(skipped.animate).toBe(false);
  expect(skipped.entries.map((e) => [e.seat, e.text])).toEqual(
    after.history.map((t) => [t.startsWith("Atlas") ? "bot" : "you", t]),
  );

  const next = structuredClone(before);
  next.streamSeq += 3;
  next.moves = 5;
  next.history.unshift("You drew a card.");
  const one = catchUp(before, next, catalog, old);
  expect(one.animate).toBe(true);
  expect(one.entries).toHaveLength(2);

  expect(catchUp(before, structuredClone(before), catalog, old)).toEqual({
    entries: old,
    animate: false,
  });
});

test("an opening card is credited to the player who chose it, even before the host", () => {
  const before = position();
  before.view.viewer = "bot";
  before.view.store.turn.phase = "setup";
  before.view.store.meldCommitted = { you: false, bot: false };
  const after = structuredClone(before);
  after.view.store.meldCommitted.bot = true;
  after.history.unshift("You chose an opening card.");
  expect(describeMove(before, after, catalog)).toMatchObject({
    seat: "bot",
    text: "You chose an opening card.",
  });
});

test("log text and detail segmenters link card names with punctuation and avoid player-name collisions", () => {
  expect(entryTextSegments({ text: "You activated A.I..", card: "B104" }, catalog)).toEqual([
    { offset: 0, text: "You activated " },
    { offset: 14, text: "A.I.", card: "B104" },
    { offset: 18, text: "." },
  ]);
  expect(
    entryTextSegments({ text: "Plato activated Plato on Plato’s board.", card: "F012" }, catalog),
  ).toEqual([
    { offset: 0, text: "Plato activated " },
    { offset: 16, text: "Plato", card: "F012" },
    { offset: 21, text: " on Plato’s board." },
  ]);
  expect(detailSegments("Atlas opened with Writing.", catalog)).toEqual([
    { offset: 0, text: "Atlas opened with " },
    { offset: 18, text: "Writing", card: "B012" },
    { offset: 25, text: "." },
  ]);
  expect(
    detailSegments("Atlas · +1 in hand, Almira, Queen of Castile on top, Writing on top", catalog),
  ).toEqual([
    { offset: 0, text: "Atlas · +1 in hand, " },
    { offset: 20, text: "Almira, Queen of Castile", card: "A055" },
    { offset: 44, text: " on top, " },
    { offset: 53, text: "Writing", card: "B012" },
    { offset: 60, text: " on top" },
  ]);
  expect(detailSegments("Plato · +1 in hand, claimed Wonder", catalog)).toEqual([
    { offset: 0, text: "Plato · +1 in hand, claimed Wonder" },
  ]);
});

test("log reports junked/removed achievement pools, Forecast promotions, opponent bonuses, Parley, and does not trim at 100 entries", () => {
  const before = position();
  before.view.store.turn.active = 1;
  before.view.pending = { seat: "bot", own: false, prompt: "echoes.promote" };
  before.view.piles.push(
    { zone: "achievementPool", key: "5", count: 1, attrs: {} },
    { zone: "achievementPool", key: "6", count: 1, attrs: {} },
    { zone: "achievementPool", key: "8", count: 1, attrs: {} },
    { zone: "junk", key: "5", count: 0, attrs: {} },
    { zone: "junk", key: "6", count: 0, attrs: {} },
  );
  const after = structuredClone(before);
  after.view.pending = null;
  after.view.piles.push({
    zone: "board",
    seat: "bot",
    key: "purple",
    cards: ["E065"],
    count: 1,
    attrs: {},
  });
  pile(after.view, "achievementPool", undefined, "5").count = 0;
  pile(after.view, "achievementPool", undefined, "6").count = 0;
  pile(after.view, "achievementPool", undefined, "8").count = 0;
  pile(after.view, "junk", undefined, "5").count = 1;
  pile(after.view, "junk", undefined, "6").count = 1;

  const entry = describeMove(before, after, catalog);
  expect(entry.text).toBe("Atlas promoted Kaleidoscope from Forecast.");
  expect(entry.card).toBe("E065");
  expect(entry.details).toContain("Atlas · +6 points, Kaleidoscope on top");
  expect(entry.details).toContain("Achievements · Age 5, 6 junked");
  expect(entry.details).toContain("Achievements · Age 8 removed from pool");

  // Skipping an optional echoes.promote choice does not falsely claim a promotion.
  const skipBefore = position();
  skipBefore.view.pending = { seat: "you", own: true, prompt: "echoes.promote" };
  skipBefore.view.piles.push({ zone: "forecast", seat: "you", count: 1, attrs: {} });
  const skipAfter = structuredClone(skipBefore);
  skipAfter.view.pending = null;
  const skippedEntry = describeMove(skipBefore, skipAfter, catalog);
  expect(skippedEntry.text).toBe("You skipped Forecast promotion.");
  expect(skippedEntry.card).toBeUndefined();

  // appendLog keeps full history past 100 entries without trimming.
  const existing = Array.from({ length: 115 }, (_, i) => ({
    id: i + 1,
    seat: "you" as const,
    text: `Move ${i + 1}`,
    details: [],
  }));
  const appended = appendLog(before, after, catalog, existing);
  expect(appended).toHaveLength(116);
});

test("log distinguishes Parley skip vs pay and splits post-choice dogma effects onto the active turn owner", () => {
  // 1. Atlas skips Parley on Iris's Woodworking -> Sage's share and Iris's meld are attributed to Iris, not Atlas.
  const before = position();
  before.view.seats = ["you", "bot", "bot2", "bot3"];
  before.view.store.turn.active = 3; // Iris's turn
  before.history.unshift("Iris activated Writing.");
  before.view.pending = { seat: "bot", own: false, prompt: "base.parley_share:B012" };
  before.moves = 10;
  before.view.piles.push(
    { zone: "hand", seat: "bot2", count: 1, attrs: {} },
    { zone: "hand", seat: "bot3", count: 1, attrs: {} },
  );
  const after = structuredClone(before);
  after.streamSeq++;
  after.moves = 11;
  after.view.pending = null;
  after.lastChoice = { moves: 11, seat: "bot", prompt: "base.parley_share:B012", skipped: true };
  pile(after.view, "hand", "bot2").count = 2; // Sage shared
  pile(after.view, "hand", "bot3").count = 2; // Iris resolved

  const split = describeMoves(before, after, catalog);
  expect(split).toHaveLength(2);
  expect(split[1]).toMatchObject({
    seat: "bot",
    card: "B012",
    text: "Atlas declined Parley (did not share Writing).",
    details: [],
  });
  expect(split[0]).toMatchObject({
    seat: "bot3",
    card: "B012",
    text: "Iris’s Writing resolved.",
    details: ["Sage · +1 in hand", "Iris · +1 in hand"],
  });

  // 2. Parley avoid demand: skipped vs paid.
  const avoidBefore = position();
  avoidBefore.view.seats = ["you", "bot", "bot2", "bot3"];
  avoidBefore.view.store.turn.active = 3;
  avoidBefore.view.pending = { seat: "bot", own: false, prompt: "base.parley_avoid_demand:B012" };
  avoidBefore.moves = 20;

  const skippedDemand = structuredClone(avoidBefore);
  skippedDemand.moves = 21;
  skippedDemand.view.pending = null;
  skippedDemand.lastChoice = {
    moves: 21,
    seat: "bot",
    prompt: "base.parley_avoid_demand:B012",
    skipped: true,
  };
  expect(describeMove(avoidBefore, skippedDemand, catalog).text).toBe(
    "Atlas skipped Parley (taking Writing demand).",
  );

  const paidDemand = structuredClone(avoidBefore);
  paidDemand.moves = 21;
  paidDemand.view.pending = null;
  paidDemand.lastChoice = {
    moves: 21,
    seat: "bot",
    prompt: "base.parley_avoid_demand:B012",
    skipped: false,
  };
  expect(describeMove(avoidBefore, paidDemand, catalog).text).toBe(
    "Atlas paid Parley to avoid Writing demand.",
  );

  // 3. Opponent public score backs log exact point deltas.
  const scoreBefore = position();
  scoreBefore.view.piles.push({
    zone: "score",
    seat: "bot",
    count: 1,
    backs: [{ age: 3, set: "base" }],
    attrs: {},
  });
  const scoreAfter = structuredClone(scoreBefore);
  const botScore = pile(scoreAfter.view, "score", "bot");
  botScore.count = 2;
  botScore.backs = [
    { age: 3, set: "base" },
    { age: 7, set: "echoes" },
  ];
  expect(describeMove(scoreBefore, scoreAfter, catalog).details).toContain("Atlas · +7 points");
});
