import { describe, expect, test } from "bun:test";
import {
  buildEndgameReport,
  classifyOutcome,
  formatDuration,
  formatVictoryReason,
  inferActionsFromHistory,
} from "../src/endgame-report";
import type { Card, Catalog, Game, Pile, Seat } from "../src/model";

function makeCard(
  id: string,
  name: string,
  value: number,
  color: Card["color"],
  icons: (string | null)[],
  set: Card["set"] = "base",
  extra: Partial<Card> = {},
): Card {
  const slotNames = ["topLeft", "bottomLeft", "bottomCenter", "bottomRight"];
  return {
    id,
    name,
    set,
    color,
    value,
    featured: icons.find((i) => i && i !== "hex") ?? null,
    slots: icons.map((icon, i) => ({ slot: slotNames[i] ?? `slot${i}`, icon })),
    effects: [],
    ...extra,
  };
}

const catalog: Catalog = {
  sets: {
    base: { available: 115, total: 115 },
    unseen: { available: 115, total: 115 },
    echoes: { available: 115, total: 115 },
    cities: { available: 115, total: 115 },
    artifacts: { available: 115, total: 115 },
    figures: { available: 115, total: 115 },
  },
  special: {
    wonder: { set: "base", name: "Wonder", description: "Splay all five colors." },
    empire: { set: "base", name: "Empire", description: "Three of each symbol." },
    world: { set: "base", name: "World", description: "Twelve clocks." },
  },
  cards: {
    B001: makeCard("B001", "Archery", 1, "red", ["castle", "castle", "hex", "castle"]),
    B012: makeCard("B012", "Writing", 1, "blue", ["hex", "bulb", "bulb", "crown"]),
    B027: makeCard("B027", "Engineering", 3, "red", ["castle", "hex", "castle", "castle"]),
    B065: makeCard("B065", "Electricity", 7, "green", ["factory", "factory", "hex", "factory"]),
    B099: makeCard("B099", "Software", 10, "blue", ["clock", "clock", "clock", "clock"]),
    C005: makeCard("C005", "Athens", 2, "blue", ["fountain", "flag", "bulb", "hex"], "cities"),
    F066: makeCard("F066", "Charles Darwin", 7, "green", ["leaf", "leaf", "leaf", "leaf"], "figures"),
    E010: {
      ...makeCard("E010", "Bangle", 1, "red", ["castle", "crown", "hex", "bonus"], "echoes"),
      slots: [
        { slot: "topLeft", icon: "castle" },
        { slot: "bottomLeft", icon: "crown" },
        { slot: "bottomCenter", icon: "bonus", bonus_points: 4 },
        { slot: "bottomRight", icon: "hex" },
      ],
    },
  },
  glyphs: {},
  motifs: {},
  visible: {
    none: [],
    left: ["bottomRight"],
    right: ["topLeft", "bottomLeft"],
    up: ["bottomLeft", "bottomCenter", "bottomRight"],
    aslant: ["topLeft", "bottomLeft", "bottomCenter", "bottomRight"],
  },
};

function makeGame(overrides: {
  viewer?: Seat;
  seats?: Seat[];
  winners?: Seat[];
  reason?: string | null;
  eliminated?: Seat[];
  piles?: Pile[];
  specials?: Partial<Record<Seat, string[]>>;
  claimedMuseums?: Partial<Record<Seat, string[]>>;
  decrees?: Game["view"]["store"]["decrees"];
  history?: string[];
  moves?: number;
  turnNumber?: number;
  target?: number;
  extensions?: Game["extensions"];
  players?: Game["players"];
  summary?: Game["summary"];
}): Game {
  const seats = overrides.seats ?? ["you", "bot"];
  return {
    version: 30,
    streamSeq: 40,
    resolution: null,
    legalActions: [],
    history: overrides.history ?? [],
    moves: overrides.moves,
    extensions: overrides.extensions,
    players: overrides.players,
    summary: overrides.summary,
    view: {
      matchId: "endgame-test",
      viewer: overrides.viewer ?? "you",
      seats,
      pending: null,
      status: {
        finished: true,
        winners: overrides.winners ?? ["you"],
        reason: overrides.reason === undefined ? "achievements" : overrides.reason,
      },
      piles: overrides.piles ?? [],
      store: {
        turn: {
          phase: "playing",
          active: 0,
          actionsRemaining: 0,
          turnNumber: overrides.turnNumber ?? 18,
        },
        target: overrides.target ?? 6,
        specials: { you: [], bot: [], ...overrides.specials },
        specialPool: [],
        meldCommitted: { you: true, bot: true },
        eliminated: overrides.eliminated,
        claimedMuseums: overrides.claimedMuseums,
        decrees: overrides.decrees,
      },
    },
  };
}

describe("classifyOutcome", () => {
  test("classifies solo win, shared win, loss, eliminated loss, and draw", () => {
    expect(classifyOutcome(makeGame({ winners: ["you"] }).view)).toEqual({
      kind: "win",
      sharedWin: false,
      eliminated: false,
    });
    expect(classifyOutcome(makeGame({ winners: ["you", "bot"] }).view)).toEqual({
      kind: "win",
      sharedWin: true,
      eliminated: false,
    });
    expect(classifyOutcome(makeGame({ winners: ["bot"] }).view)).toEqual({
      kind: "loss",
      sharedWin: false,
      eliminated: false,
    });
    expect(classifyOutcome(makeGame({ winners: ["bot"], eliminated: ["you"] }).view)).toEqual({
      kind: "loss",
      sharedWin: false,
      eliminated: true,
    });
    expect(classifyOutcome(makeGame({ winners: [] }).view)).toEqual({
      kind: "draw",
      sharedWin: false,
      eliminated: false,
    });
  });
});

describe("formatVictoryReason", () => {
  test("maps standard reasons, card IDs, and unknown fallback strings", () => {
    expect(formatVictoryReason("achievements", catalog).label).toBe("Achievement victory");
    expect(formatVictoryReason("score", catalog).label).toBe("Score victory");
    expect(formatVictoryReason("score", catalog, "draw").label).toBe("Tied score finish");
    expect(formatVictoryReason("dogma", catalog).label).toBe("Card effect victory");
    expect(formatVictoryReason("card_effect", catalog).label).toBe("Card effect victory");
    expect(formatVictoryReason("B099", catalog)).toEqual({
      label: "Software victory",
      detail: "Won via Software (Age 10).",
    });
    expect(formatVictoryReason("B099.win", catalog).label).toBe("Software victory");
    expect(formatVictoryReason("custom_end_state", catalog).label).toBe("Custom end state");
    expect(formatVictoryReason(null, catalog).label).toBe("Match complete");
  });
});

describe("formatDuration", () => {
  test("formats seconds, minutes, hours, and returns null when invalid or missing", () => {
    expect(formatDuration(0, 10000)).toBeNull();
    expect(formatDuration(undefined, 10000)).toBeNull();
    expect(formatDuration(20000, 10000)).toBeNull();
    expect(formatDuration(1000, 43000)).toBe("42s");
    expect(formatDuration(1000, 1000 + 258000)).toBe("4m 18s");
    expect(formatDuration(1000, 1000 + 3900000)).toBe("1h 05m");
  });
});

describe("inferActionsFromHistory", () => {
  test("parses all action types and matches longest player name first", () => {
    const game = makeGame({
      seats: ["you", "bot", "bot2"],
      players: {
        you: { name: "You", kind: "human" },
        bot: { name: "Mia", kind: "human" },
        bot2: { name: "Mia Rose", kind: "human" },
      },
      history: [
        "Mia Rose activated Writing.",
        "Mia Rose melded Archery.",
        "Mia drew a card.",
        "You claimed Age 3.",
        "You showcased Bangle and activated its dogma.",
        "You issued War Decree.",
        "Mia returned Trade Decree.",
        "You chose an opening card.",
      ],
    });
    expect(inferActionsFromHistory(game)).toEqual({
      you: { draws: 0, melds: 0, dogmas: 0, achieves: 1, showcases: 1, decrees: 1 },
      bot: { draws: 1, melds: 0, dogmas: 0, achieves: 0, showcases: 0, decrees: 1 },
      bot2: { draws: 0, melds: 1, dogmas: 1, achieves: 0, showcases: 0, decrees: 0 },
    });
  });
});

describe("buildEndgameReport", () => {
  test("uses exact server summary, ranks 4 players with ties, and computes expansion achievements and highlights", () => {
    const game = makeGame({
      seats: ["you", "bot", "bot2", "bot3"],
      winners: ["bot"],
      reason: "achievements",
      eliminated: ["bot3"],
      extensions: ["cities", "artifacts", "figures", "echoes"],
      target: 8,
      turnNumber: 24,
      moves: 57,
      specials: { bot: ["wonder"], you: ["empire"], bot2: [], bot3: [] },
      claimedMuseums: { bot: ["M1", "M2"], you: ["M3"] },
      decrees: { "figures-war": "bot", "figures-trade": "you" },
      piles: [
        // bot (winner): 2 std + 1 special + 2 museum + 1 decree + 2 city (fountain+flag) = 8 achievements
        { zone: "achievements", seat: "bot", key: "1", count: 1, attrs: {} },
        { zone: "achievements", seat: "bot", key: "4", count: 1, attrs: {} },
        { zone: "board", seat: "bot", key: "blue", count: 1, cards: ["C005"], attrs: {} },
        {
          zone: "board",
          seat: "bot",
          key: "red",
          count: 2,
          cards: ["B001", "B027"],
          attrs: { splay: "right" },
        },
        { zone: "score", seat: "bot", count: 5, attrs: {} },
        // you: 2 std + 1 special + 1 museum + 1 decree = 5 achievements
        { zone: "achievements", seat: "you", key: "2", count: 1, attrs: {} },
        { zone: "achievements", seat: "you", key: "5", count: 1, attrs: {} },
        {
          zone: "board",
          seat: "you",
          key: "green",
          count: 2,
          cards: ["B065", "B099"],
          attrs: { splay: "up" },
        },
        { zone: "board", seat: "you", key: "red", count: 1, cards: ["E010"], attrs: {} },
        { zone: "score", seat: "you", count: 4, cards: ["B065", "B099", "B027", "B001"], attrs: {} },
        // bot2: 5 achievements, fewer points than you -> rank 3
        { zone: "achievements", seat: "bot2", key: "3", count: 5, attrs: {} },
        { zone: "board", seat: "bot2", key: "blue", count: 1, cards: ["B012"], attrs: {} },
        { zone: "score", seat: "bot2", count: 2, attrs: {} },
        // bot3: eliminated, 0 achievements -> rank 4
        { zone: "score", seat: "bot3", count: 0, attrs: {} },
      ],
      summary: {
        startedAt: 1000,
        finishedAt: 1000 + 312_000, // 5m 12s
        seats: {
          you: {
            points: 25,
            scoreCards: 4,
            bonusPoints: 4,
            actions: { draws: 6, melds: 4, dogmas: 9, achieves: 2, showcases: 1, decrees: 1 },
          },
          bot: {
            points: 34,
            scoreCards: 5,
            bonusPoints: 0,
            actions: { draws: 8, melds: 5, dogmas: 6, achieves: 2, showcases: 0, decrees: 1 },
          },
          bot2: {
            points: 11,
            scoreCards: 2,
            bonusPoints: 0,
            actions: { draws: 7, melds: 3, dogmas: 4, achieves: 5, showcases: 0, decrees: 0 },
          },
          bot3: {
            points: 0,
            scoreCards: 0,
            bonusPoints: 0,
            actions: { draws: 2, melds: 1, dogmas: 0, achieves: 0, showcases: 0, decrees: 0 },
          },
        },
      },
    });

    const report = buildEndgameReport(game, catalog);
    expect(report.outcome).toEqual({ kind: "loss", sharedWin: false, eliminated: false });
    expect(report.winners).toEqual([{ seat: "bot", name: "Atlas" }]);
    expect(report.overview).toEqual({
      turns: 24,
      moves: 57,
      highestAge: 10,
      duration: "5m 12s",
      target: 8,
      extensions: ["cities", "artifacts", "figures", "echoes"],
      playerCount: 4,
    });
    expect(report.standings.map((s) => ({ seat: s.seat, rank: s.rank, points: s.points }))).toEqual([
      { seat: "bot", rank: 1, points: 34 },
      { seat: "you", rank: 2, points: 25 },
      { seat: "bot2", rank: 3, points: 11 },
      { seat: "bot3", rank: 4, points: 0 },
    ]);
    // Verify expansion achievement breakdown on bot
    expect(report.standings[0].achievements).toEqual({
      total: 8,
      standardAges: [1, 4],
      specialIds: ["wonder"],
      specialNames: ["Wonder"],
      cityCount: 2,
      museumCount: 2,
      decreeCount: 1,
      figureCount: 0,
    });
    // Bonus icon should be excluded from topSymbols/dominantSymbol
    expect(report.standings[1].topSymbols.some((sym) => sym.icon === "bonus")).toBe(false);
    // Highlights should be deterministic and accurate
    expect(report.highlights.find((h) => h.id === "top-scorer")).toMatchObject({
      seat: "bot",
      value: "34 pts",
    });
    expect(report.highlights.find((h) => h.id === "most-dogmas")).toMatchObject({
      seat: "you",
      value: "9 dogmas",
    });
    expect(report.highlights.find((h) => h.id === "largest-board")).toMatchObject({
      seat: "bot",
      value: "3 cards",
    });
  });

  test("falls back gracefully without game.summary and handles tied ranks and omitted zero highlights", () => {
    const game = makeGame({
      seats: ["you", "bot"],
      winners: [],
      reason: "tie",
      history: ["You drew a card.", "Atlas drew a card.", "You melded Archery."],
      piles: [
        { zone: "score", seat: "you", count: 2, cards: ["B001", "B027"], attrs: {} },
        { zone: "score", seat: "bot", count: 2, attrs: {} },
      ],
    });
    const report = buildEndgameReport(game, catalog);
    expect(report.outcome.kind).toBe("draw");
    expect(report.overview.duration).toBeNull();
    expect(report.overview.moves).toBe(3);
    // Both tied on winners (false), achievements (0), scoreCards (2), highestAge (0), boardCards (0) -> both rank 1
    expect(report.standings.map((s) => s.rank)).toEqual([1, 1]);
    // Viewer still gets exact points computed from view, opponent falls back to null
    expect(report.standings[0].points).toBe(4);
    expect(report.standings[1].points).toBeNull();
    // Actions inferred from history
    expect(report.standings[0].actions).toEqual({
      draws: 1,
      melds: 1,
      dogmas: 0,
      achieves: 0,
      showcases: 0,
      decrees: 0,
    });
    // Zero-value highlights (dogmas=0, boardCards=0, symbols=0) omitted; top-scorer uses scored fallback
    expect(report.highlights).toEqual([
      {
        id: "top-scorer",
        label: "Top Scorer",
        seat: "you",
        playerName: "You",
        value: "2 scored",
      },
    ]);
  });
});
