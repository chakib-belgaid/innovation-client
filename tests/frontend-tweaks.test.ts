import { expect, test } from "bun:test";
import { type Entry, filterEntries, peelCardSuffix } from "../src/log";
import {
  type Catalog,
  type Game,
  type View,
  activeStackEchoes,
  specialProgress,
  summarizeBoardDogma,
} from "../src/model";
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

test("peelCardSuffix binds possessives and closing punctuation without altering prose", () => {
  expect(peelCardSuffix("'s foreseen dogma.")).toEqual({ suffix: "'s", rest: " foreseen dogma." });
  expect(peelCardSuffix("’s dogma.")).toEqual({ suffix: "’s", rest: " dogma." });
  expect(peelCardSuffix(".")).toEqual({ suffix: ".", rest: "" });
  expect(peelCardSuffix(", then drew a 2.")).toEqual({ suffix: ",", rest: " then drew a 2." });
  expect(peelCardSuffix(" continued.")).toEqual({ suffix: "", rest: " continued." });
});

test("filterEntries filters by search query, seat, and event category", () => {
  const entries: Entry[] = [
    {
      id: 4,
      turn: 47,
      seat: "you",
      text: "You activated Hot Air Balloon's foreseen dogma.",
      details: ["You · +4 points"],
      card: "E050",
    },
    {
      id: 3,
      turn: 47,
      seat: "bot",
      text: "Martishka responded to Glassblowing.",
      details: ["Martishka · −1 in hand"],
      card: "E011",
    },
    {
      id: 2,
      turn: 46,
      seat: "you",
      text: "You claimed Age 3 achievement.",
      details: [],
    },
    {
      id: 1,
      turn: 45,
      seat: "bot",
      text: "Martishka melded Shrapnel.",
      details: [],
      card: "E040",
    },
  ];

  expect(filterEntries(entries, { seat: "bot" }).map((e) => e.id)).toEqual([3, 1]);
  expect(filterEntries(entries, { category: "dogma" }).map((e) => e.id)).toEqual([4, 3]);
  expect(filterEntries(entries, { category: "achievement" }).map((e) => e.id)).toEqual([2]);
  expect(filterEntries(entries, { query: "turn 47" }).map((e) => e.id)).toEqual([4, 3]);
  expect(filterEntries(entries, { query: "shrapnel", seat: "bot" }).map((e) => e.id)).toEqual([1]);
  expect(filterEntries(entries, { query: "missing" })).toEqual([]);
});

test("summarizeBoardDogma reports share/demand previews and visible Echo counts", () => {
  const catalog = {
    cards: {
      E002: {
        id: "E002",
        set: "echoes",
        name: "Magnifying Glass",
        color: "blue",
        value: 3,
        featured: "bulb",
        slots: [
          { slot: "topLeft", icon: "bulb" },
          { slot: "bottomRight", icon: "echo" },
        ],
        effects: [{ kind: "echo", text: "Draw a 3." }],
      },
      B012: {
        id: "B012",
        set: "base",
        name: "Writing",
        color: "blue",
        value: 1,
        featured: "bulb",
        slots: [
          { slot: "topLeft", icon: "bulb" },
          { slot: "bottomLeft", icon: "bulb" },
        ],
        effects: [{ kind: "non_demand", text: "Draw a 2." }],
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
    },
    visible: {
      none: [],
      left: ["topRight", "bottomRight"],
    },
  } as unknown as Catalog;

  const view: View = {
    matchId: "m1",
    viewer: "you",
    seats: ["you", "bot"],
    pending: null,
    status: { finished: false, winners: [], reason: null },
    piles: [
      {
        zone: "board",
        seat: "you",
        key: "blue",
        count: 2,
        cards: ["E002", "B012"],
        attrs: { splay: "left" },
      },
      {
        zone: "board",
        seat: "bot",
        key: "blue",
        count: 1,
        cards: ["B012"],
        attrs: { splay: "none" },
      },
    ],
    store: {
      turn: { phase: "playing", active: 0, actionsRemaining: 2, turnNumber: 4 },
      target: 6,
      specials: { you: [], bot: [] },
      specialPool: [],
      meldCommitted: { you: true, bot: true },
    },
  };

  const summary = summarizeBoardDogma(view, "you", "blue", catalog, (s) =>
    s === "you" ? "You" : "Martishka",
  );
  expect(summary).toEqual({
    cardId: "B012",
    cardName: "Writing",
    owner: "you",
    ownerName: "You",
    icon: "bulb",
    ownerCount: 2,
    echoCount: 1,
    lines: [{ seat: "bot", name: "Martishka", count: 2, summary: "Martishka shares" }],
  });
  expect(summarizeBoardDogma(view, "you", "red", catalog, (s) => s)).toBeNull();
});

test("specialProgress reports live progress for Base and state-based expansion specials", () => {
  const mkSlots = (icon: string, n: number) =>
    Array.from({ length: n }, (_, i) => ({
      slot: ["topLeft", "bottomLeft", "bottomCenter", "bottomRight"][i] ?? "bottomRight",
      icon,
    }));
  const catalog = {
    cards: {
      C1: {
        id: "C1",
        set: "base",
        name: "Clockwork",
        color: "blue",
        value: 9,
        slots: mkSlots("clock", 4),
        effects: [{ kind: "demand", text: "I demand you draw a 9." }],
      },
      C2: {
        id: "C2",
        set: "echoes",
        name: "Chronometer",
        color: "blue",
        value: 8,
        slots: [
          { slot: "topLeft", icon: "clock" },
          { slot: "bottomLeft", icon: "clock" },
          { slot: "bottomCenter", icon: "clock" },
          { slot: "bottomRight", icon: "clock" },
        ],
        effects: [],
      },
      C3: {
        id: "C3",
        set: "echoes",
        name: "Atomic",
        color: "red",
        value: 8,
        slots: [
          { slot: "topLeft", icon: "clock" },
          { slot: "bottomLeft", icon: "clock" },
          { slot: "bottomCenter", icon: "clock" },
          { slot: "bottomRight", icon: "echo" },
        ],
        effects: [
          { kind: "echo", text: "Draw an 8." },
          { kind: "demand", text: "I demand you return a card." },
        ],
      },
      C4: {
        id: "C4",
        set: "echoes",
        name: "EmpireCard",
        color: "green",
        value: 4,
        slots: [
          { slot: "topLeft", icon: "crown" },
          { slot: "bottomLeft", icon: "bonus", bonus_points: 5 },
          { slot: "bottomCenter", icon: "hex" },
          { slot: "bottomRight", icon: "clock" },
        ],
        effects: [],
      },
    },
    special: {
      world: { set: "base", name: "World", description: "Show twelve clocks." },
      "echoes-supremacy": {
        set: "echoes",
        name: "Supremacy",
        description: "Show at least three of the same icon in four colors.",
      },
      "echoes-destiny": {
        set: "echoes",
        name: "Destiny",
        description: "Have five cards in your Forecast.",
      },
      "echoes-wealth": {
        set: "echoes",
        name: "Wealth",
        description: "Have at least eight visible bonuses.",
      },
      "echoes-heritage": {
        set: "echoes",
        name: "Heritage",
        description: "Have at least eight visible hexes in one color.",
      },
      "echoes-history": {
        set: "echoes",
        name: "History",
        description: "Have at least four visible echo effects in one color.",
      },
      "unseen-confidence": {
        set: "unseen",
        name: "Confidence",
        description: "Age 5+ top card and 4+ secrets in Safe.",
      },
      "unseen-zen": {
        set: "unseen",
        name: "Zen",
        description: "Age 6+ top card and no odd top cards.",
      },
      "unseen-anonymity": {
        set: "unseen",
        name: "Anonymity",
        description: "Age 7+ top card and no standard achievements.",
      },
      "unseen-secrecy": {
        set: "unseen",
        name: "Secrecy",
        description: "Reach Age 8 with no cards in your hand.",
      },
      "unseen-mystery": {
        set: "unseen",
        name: "Mystery",
        description: "Age 9+ top card and fewer than five colors.",
      },
      "echoes-turn": {
        set: "echoes",
        name: "Blitz",
        description: "Tuck six cards in a single turn.",
      },
    },
    visible: {
      none: [],
      up: ["bottomLeft", "bottomCenter", "bottomRight"],
      right: ["topLeft", "bottomLeft"],
      left: ["topRight", "bottomRight"],
    },
  } as unknown as Catalog;

  const view: View = {
    matchId: "m1",
    viewer: "you",
    seats: ["you", "bot"],
    pending: null,
    status: { finished: false, winners: [], reason: null },
    piles: [
      {
        zone: "board",
        seat: "you",
        key: "blue",
        count: 2,
        cards: ["C2", "C1"],
        attrs: { splay: "up" },
      },
      {
        zone: "board",
        seat: "you",
        key: "red",
        count: 1,
        cards: ["C3"],
        attrs: { splay: "right" },
      },
      {
        zone: "board",
        seat: "you",
        key: "green",
        count: 1,
        cards: ["C4"],
        attrs: { splay: "left" },
      },
      {
        zone: "forecast",
        seat: "you",
        count: 3,
        cards: ["C1", "C2", "C3"],
        attrs: {},
      },
      {
        zone: "safe",
        seat: "you",
        count: 2,
        backs: [
          { age: 2, set: "unseen" },
          { age: 3, set: "base" },
        ],
        attrs: {},
      },
      {
        zone: "hand",
        seat: "you",
        count: 0,
        cards: [],
        attrs: {},
      },
    ],
    store: {
      turn: { phase: "playing", active: 0, actionsRemaining: 2, turnNumber: 12 },
      target: 6,
      specials: { you: [], bot: [] },
      specialPool: [
        "world",
        "empire",
        "wonder",
        "universe",
        "monument",
        "echoes-supremacy",
        "echoes-destiny",
        "echoes-wealth",
        "echoes-heritage",
        "echoes-history",
        "unseen-confidence",
        "unseen-zen",
        "unseen-anonymity",
        "unseen-secrecy",
        "unseen-mystery",
      ],
      meldCommitted: { you: true, bot: true },
    },
  };

  // Base specials
  expect(specialProgress(view, "you", "world", catalog)).toEqual({
    current: 11,
    target: 12,
    label: "11/12 clocks",
    met: false,
  });
  expect(specialProgress(view, "you", "empire", catalog)).toEqual({
    current: 1,
    target: 6,
    label: "1/6 icons ≥3",
    detail: "castle 0/3 · crown 1/3 · leaf 0/3 · bulb 0/3 · factory 0/3",
    met: false,
  });
  expect(specialProgress(view, "you", "wonder", catalog)).toEqual({
    current: 2,
    target: 5,
    label: "2/5 colors splayed",
    met: false,
  });
  expect(specialProgress(view, "you", "universe", catalog)).toEqual({
    current: 2,
    target: 5,
    label: "2/5 top cards ≥8",
    met: false,
  });
  expect(specialProgress(view, "you", "monument", catalog)).toEqual({
    current: 2,
    target: 4,
    label: "2/4 demand tops",
    met: false,
  });

  // Echoes specials (all 5)
  expect(specialProgress(view, "you", "echoes-supremacy", catalog)).toEqual({
    current: 2,
    target: 4,
    label: "2/4 colors ≥3",
    detail: "best: clock",
    met: false,
  });
  expect(specialProgress(view, "you", "echoes-destiny", catalog)).toEqual({
    current: 3,
    target: 5,
    label: "3/5 in Forecast",
    met: false,
  });
  expect(specialProgress(view, "you", "echoes-wealth", catalog)).toEqual({
    current: 1,
    target: 8,
    label: "1/8 bonuses",
    met: false,
  });
  expect(specialProgress(view, "you", "echoes-heritage", catalog)).toEqual({
    current: 1,
    target: 8,
    label: "1/8 hexes in 1 color",
    detail: "green 1/8",
    met: false,
  });
  expect(specialProgress(view, "you", "echoes-history", catalog)).toEqual({
    current: 1,
    target: 4,
    label: "1/4 echoes in 1 color",
    detail: "red 1/4",
    met: false,
  });

  // Unseen specials (all 5)
  expect(specialProgress(view, "you", "unseen-confidence", catalog)).toEqual({
    current: 2,
    target: 4,
    label: "2/4 secrets",
    detail: "Age 5+ top ✓",
    met: false,
  });
  expect(specialProgress(view, "you", "unseen-zen", catalog)).toEqual({
    current: 6,
    target: 6,
    label: "Age 9/6 top",
    detail: "1 odd top",
    met: false,
  });
  expect(specialProgress(view, "you", "unseen-anonymity", catalog)).toEqual({
    current: 7,
    target: 7,
    label: "Age 9/7 top",
    detail: "0 std. achievements ✓",
    met: true,
  });
  expect(specialProgress(view, "you", "unseen-secrecy", catalog)).toEqual({
    current: 8,
    target: 8,
    label: "Age 9/8 top",
    detail: "Empty hand ✓",
    met: true,
  });
  expect(specialProgress(view, "you", "unseen-mystery", catalog)).toEqual({
    current: 9,
    target: 9,
    label: "Age 9/9 top",
    detail: "3/4 colors ✓",
    met: true,
  });

  // Single-turn event special cannot be tracked from static state -> null
  expect(specialProgress(view, "you", "echoes-turn", catalog)).toBeNull();
});
