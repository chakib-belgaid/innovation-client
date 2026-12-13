import { position } from "../e2e/table.fixture";
import {
  type Catalog,
  type Snapshot,
  achievementCount,
  bonusPoints,
  cityAchievements,
  figureAchievements,
  heldDecrees,
  icons,
  pile,
  supplyAges,
  yourPoints,
} from "../src/model";
import { expect, test } from "bun:test";
import { selectedSeats, selectExtensions } from "../server/matches";
import { choose } from "../server/bot";

test("only installed extensions are allowed, in a stable order with Base implicit", () => {
  expect(selectExtensions([])).toEqual([]);
  expect(selectExtensions(["figures", "artifacts", "echoes", "unseen", "cities"])).toEqual([
    "unseen",
    "echoes",
    "cities",
    "artifacts",
    "figures",
  ]);
  for (const selection of [null, "echoes", ["base"], ["unseen", "unseen"], ["unknown"], [{}]]) {
    expect(() => selectExtensions(selection)).toThrow("extension");
  }
});

test("splayed Echoes bonuses use the highest visible value plus one for each other bonus", () => {
  const game = position();
  const catalog = {
    cards: Object.fromEntries(
      game.view.piles.flatMap((p) => p.cards ?? []).map((id) => [id, { slots: [] }]),
    ),
    visible: { left: ["bottomRight"] },
  } as unknown as Catalog;
  const red = pile(game.view, "board", "you", "red");
  const bonus = (bonus_points: number, slot: string) => ({ icon: "bonus", bonus_points, slot });
  catalog.cards.B001.slots = [bonus(9, "bottomLeft"), bonus(4, "bottomRight")];
  catalog.cards.B002.slots = [bonus(3, "bottomRight")];
  catalog.cards.B003.slots = [bonus(1, "bottomRight")];
  expect(bonusPoints(game.view, "you", catalog)).toBe(6);
  red.attrs.splay = "none";
  expect(bonusPoints(game.view, "you", catalog)).toBe(1);
});

test("Cities flags/fountains, Artifacts museums, and Figures decrees and karmas count accurately", () => {
  const game = position();
  const v = game.view;
  const catalog = {
    sets: {
      base: { available: 115, total: 115 },
      unseen: { available: 115, total: 115 },
      echoes: { available: 115, total: 115 },
      cities: { available: 115, total: 115 },
      artifacts: { available: 115, total: 115 },
      figures: { available: 130, total: 130 },
    },
    visible: { none: [], left: ["topRight", "bottomRight"], right: ["topLeft", "bottomLeft"] },
    cards: {
      C001: {
        id: "C001",
        set: "cities",
        name: "Athens",
        color: "red",
        value: 1,
        age: 1,
        featured: null,
        slots: [
          { slot: "topLeft", icon: "fountain" },
          { slot: "bottomLeft", icon: "flag" },
        ],
        effects: [],
      },
      F002: {
        id: "F002",
        set: "figures",
        name: "Fu Xi",
        color: "red",
        value: 1,
        age: 1,
        featured: null,
        slots: [
          { slot: "topLeft", icon: "person" },
          { slot: "bottomLeft", icon: "castle" },
          { slot: "bottomRight", icon: "castle" },
        ],
        effects: [{ kind: "karma", text: "Castle bonus" }],
      },
      F086: {
        id: "F086",
        set: "figures",
        name: "Pele",
        color: "blue",
        value: 9,
        age: 9,
        featured: null,
        slots: [
          { slot: "topLeft", icon: "person" },
          { slot: "bottomLeft", icon: "person" },
          { slot: "bottomRight", icon: "person" },
        ],
        effects: [{ kind: "karma", text: "Person achievements" }],
      },
      B016: {
        id: "B016",
        set: "base",
        name: "Mapmaking",
        color: "green",
        value: 2,
        age: 2,
        featured: "crown",
        slots: [{ slot: "topLeft", icon: "crown" }],
        effects: [],
      },
      B022: {
        id: "B022",
        set: "base",
        name: "Calendar",
        color: "blue",
        value: 2,
        age: 2,
        featured: "leaf",
        slots: [{ slot: "topLeft", icon: "leaf" }],
        effects: [],
      },
    },
  } as unknown as Catalog;

  v.piles = [
    { zone: "board", seat: "you", key: "red", count: 1, cards: ["C001"], attrs: { splay: "none" } },
    { zone: "board", seat: "you", key: "blue", count: 1, cards: ["F086"], attrs: { splay: "none" } },
    { zone: "board", seat: "bot", key: "red", count: 1, cards: ["F002"], attrs: { splay: "none" } },
    { zone: "hand", seat: "you", count: 1, cards: ["B016"], attrs: {} },
    { zone: "score", seat: "you", count: 2, cards: ["B016", "B022"], attrs: {} },
  ];
  v.store.claimedMuseums = { you: ["artifacts-museum-1"] };
  v.store.decrees = { "figures-war": "you", "figures-trade": "bot" };

  expect(cityAchievements(v, "you", catalog)).toBe(2);
  expect(heldDecrees(v, "you")).toBe(1);
  expect(heldDecrees(v, "bot")).toBe(1);
  // F086 gives 1 achievement per 2 person icons (3 person -> 1).
  expect(figureAchievements(v, "you", catalog)).toBe(1);
  // 0 standard + 0 special + 1 museum + 1 decree + 2 city + 1 figure = 5
  expect(achievementCount(v, "you", catalog)).toBe(5);
  // Bot has F002 with 2 raw castles -> +2 castle, +2 factory => 4 castle, 2 factory, 1 person.
  expect(icons(v, "bot", catalog)).toEqual({ person: 1, castle: 4, factory: 2 });
  // Score: 2 + 2 = 4 points (viewer has 0 castles so opp F002 subtracts 0).
  expect(yourPoints(v, catalog)).toBe(4);
  // Age 0 only appears in supply when introduced.
  expect(supplyAges(v)[0]).toBe(1);
  v.store.age0Introduced = true;
  expect(supplyAges(v)[0]).toBe(0);
});

test("bot handles showcase, decree, auspice, endorse and board achieve actions", () => {
  const game = position();
  const catalog = {
    sets: { figures: { available: 130, total: 130 } },
    visible: { none: [] },
    cards: {
      B012: {
        id: "B012",
        set: "base",
        name: "Writing",
        color: "blue",
        value: 1,
        age: 1,
        featured: "bulb",
        slots: [{ slot: "topLeft", icon: "bulb" }],
        effects: [{ kind: "non_demand", text: "Draw a 2." }],
      },
      B018: {
        id: "B018",
        set: "base",
        name: "Archery",
        color: "red",
        value: 1,
        age: 1,
        featured: "castle",
        slots: [{ slot: "topLeft", icon: "castle" }],
        effects: [{ kind: "demand", text: "I demand you draw a 1." }],
      },
    },
  } as unknown as Catalog;
  game.view.piles = [
    { zone: "board", seat: "you", key: "blue", count: 1, cards: ["B012"], attrs: {} },
    { zone: "hand", seat: "you", count: 1, cards: ["B018"], attrs: {} },
  ];
  const snap: Snapshot = {
    ...game,
    legalActions: [
      { type: "showcase", dogma: false },
      { type: "showcase", dogma: true },
    ],
  };
  expect(choose(snap, catalog, () => 0.5).index).toBe(1);
  const decreeSnap: Snapshot = {
    ...game,
    legalActions: [
      { type: "draw", age: 1 },
      { type: "decree", decreeId: "figures-war" },
      { type: "dogma", color: "blue", card: "B012", auspice: true },
    ],
  };
  expect(choose(decreeSnap, catalog, () => 0.5).index).toBe(1);
  const boardAchieveSnap: Snapshot = {
    ...game,
    legalActions: [
      { type: "decree", decreeId: "figures-war" },
      { type: "achieve", age: 1, fromBoardColor: "blue", required: 5 },
    ],
  };
  expect(choose(boardAchieveSnap, catalog, () => 0.5).index).toBe(1);
});

test("player counts must be integers from 2 to 4", () => {
  for (const count of [1, 5, 3.5, "3", false, null])
    expect(() => selectedSeats(count)).toThrow("players");
  expect(selectedSeats(4)).toEqual(["you", "bot", "bot2", "bot3"]);
});
