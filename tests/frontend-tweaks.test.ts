import { expect, test } from "bun:test";
import type { Entry } from "../src/log";
import { type Catalog, type Game, type View, activeStackEchoes } from "../src/model";
import { buildMovePlan, resolveDepartedDestination, splayCalloutLabel } from "../src/motion-plan";
import {
  formatDocumentTitle,
  isActionableTurn,
  shouldNotifyTurn,
  turnNoticeContent,
} from "../src/notify";

function makeGame(overrides: Partial<Game> = {}): Game {
  const base: Game = {
    version: 1,
    streamSeq: 1,
    resolution: null,
    history: [],
    legalActions: [{ type: "draw", age: 1 }],
    players: {
      you: { name: "You", kind: "human" },
      bot: { name: "Martishka", kind: "human" },
    },
    view: {
      matchId: "m1",
      viewer: "you",
      seats: ["you", "bot"],
      pending: null,
      status: { finished: false, winners: [], reason: null },
      piles: [
        { zone: "deck", key: "1", count: 10, attrs: {} },
        { zone: "deck", key: "2", count: 10, attrs: {} },
        { zone: "hand", seat: "you", count: 2, cards: ["B001", "B002"], attrs: {} },
        { zone: "hand", seat: "bot", count: 2, attrs: {} },
        { zone: "score", seat: "you", count: 0, cards: [], attrs: {} },
        { zone: "score", seat: "bot", count: 0, backs: [], attrs: {} },
      ],
      store: {
        turn: { phase: "playing", active: 0, actionsRemaining: 2, turnNumber: 4 },
        target: 6,
        specials: { you: [], bot: [] },
        specialPool: [],
        meldCommitted: { you: true, bot: true },
      },
    },
  };
  return {
    ...base,
    ...overrides,
    view: overrides.view ?? base.view,
  };
}

test("turn notification helpers detect waiting-to-actionable transitions and suppress non-player views", () => {
  const waiting = makeGame({ legalActions: [] });
  const myTurn = makeGame({ legalActions: [{ type: "draw", age: 2 }] });
  const myChoice = makeGame({
    legalActions: [
      {
        type: "answer",
        choice: { prompt: "B001.return", min: 1, max: 1, ordered: false, options: [] },
      },
    ],
  });
  const finished = makeGame({
    view: {
      ...myTurn.view,
      status: { finished: true, winners: ["you"], reason: "achievements" },
    },
  });
  const spectator = makeGame({ spectator: true });
  const botHost = makeGame({
    players: { you: { name: "You", kind: "bot" }, bot: { name: "Atlas", kind: "bot" } },
  });

  expect(isActionableTurn(waiting)).toBe(false);
  expect(isActionableTurn(myTurn)).toBe(true);
  expect(isActionableTurn(myTurn, true)).toBe(false);
  expect(isActionableTurn(myChoice)).toBe(true);
  expect(isActionableTurn(finished)).toBe(false);
  expect(isActionableTurn(spectator)).toBe(false);
  expect(isActionableTurn(botHost)).toBe(false);

  // Waiting -> My turn fires once.
  expect(shouldNotifyTurn({ matchId: "m1", actionable: false }, myTurn)).toBe(true);
  // Action 1 -> Action 2 of my own turn does NOT re-notify.
  expect(shouldNotifyTurn({ matchId: "m1", actionable: true }, myTurn)).toBe(false);
  // Different match does NOT spuriously fire.
  expect(shouldNotifyTurn({ matchId: "other", actionable: false }, myTurn)).toBe(false);
  // Replay suppresses notifications.
  expect(shouldNotifyTurn({ matchId: "m1", actionable: false }, myTurn, true)).toBe(false);

  const entry: Entry = { id: 2, seat: "bot", text: "Martishka melded Liquid Fire.", details: [] };
  expect(turnNoticeContent(myTurn, entry)).toEqual({
    kind: "turn",
    title: "Your turn",
    body: "Martishka melded Liquid Fire · Turn 4 · 2 actions",
  });
  expect(turnNoticeContent(myChoice, entry)).toEqual({
    kind: "choice",
    title: "Your choice",
    body: "Martishka melded Liquid Fire. Respond to continue.",
  });

  expect(formatDocumentTitle(waiting)).toBe("Innovation");
  expect(formatDocumentTitle(myTurn)).toBe("● Your turn — Innovation");
  expect(formatDocumentTitle(myChoice)).toBe("● Your choice — Innovation");
  expect(formatDocumentTitle(myTurn, true)).toBe("Innovation");
});

test("buildMovePlan identifies multi-effect dogmas, deck draws/returns, and splay transitions", () => {
  const start: View = {
    matchId: "m1",
    viewer: "you",
    seats: ["you", "bot"],
    pending: null,
    status: { finished: false, winners: [], reason: null },
    piles: [
      { zone: "deck", key: "1", count: 8, attrs: {} },
      { zone: "deck", key: "2", count: 8, attrs: {} },
      {
        zone: "board",
        seat: "you",
        key: "blue",
        count: 2,
        cards: ["B001", "B002"],
        attrs: { splay: "none" },
      },
    ],
    store: {
      turn: { phase: "playing", active: 0, actionsRemaining: 2, turnNumber: 5 },
      target: 6,
      specials: { you: [], bot: [] },
      specialPool: [],
      meldCommitted: { you: true, bot: true },
    },
  };
  const end: View = structuredClone(start);
  end.piles[0].count = 9; // 1 Age 1 card returned
  end.piles[1].count = 6; // 2 Age 2 cards drawn
  end.piles[2].attrs.splay = "left";

  const dogmaEntry: Entry = {
    id: 10,
    seat: "you",
    text: "You activated Writing.",
    details: ["You · +2 in hand, blue splayed left"],
    card: "B002",
  };
  const plan = buildMovePlan(start, end, dogmaEntry);
  expect(plan.choreographed).toBe(true);
  expect(plan.dogma).toBe(true);
  expect(plan.drawnAges).toEqual([{ age: 2, count: 2 }]);
  expect(plan.returnedAges).toEqual([{ age: 1, count: 1 }]);
  expect(plan.splayChanges).toEqual([{ seat: "you", color: "blue", direction: "left" }]);
  expect(splayCalloutLabel("left")).toBe("Splayed ←");
  expect(splayCalloutLabel("none")).toBe("Unsplayed");

  // Simple single draw is not choreographed.
  const simpleEnd: View = structuredClone(start);
  simpleEnd.piles[0].count = 7;
  const drawEntry: Entry = { id: 11, seat: "you", text: "You drew from Age 1.", details: [] };
  const simplePlan = buildMovePlan(start, simpleEnd, drawEntry);
  expect(simplePlan.choreographed).toBe(false);
  expect(simplePlan.drawnAges).toEqual([{ age: 1, count: 1 }]);
});

test("resolveDepartedDestination maps returned, scored, tucked, transferred, and junked cards", () => {
  const catalog = {
    cards: {
      B001: {
        id: "B001",
        set: "base",
        name: "Archery",
        color: "red",
        value: 1,
        age: 1,
        slots: [],
        effects: [],
        featured: null,
      },
      B002: {
        id: "B002",
        set: "base",
        name: "Metalworking",
        color: "red",
        value: 1,
        age: 1,
        slots: [],
        effects: [],
        featured: null,
      },
      B003: {
        id: "B003",
        set: "base",
        name: "Calendar",
        color: "blue",
        value: 2,
        age: 2,
        slots: [],
        effects: [],
        featured: null,
      },
      B004: {
        id: "B004",
        set: "base",
        name: "Clothing",
        color: "green",
        value: 1,
        age: 1,
        slots: [],
        effects: [],
        featured: null,
      },
      B005: {
        id: "B005",
        set: "base",
        name: "Writing",
        color: "blue",
        value: 1,
        age: 1,
        slots: [],
        effects: [],
        featured: null,
      },
    },
    sets: {},
    special: {},
    glyphs: {},
    motifs: {},
    visible: {},
  } as unknown as Catalog;

  const base: View = {
    matchId: "m1",
    viewer: "you",
    seats: ["you", "bot"],
    pending: null,
    status: { finished: false, winners: [], reason: null },
    piles: [
      { zone: "deck", key: "1", count: 5, attrs: {} },
      { zone: "deck", key: "2", count: 5, attrs: {} },
      { zone: "hand", seat: "you", count: 4, cards: ["B001", "B002", "B003", "B004"], attrs: {} },
      { zone: "hand", seat: "bot", count: 1, attrs: {} },
      { zone: "score", seat: "you", count: 0, cards: [], attrs: {} },
      { zone: "board", seat: "you", key: "red", count: 1, cards: ["B005"], attrs: { splay: "none" } },
      { zone: "junk", key: "1", count: 0, attrs: {} },
    ],
    store: {
      turn: { phase: "playing", active: 0, actionsRemaining: 2, turnNumber: 2 },
      target: 6,
      specials: { you: [], bot: [] },
      specialPool: [],
      meldCommitted: { you: true, bot: true },
    },
  };

  // Scored
  const scored = structuredClone(base);
  scored.piles[4].count = 1;
  scored.piles[4].cards = ["B001"];
  expect(resolveDepartedDestination("B001", "hand", base, scored, catalog)).toEqual({
    kind: "score",
    seat: "you",
    label: "Scored",
  });

  // Tucked under board stack
  const tucked = structuredClone(base);
  tucked.piles[5].count = 2;
  tucked.piles[5].cards = ["B002", "B005"];
  expect(resolveDepartedDestination("B002", "hand", base, tucked, catalog)).toEqual({
    kind: "board",
    seat: "you",
    color: "red",
    label: "Tucked",
  });

  // Returned to deck
  const returned = structuredClone(base);
  returned.piles[1].count = 6;
  expect(resolveDepartedDestination("B003", "hand", base, returned, catalog)).toEqual({
    kind: "deck",
    age: 2,
    label: "Returned",
  });

  // Transferred to opponent hand
  const transferred = structuredClone(base);
  transferred.piles[3].count = 2;
  expect(resolveDepartedDestination("B004", "hand", base, transferred, catalog)).toEqual({
    kind: "hand",
    seat: "bot",
    label: "Transferred",
  });

  // Junked
  const junked = structuredClone(base);
  junked.piles[6].count = 1;
  expect(resolveDepartedDestination("B004", "hand", base, junked, catalog)).toEqual({
    kind: "junk",
    label: "Junked",
  });
});

test("activeStackEchoes returns only cards with visible echo icons in bottom-to-top order", () => {
  const catalog = {
    cards: {
      E001: {
        id: "E001",
        set: "echoes",
        name: "Bangle",
        color: "red",
        value: 1,
        featured: "castle",
        slots: [
          { slot: "topLeft", icon: "castle" },
          { slot: "bottomLeft", icon: "echo" },
        ],
        effects: [{ kind: "echo", text: "Draw a 1." }],
      },
      E002: {
        id: "E002",
        set: "echoes",
        name: "Candle",
        color: "red",
        value: 1,
        featured: "bulb",
        slots: [
          { slot: "topLeft", icon: "hex" },
          { slot: "bottomRight", icon: "echo" },
        ],
        effects: [{ kind: "echo", text: "Splay red left." }],
      },
      B001: {
        id: "B001",
        set: "base",
        name: "Archery",
        color: "red",
        value: 1,
        featured: "castle",
        slots: [{ slot: "topLeft", icon: "castle" }],
        effects: [{ kind: "demand", text: "I demand you draw a 1." }],
      },
      E003: {
        id: "E003",
        set: "echoes",
        name: "Telescope",
        color: "red",
        value: 4,
        featured: "bulb",
        slots: [{ slot: "bottomRight", icon: "echo" }],
        effects: [{ kind: "echo", text: "Draw and foreshadow a 5." }],
      },
    },
    visible: {
      none: [],
      right: ["topLeft", "bottomLeft"],
      left: ["topRight", "bottomRight"],
      up: ["bottomLeft", "bottomCenter", "bottomRight"],
    },
  } as unknown as Catalog;

  const stack = ["E001", "E002", "B001", "E003"];
  // Unsplayed: only top card (E003) echo is visible.
  expect(activeStackEchoes(catalog, stack, "none").map((e) => e.id)).toEqual(["E003"]);
  // Splayed right (exposes bottomLeft): E001 + top E003 (bottom-to-top); E002's bottomRight is covered.
  expect(activeStackEchoes(catalog, stack, "right").map((e) => e.id)).toEqual(["E001", "E003"]);
  // Splayed left (exposes bottomRight): E002 + top E003; E001's bottomLeft is covered.
  expect(activeStackEchoes(catalog, stack, "left").map((e) => e.id)).toEqual(["E002", "E003"]);
  // Splayed up (exposes all bottom slots): E001 -> E002 -> E003 in bottom-to-top order.
  expect(activeStackEchoes(catalog, stack, "up").map((e) => e.id)).toEqual(["E001", "E002", "E003"]);
});
