import { expect, test } from "bun:test";
import { position } from "../e2e/table.fixture";
import { describeMove } from "../src/log";
import { type Catalog, pile } from "../src/model";

const catalog = {
  cards: {
    ...Object.fromEntries(
      position()
        .view.piles.flatMap((p) => p.cards ?? [])
        .map((id) => [id, { slots: [] }]),
    ),
    B012: { id: "B012", name: "Writing", slots: [] },
    B020: { id: "B020", name: "Currency", value: 2 },
  },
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
