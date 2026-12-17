import { afterAll, beforeEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanName, matches } from "../server/matches";
import type { Catalog, Game, Seat } from "../src/model";
import { fakeEngine } from "./fakeEngine";

const engine = fakeEngine();
const catalog = { cards: {}, visible: {} } as unknown as Catalog;
let api: ReturnType<typeof matches>;
beforeEach(() => {
  api = matches(engine.url, ":memory:", catalog);
});
afterAll(() => engine.stop());

const token = (game: Game, seat: "bot" | "bot2" | "bot3" = "bot") =>
  game.invites?.[seat]?.split("#join=")[1] ?? "";
const play = (game: Game, index = 0) => ({ matchId: game.view.matchId, seq: game.streamSeq, index });

test("a host invites a friend, who joins under a name and sees only their own seat", async () => {
  const host = await api.start("host", [], 3, 1, "Chakib");
  expect(host.players).toEqual({
    you: { name: "You", kind: "human" },
    bot: { name: "Friend 1", kind: "open" },
    bot2: { name: "Sage", kind: "bot" },
  });
  expect(Object.keys(host.invites ?? {})).toEqual(["bot"]);
  expect(host.invites?.bot).toMatch(/^\/#join=[a-f0-9]{64}$/);

  const guest = await api.join("guest", token(host), "  Mia  ");
  expect(guest.view.viewer).toBe("bot");
  expect(guest.players).toEqual({
    you: { name: "Chakib", kind: "human" },
    bot: { name: "You", kind: "human" },
    bot2: { name: "Sage", kind: "bot" },
  });
  expect(guest.invites).toBeUndefined();
  const updated = (await api.state("host")) as Game;
  expect(updated.players?.bot).toEqual({ name: "Mia", kind: "human" });
  expect(updated.invites).toBeUndefined();

  // The same browser can open its link again; nobody else can reuse it.
  expect((await api.join("guest", token(host), "Mia")).view.viewer).toBe("bot");
  await expect(api.join("stranger", token(host), "Sam")).rejects.toThrow("already taken");
  await expect(api.join("host", token(host), "Chakib")).rejects.toThrow("already have a seat");
});

test("each person moves only on their own turn, and any browser may advance a bot", async () => {
  let host = await api.start("host", [], 3, 1, "Chakib");
  let guest = await api.join("guest", token(host), "Mia");
  host = await api.move("host", play(host));
  expect(host.history).toEqual(["You drew a card."]);
  expect(host.view.piles.find((p) => p.seat === "you")?.cards).toEqual(["B001"]);

  guest = (await api.state("guest")) as Game;
  expect(guest.history).toEqual(["Chakib drew a card."]);
  expect(guest.view.piles.find((p) => p.seat === "you")?.cards).toBeUndefined();
  await expect(api.move("host", play(host, -1))).rejects.toThrow("Waiting for Mia");

  guest = await api.move("guest", play(guest));
  host = (await api.state("host")) as Game;
  // Both browsers ask for Sage's move at once. The second sees a changed table instead of a second move.
  const both = await Promise.allSettled([
    api.move("host", play(host, -1)),
    api.move("guest", play(guest, -1)),
  ]);
  expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  host = (await api.state("host")) as Game;
  expect(host.history).toEqual(["Sage drew a card.", "Mia drew a card.", "You drew a card."]);
  expect(host.view.store.turn.active).toBe(0);
});

test("browsers at the table hear about joins and moves", async () => {
  const host = await api.start("host", [], 2, 1, "Chakib");
  let heard = 0;
  const stop = api.watch("host", () => heard++);
  await api.join("guest", token(host), "Mia");
  await api.move("host", play((await api.state("host")) as Game));
  stop();
  await api.move("guest", play((await api.state("guest")) as Game));
  expect(heard).toBe(2);
});

test("the host can give an unclaimed seat to a bot", async () => {
  const host = await api.start("host", [], 2, 1, "Chakib");
  await api.join("guest", token(await api.start("other", [], 2, 1, "Ana")), "Mia");
  await expect(api.fill("guest", "bot")).rejects.toThrow("Only the host");
  const filled = await api.fill("host", "bot");
  expect(filled.players?.bot).toEqual({ name: "Atlas", kind: "bot" });
  expect(filled.invites).toBeUndefined();
  await expect(api.join("late", token(host), "Sam")).rejects.toThrow();
  await expect(api.fill("host", "bot")).rejects.toThrow("no longer open");
});

test("a host who starts over closes the shared table; a friend who leaves hands the seat to a bot", async () => {
  const first = await api.start("host", [], 3, 2, "Chakib");
  await api.join("guest", token(first), "Mia");
  await api.start("guest", [], 2);
  expect(((await api.state("host")) as Game).players?.bot).toEqual({ name: "Atlas", kind: "bot" });

  await api.start("host", [], 2);
  await expect(api.join("late", token(first, "bot2"), "Sam")).rejects.toThrow("closed");
});

test("hosting with friends needs a valid name and a free seat for each friend", async () => {
  await expect(api.start("host", [], 2, 1)).rejects.toThrow("name");
  await expect(api.start("host", [], 2, 2, "Chakib")).rejects.toThrow("each seat");
  await expect(api.start("host", [], 2, -1, "Chakib")).rejects.toThrow("each seat");
  await expect(api.join("guest", "not-a-token", "Mia")).rejects.toThrow("not valid");
  await expect(api.join("guest", "a".repeat(64), "Mia")).rejects.toThrow("not valid");
  expect(cleanName(" Léa   Martin ")).toBe("Léa Martin");
  for (const bad of ["", " ", "x".repeat(21), "You", "atlas", "Friend 2", "a‮b", "@bot", 7, null])
    expect(() => cleanName(bad)).toThrow();
});

test("invite links use the published address when one is set", async () => {
  const shared = matches(engine.url, ":memory:", catalog, { publicUrl: "https://table.example" });
  const host = await shared.start("host", [], 2, 1, "Chakib");
  expect(host.invites?.bot).toMatch(/^https:\/\/table\.example\/#join=[a-f0-9]{64}$/);
  shared.close();
});

test("single-player saves from the previous version still resume", async () => {
  const dir = mkdtempSync(join(tmpdir(), "innovation-"));
  try {
    const saved = await engineMatch();
    const file = join(dir, "sessions.sqlite");
    const old = new Database(file);
    old.run("CREATE TABLE games (key TEXT PRIMARY KEY, matchId TEXT, you TEXT, bot TEXT, history TEXT)");
    old.run("INSERT INTO games VALUES (?,?,?,?,?)", [
      "saved",
      saved.matchId,
      saved.you,
      saved.bot,
      JSON.stringify(["Atlas drew a card."]),
    ]);
    old.close();
    const upgraded = matches(engine.url, file, catalog);
    const game = (await upgraded.state("saved")) as Game;
    expect(game.view.viewer).toBe("you");
    expect(game.history).toEqual(["Atlas drew a card."]);
    expect(game.extensions).toEqual([]);
    expect(game.players).toEqual({
      you: { name: "You", kind: "human" },
      bot: { name: "Atlas", kind: "bot" },
    });
    expect((await upgraded.move("saved", play(game))).history[0]).toBe("You drew a card.");
    upgraded.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function engineMatch() {
  const post = (path: string, body: unknown) =>
    fetch(`${engine.url}/matches${path}`, { method: "POST", body: JSON.stringify(body) }).then((r) =>
      r.json(),
    );
  const { matchId, joinCodes } = await post("", { seats: ["you", "bot"] });
  const you = (await post(`/${matchId}/join`, { joinCode: joinCodes.you })).token;
  const bot = (await post(`/${matchId}/join`, { joinCode: joinCodes.bot })).token;
  return { matchId, you, bot };
}

test("each view counts the moves made at the table, so a browser can tell it missed some", async () => {
  let host = await api.start("host", [], 3, 2, "Chakib");
  await api.join("mia", token(host, "bot"), "Mia");
  await api.join("sam", token(host, "bot2"), "Sam");
  expect(host.moves).toBe(0);
  host = await api.move("host", play(host));
  await api.move("mia", play((await api.state("mia")) as Game));
  const sam = await api.move("sam", play((await api.state("sam")) as Game));
  expect(host.moves).toBe(1);
  expect(sam.moves).toBe(3);
  expect(((await api.state("host")) as Game).moves).toBe(3);
});

test("stale matches with RULESET_MISMATCH, MATCH_NOT_FOUND or UNAUTHORIZED retire cleanly instead of blocking the menu", async () => {
  const host = await api.start("stale-host", [], 2, 1, "Chakib");
  const invite = token(host, "bot");
  let notices = 0;
  const unwatch = api.watch("stale-host", () => notices++);

  // Unrelated 500 error still surfaces through both state() and join(), and does not retire the match.
  engine.setFailure(host.view.matchId, { status: 500, code: "INTERNAL_ERROR" });
  await expect(api.state("stale-host")).rejects.toThrow("INTERNAL_ERROR");
  await expect(api.join("late-friend", invite, "Mia")).rejects.toThrow("INTERNAL_ERROR");
  engine.setFailure(host.view.matchId, null);
  expect((await api.state("stale-host"))?.view.matchId).toBe(host.view.matchId);
  expect(notices).toBe(0);

  // RULESET_MISMATCH retires the table, notifies watchers, returns null on state(), and 410 on stale invites.
  engine.setFailure(host.view.matchId, { status: 500, code: "RULESET_MISMATCH" });
  expect(await api.state("stale-host")).toBeNull();
  expect(notices).toBe(1);
  unwatch();
  engine.setFailure(host.view.matchId, null);
  expect(await api.state("stale-host")).toBeNull();
  await expect(api.join("late-friend", invite, "Mia")).rejects.toMatchObject({ status: 410 });

  // MATCH_NOT_FOUND on an incoming invite retires the table with HTTP 410.
  const host2 = await api.start("stale-host-2", [], 2, 1, "Chakib");
  const invite2 = token(host2, "bot");
  engine.setFailure(host2.view.matchId, { status: 404, code: "MATCH_NOT_FOUND" });
  await expect(api.join("late-friend-2", invite2, "Mia")).rejects.toMatchObject({ status: 410 });
  engine.setFailure(host2.view.matchId, null);
  expect(await api.state("stale-host-2")).toBeNull();

  // UNAUTHORIZED (wiped engine DB) retires cleanly in both state() and fill().
  const host3 = await api.start("stale-host-3", [], 2, 1, "Chakib");
  engine.setFailure(host3.view.matchId, { status: 401, code: "UNAUTHORIZED" });
  await expect(api.fill("stale-host-3", "bot")).rejects.toMatchObject({ status: 410 });
  engine.setFailure(host3.view.matchId, null);
  expect(await api.state("stale-host-3")).toBeNull();
});

test("post-game summary stays absent while live, reveals cached exact scores on finish, and retries partial failures", async () => {
  const scoredCatalog = {
    cards: {
      B001: {
        id: "B001",
        name: "Archery",
        set: "base",
        color: "red",
        value: 1,
        featured: null,
        slots: [],
        effects: [],
      },
      B025: {
        id: "B025",
        name: "Machinery",
        set: "base",
        color: "yellow",
        value: 3,
        featured: null,
        slots: [],
        effects: [],
      },
      B050: {
        id: "B050",
        name: "Printing Press",
        set: "base",
        color: "blue",
        value: 4,
        featured: null,
        slots: [],
        effects: [],
      },
      B090: {
        id: "B090",
        name: "Satellites",
        set: "base",
        color: "green",
        value: 9,
        featured: null,
        slots: [],
        effects: [],
      },
    },
    sets: { base: { available: 115, total: 115 } },
    special: {},
    glyphs: {},
    motifs: {},
    visible: {},
  } as unknown as Catalog;
  const scoredApi = matches(engine.url, ":memory:", scoredCatalog);
  try {
    let game = await scoredApi.start("hero", [], 2);
    const matchId = game.view.matchId;
    engine.setScores(matchId, {
      you: ["B001", "B025", "B090"], // 1 + 3 + 9 = 13 points
      bot: ["B025", "B050"], // 3 + 4 = 7 points
    });
    expect(game.summary).toBeUndefined();

    // Play 9 draws (still unfinished) — summary must remain undefined and opponent score pile stays hidden.
    for (let i = 0; i < 9; i++) {
      game = await scoredApi.move("hero", play(game, game.legalActions.length ? 0 : -1));
      expect(game.view.status.finished).toBe(false);
      expect(game.summary).toBeUndefined();
      expect(game.view.piles.find((p) => p.zone === "score" && p.seat === "bot")?.cards).toBeUndefined();
    }

    // Draw #10 finishes the match; server populates exact post-game scores without mutating game.view.
    const finished = await scoredApi.move("hero", play(game, -1));
    expect(finished.view.status.finished).toBe(true);
    // game.view must remain unmutated (opponent score cards stay hidden in view).
    expect(
      finished.view.piles.find((p) => p.zone === "score" && p.seat === "bot")?.cards,
    ).toBeUndefined();
    expect(finished.summary).toBeDefined();
    expect(finished.summary?.startedAt).toBeGreaterThan(0);
    expect(finished.summary?.finishedAt).toBeGreaterThanOrEqual(finished.summary?.startedAt ?? 0);
    expect(finished.summary?.seats.you).toEqual({
      points: 13,
      scoreCards: 3,
      bonusPoints: 0,
      actions: { draws: 5, melds: 0, dogmas: 0, achieves: 0, showcases: 0, decrees: 0 },
    });
    expect(finished.summary?.seats.bot).toEqual({
      points: 7,
      scoreCards: 2,
      bonusPoints: 0,
      actions: { draws: 5, melds: 0, dogmas: 0, achieves: 0, showcases: 0, decrees: 0 },
    });

    // Repeated state() calls read cached summary from SQLite (only 1 engine read for the viewer, no opponent fetch).
    const readsBefore = engine.getReads(matchId);
    const reloaded = (await scoredApi.state("hero")) as Game;
    const readsAfter = engine.getReads(matchId);
    expect(readsAfter - readsBefore).toBe(1);
    expect(reloaded.summary).toEqual(finished.summary);

    // Partial failure retry: start a 2-player friend game so human makes draw #10, while bot seat transiently fails.
    const retryGame = await scoredApi.start("retry-host", [], 2, 1, "Chakib");
    const retryMatchId = retryGame.view.matchId;
    await scoredApi.join("retry-guest", token(retryGame, "bot"), "Mia");
    engine.setScores(retryMatchId, {
      you: ["B090"], // 9
      bot: ["B050", "B025"], // 7
    });
    // 9 moves: host(1), guest(2), ..., host(9)
    for (let i = 0; i < 9; i++) {
      const actor = i % 2 === 0 ? "retry-host" : "retry-guest";
      const current = (await scoredApi.state(actor)) as Game;
      await scoredApi.move(actor, play(current, 0));
    }
    // Fail "you" seat transiently when "retry-guest" submits draw #10.
    engine.setSeatFailure(retryMatchId, "you", { status: 500, code: "TEMP_ERROR" });
    const guestBefore = (await scoredApi.state("retry-guest")) as Game;
    const partial = await scoredApi.move("retry-guest", play(guestBefore, 0));
    expect(partial.view.status.finished).toBe(true);
    expect(partial.summary?.seats.bot?.points).toBe(7);
    expect(partial.summary?.seats.you?.points).toBeUndefined();
    expect(partial.summary?.seats.you?.actions.draws).toBe(5);

    // Clear the transient failure; next state() retries and caches full scores.
    engine.setSeatFailure(retryMatchId, "you", null);
    const recovered = (await scoredApi.state("retry-guest")) as Game;
    expect(recovered.summary?.seats.you?.points).toBe(9);
    expect(recovered.summary?.seats.bot?.points).toBe(7);

    // After full recovery, summary is cached (only 1 read per state()).
    const readsBeforeRetry = engine.getReads(retryMatchId);
    await scoredApi.state("retry-guest");
    expect(engine.getReads(retryMatchId) - readsBeforeRetry).toBe(1);
  } finally {
    scoredApi.close();
  }
});

test("legacy matches tables without startedAt, finishedAt or stats columns migrate cleanly", async () => {
  const dir = mkdtempSync(join(tmpdir(), "innovation-legacy-"));
  try {
    const saved = await engineMatch();
    const file = join(dir, "sessions.sqlite");
    const old = new Database(file);
    old.run(
      "CREATE TABLE matches (matchId TEXT PRIMARY KEY, tokens TEXT NOT NULL, history TEXT NOT NULL DEFAULT '[]', extensions TEXT NOT NULL DEFAULT '[]', closed INTEGER NOT NULL DEFAULT 0, moves INTEGER NOT NULL DEFAULT 0)",
    );
    old.run(
      "CREATE TABLE seats (matchId TEXT NOT NULL, seat TEXT NOT NULL, kind TEXT NOT NULL, owner TEXT, invite TEXT UNIQUE, name TEXT, PRIMARY KEY (matchId, seat))",
    );
    old.run("CREATE TABLE players (key TEXT PRIMARY KEY, matchId TEXT NOT NULL, seat TEXT NOT NULL)");
    old.run("INSERT INTO matches (matchId, tokens) VALUES (?, ?)", [
      saved.matchId,
      JSON.stringify({ you: saved.you, bot: saved.bot }),
    ]);
    old.run("INSERT INTO seats VALUES (?,?,?,?,?,?)", [
      saved.matchId,
      "you",
      "human",
      "legacy",
      null,
      null,
    ]);
    old.run("INSERT INTO seats VALUES (?,?,?,?,?,?)", [saved.matchId, "bot", "bot", null, null, null]);
    old.run("INSERT INTO players VALUES (?,?,?)", ["legacy", saved.matchId, "you"]);
    old.close();

    const upgraded = matches(engine.url, file, catalog);
    let game = (await upgraded.state("legacy")) as Game;
    expect(game.summary).toBeUndefined();
    expect(game.rules).toBeUndefined();
    for (let i = 0; i < 10; i++) {
      game = await upgraded.move("legacy", play(game, game.legalActions.length ? 0 : -1));
    }
    expect(game.view.status.finished).toBe(true);
    expect(game.summary?.startedAt).toBe(0);
    expect(game.summary?.finishedAt).toBeGreaterThan(0);
    expect(game.summary?.seats.you?.actions.draws).toBe(5);
    expect(game.summary?.seats.bot?.actions.draws).toBe(5);
    upgraded.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("concurrent state() racing with the finishing move preserves the final action count in summary and SQLite", async () => {
  const scoredCatalog = {
    cards: {
      B025: {
        id: "B025",
        name: "Machinery",
        set: "base",
        color: "yellow",
        value: 3,
        featured: null,
        slots: [],
        effects: [],
      },
    },
    sets: { base: { available: 115, total: 115 } },
    special: {},
    glyphs: {},
    motifs: {},
    visible: {},
  } as unknown as Catalog;
  const raceApi = matches(engine.url, ":memory:", scoredCatalog);
  try {
    const start = await raceApi.start("race-host", [], 2, 1, "Chakib");
    const matchId = start.view.matchId;
    await raceApi.join("race-guest", token(start, "bot"), "Mia");
    engine.setScores(matchId, { you: ["B025"], bot: ["B025", "B025"] });

    // Play 9 draws (you: 5, bot: 4). Next move by guest (bot) finishes the match (bot: 5).
    for (let i = 0; i < 9; i++) {
      const actor = i % 2 === 0 ? "race-host" : "race-guest";
      const current = (await raceApi.state(actor)) as Game;
      await raceApi.move(actor, play(current, 0));
    }

    const guestBefore = (await raceApi.state("race-guest")) as Game;
    let releaseBotRead: (() => void) | undefined;
    let botReadStarted: (() => void) | undefined;
    const botReadEntered = new Promise<void>((resolve) => {
      botReadStarted = resolve;
    });
    const botReadGate = new Promise<void>((resolve) => {
      releaseBotRead = resolve;
    });

    let concurrentStatePromise: Promise<Game | null> | undefined;
    engine.setBeforeResponse(async ({ matchId: id, seat, kind }) => {
      if (id !== matchId) return;
      if (kind === "command" && seat === "bot") {
        // Engine just finished the match; before move() receives the response and updates SQLite,
        // a concurrent state("race-host") enters finalizeSummary() with pre-move stats and pauses on bot read.
        concurrentStatePromise = raceApi.state("race-host");
        await botReadEntered;
        // Let move() resume and write bot.draws = 5, then release finalizeSummary()'s bot read.
        setTimeout(() => releaseBotRead?.(), 15);
      } else if (kind === "read" && seat === "bot" && concurrentStatePromise) {
        botReadStarted?.();
        await botReadGate;
      }
    });

    const moveResult = await raceApi.move("race-guest", play(guestBefore, 0));
    const stateResult = (await concurrentStatePromise) as Game;
    const afterReload = (await raceApi.state("race-host")) as Game;

    expect(moveResult.summary?.seats.you?.actions.draws).toBe(5);
    expect(moveResult.summary?.seats.bot?.actions.draws).toBe(5);
    expect(moveResult.summary?.seats.you?.points).toBe(3);
    expect(moveResult.summary?.seats.bot?.points).toBe(6);
    expect(stateResult.summary?.seats.bot?.actions.draws).toBe(5);
    expect(afterReload.summary?.seats.bot?.actions.draws).toBe(5);
  } finally {
    engine.setBeforeResponse(null);
    raceApi.close();
  }
});

test("migrated matches backfill action counts from persisted history for completed, resumed, and legacy saves", async () => {
  const dir = mkdtempSync(join(tmpdir(), "innovation-migrate-"));
  const dbPath = join(dir, "sessions.sqlite");
  const legacyDbPath = join(dir, "legacy.sqlite");
  try {
    const createEngineMatch = async (finishMoves: number) => {
      const created = await fetch(`${engine.url}/matches`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seats: ["you", "bot"], plugins: ["base"] }),
      }).then((r) => r.json() as Promise<{ matchId: string; joinCodes: Record<Seat, string> }>);
      const tokens: Record<string, string> = {};
      for (const s of ["you", "bot"] as Seat[]) {
        const joined = await fetch(`${engine.url}/matches/${created.matchId}/join`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ joinCode: created.joinCodes[s] }),
        }).then((r) => r.json() as Promise<{ token: string }>);
        tokens[s] = joined.token;
      }
      for (let i = 0; i < finishMoves; i++) {
        const s = i % 2 === 0 ? "you" : "bot";
        const snap = await fetch(`${engine.url}/matches/${created.matchId}`, {
          headers: { Authorization: `Bearer ${tokens[s]}` },
        }).then((r) => r.json() as Promise<Game>);
        await fetch(`${engine.url}/matches/${created.matchId}/commands`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens[s]}` },
          body: JSON.stringify({
            expectedVersion: snap.version,
            action: snap.legalActions[0],
            commandId: crypto.randomUUID(),
          }),
        });
      }
      return { matchId: created.matchId, tokens };
    };

    const mCompleted = await createEngineMatch(10);
    const mResumed = await createEngineMatch(8);
    const mLegacy = await createEngineMatch(10);

    // Pre-v0.10 schema SQLite file (no stats/startedAt/finishedAt columns).
    const preDb = new Database(dbPath, { create: true });
    preDb.run(
      "CREATE TABLE matches (matchId TEXT PRIMARY KEY, tokens TEXT NOT NULL, history TEXT NOT NULL DEFAULT '[]', extensions TEXT NOT NULL DEFAULT '[]', closed INTEGER NOT NULL DEFAULT 0, moves INTEGER NOT NULL DEFAULT 0)",
    );
    preDb.run(
      "CREATE TABLE seats (matchId TEXT NOT NULL, seat TEXT NOT NULL, kind TEXT NOT NULL, owner TEXT, invite TEXT UNIQUE, name TEXT, PRIMARY KEY (matchId, seat))",
    );
    preDb.run("CREATE TABLE players (key TEXT PRIMARY KEY, matchId TEXT NOT NULL, seat TEXT NOT NULL)");

    const completedHistory = [
      "@bot claimed Age 1.",
      "@you activated Writing.",
      "@bot melded Archery.",
      "@you drew a card.",
      "@bot drew a card.",
      "@you chose an opening card.",
    ];
    const resumedHistory = [
      "@bot activated Writing.",
      "@you melded Archery.",
      "@bot drew a card.",
      "@you drew a card.",
    ];

    for (const [m, key, hist, mv] of [
      [mCompleted, "mig-done", completedHistory, 6],
      [mResumed, "mig-resume", resumedHistory, 4],
    ] as const) {
      preDb.run(
        "INSERT INTO matches (matchId, tokens, history, extensions, closed, moves) VALUES (?,?,?,?,0,?)",
        [m.matchId, JSON.stringify(m.tokens), JSON.stringify(hist), "[]", mv],
      );
      preDb.run("INSERT INTO seats (matchId, seat, kind, owner) VALUES (?,?,?,?)", [
        m.matchId,
        "you",
        "human",
        key,
      ]);
      preDb.run("INSERT INTO seats (matchId, seat, kind, owner) VALUES (?,?,?,?)", [
        m.matchId,
        "bot",
        "bot",
        null,
      ]);
      preDb.run("INSERT INTO players (key, matchId, seat) VALUES (?,?,?)", [key, m.matchId, "you"]);
    }
    preDb.close();

    // Opening matches() migrates schema and backfills stats.actions from persisted history.
    const migratedApi = matches(engine.url, dbPath, catalog);
    try {
      // A. Already-completed pre-upgrade match reports backfilled action counts (not all zeros).
      const completedState = (await migratedApi.state("mig-done")) as Game;
      expect(completedState.view.status.finished).toBe(true);
      expect(completedState.summary?.seats.you?.actions).toEqual({
        draws: 1,
        melds: 0,
        dogmas: 1,
        achieves: 0,
        showcases: 0,
        decrees: 0,
      });
      expect(completedState.summary?.seats.bot?.actions).toEqual({
        draws: 1,
        melds: 1,
        dogmas: 0,
        achieves: 1,
        showcases: 0,
        decrees: 0,
      });

      // B. Resumed pre-upgrade match adds post-upgrade moves onto backfilled pre-upgrade counts without double-counting.
      let resumed = (await migratedApi.state("mig-resume")) as Game;
      expect(resumed.view.status.finished).toBe(false);
      resumed = await migratedApi.move("mig-resume", play(resumed, 0)); // you draws (+1)
      resumed = await migratedApi.move("mig-resume", play(resumed, -1)); // bot draws (+1) and finishes
      expect(resumed.view.status.finished).toBe(true);
      expect(resumed.summary?.seats.you?.actions).toEqual({
        draws: 2,
        melds: 1,
        dogmas: 0,
        achieves: 0,
        showcases: 0,
        decrees: 0,
      });
      expect(resumed.summary?.seats.bot?.actions).toEqual({
        draws: 2,
        melds: 0,
        dogmas: 1,
        achieves: 0,
        showcases: 0,
        decrees: 0,
      });
    } finally {
      migratedApi.close();
    }

    // C. Row that already had stats='{}' (or finalized without actions) also backfills lazily on read.
    const lazyDb = new Database(dbPath);
    lazyDb.run("UPDATE matches SET stats=? WHERE matchId=?", [
      JSON.stringify({ finalized: true, scores: { you: { points: 5, scoreCards: 2, bonusPoints: 0 } } }),
      mCompleted.matchId,
    ]);
    lazyDb.close();
    const lazyApi = matches(engine.url, dbPath, catalog);
    try {
      const reloaded = (await lazyApi.state("mig-done")) as Game;
      expect(reloaded.summary?.seats.you?.actions.dogmas).toBe(1);
      expect(reloaded.summary?.seats.bot?.actions.achieves).toBe(1);
    } finally {
      lazyApi.close();
    }

    // D. Legacy single-player `games` table with "You"/"Atlas" names backfills accurately on migration.
    const legacyDb = new Database(legacyDbPath, { create: true });
    legacyDb.run(
      "CREATE TABLE games (key TEXT PRIMARY KEY, matchId TEXT, you TEXT, bot TEXT, history TEXT)",
    );
    legacyDb.run("INSERT INTO games VALUES (?,?,?,?,?)", [
      "legacy-hero",
      mLegacy.matchId,
      mLegacy.tokens.you,
      mLegacy.tokens.bot,
      JSON.stringify(["Atlas activated Writing.", "You melded Archery.", "You drew a card."]),
    ]);
    legacyDb.close();
    const legacyApi = matches(engine.url, legacyDbPath, catalog);
    try {
      const state = (await legacyApi.state("legacy-hero")) as Game;
      expect(state.summary?.seats.you?.actions).toEqual({
        draws: 1,
        melds: 1,
        dogmas: 0,
        achieves: 0,
        showcases: 0,
        decrees: 0,
      });
      expect(state.summary?.seats.bot?.actions).toEqual({
        draws: 0,
        melds: 0,
        dogmas: 1,
        achieves: 0,
        showcases: 0,
        decrees: 0,
      });
    } finally {
      legacyApi.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("lastChoice records skipped vs confirmed answers without option IDs and clears on non-answer moves", async () => {
  let host = await api.start("choice-host", [], 2, 0);

  // 1. Parley avoid-demand skipped ([]): skipped=true.
  engine.setPending(host.view.matchId, {
    seat: "you",
    prompt: "base.parley_avoid_demand:B001",
    options: ["B018"],
    min: 0,
    max: 1,
  });
  host = (await api.state("choice-host")) as Game;
  host = await api.move("choice-host", {
    matchId: host.view.matchId,
    seq: host.streamSeq,
    index: 0,
    selected: [],
  });
  expect(host.lastChoice).toEqual({
    moves: 1,
    seat: "you",
    prompt: "base.parley_avoid_demand:B001",
    skipped: true,
  });

  // 2. Foreseen dogma declined ("no"): skipped=true.
  engine.setPending(host.view.matchId, {
    seat: "you",
    prompt: "echoes.foreseen_dogma:E036",
    options: ["yes", "no"],
    min: 1,
    max: 1,
  });
  host = (await api.state("choice-host")) as Game;
  host = await api.move("choice-host", {
    matchId: host.view.matchId,
    seq: host.streamSeq,
    index: 0,
    selected: ["no"],
  });
  expect(host.lastChoice).toEqual({
    moves: 2,
    seat: "you",
    prompt: "echoes.foreseen_dogma:E036",
    skipped: true,
  });

  // 3. Parley share paid (["B018"]): skipped=false, and no card/option ID leaked.
  engine.setPending(host.view.matchId, {
    seat: "you",
    prompt: "base.parley_share:B012",
    options: ["B018"],
    min: 0,
    max: 1,
  });
  host = (await api.state("choice-host")) as Game;
  host = await api.move("choice-host", {
    matchId: host.view.matchId,
    seq: host.streamSeq,
    index: 0,
    selected: ["B018"],
  });
  expect(host.lastChoice).toEqual({
    moves: 3,
    seat: "you",
    prompt: "base.parley_share:B012",
    skipped: false,
  });
  expect(JSON.stringify(host.lastChoice)).not.toContain("B018");

  // 4. Subsequent non-answer move clears lastChoice.
  host = await api.move("choice-host", play(host));
  expect(host.lastChoice).toBeUndefined();
});

test("server enriches hidden opponent piles with sorted public { age, set } backs without leaking card IDs", async () => {
  const backCatalog = {
    cards: {
      B001: {
        id: "B001",
        name: "Archery",
        set: "base",
        color: "red",
        value: 1,
        age: 1,
        featured: null,
        slots: [],
        effects: [],
      },
      E042: {
        id: "E042",
        name: "Telescope",
        set: "echoes",
        color: "blue",
        value: 4,
        age: 4,
        featured: null,
        slots: [],
        effects: [],
      },
      U020: {
        id: "U020",
        name: "Cipher",
        set: "unseen",
        color: "purple",
        value: 2,
        age: 2,
        featured: null,
        slots: [],
        effects: [],
      },
    },
    sets: {
      base: { available: 105, total: 105 },
      echoes: { available: 105, total: 105 },
      unseen: { available: 105, total: 105 },
    },
    special: {},
    glyphs: {},
    motifs: {},
    visible: {},
  } as unknown as Catalog;

  const richApi = matches(engine.url, ":memory:", backCatalog);
  try {
    let host = await richApi.start("backs-host", ["echoes", "unseen"], 2, 1, "Chakib");
    const matchId = host.view.matchId;
    await richApi.join("backs-guest", token(host, "bot"), "Mia");
    // Give bot two score cards in unsorted order across Echoes and Unseen sets.
    engine.setScores(matchId, {
      you: [],
      bot: ["E042", "U020"],
    });
    // Host draws B001 into their own hand.
    host = await richApi.move("backs-host", play(host, 0));

    // Host sees bot's hidden score pile enriched with sorted public backs (Age 2 Unseen, Age 4 Echoes)
    // while bot's actual card IDs remain hidden.
    const botScoreFromHost = host.view.piles.find((p) => p.zone === "score" && p.seat === "bot");
    expect(botScoreFromHost?.cards).toBeUndefined();
    expect(botScoreFromHost?.backs).toEqual([
      { age: 2, set: "unseen" },
      { age: 4, set: "echoes" },
    ]);

    // Guest sees host's hidden hand enriched with Age 1 Base without seeing B001.
    const guest = (await richApi.state("backs-guest")) as Game;
    const hostHandFromGuest = guest.view.piles.find((p) => p.zone === "hand" && p.seat === "you");
    expect(hostHandFromGuest?.cards).toBeUndefined();
    expect(hostHandFromGuest?.backs).toEqual([{ age: 1, set: "base" }]);

    // Repeated state() at the same version uses the in-memory backs cache (1 engine read, not 2).
    const readsBefore = engine.getReads(matchId);
    const cached = (await richApi.state("backs-host")) as Game;
    expect(engine.getReads(matchId) - readsBefore).toBe(1);
    expect(cached.view.piles.find((p) => p.zone === "score" && p.seat === "bot")?.backs).toEqual([
      { age: 2, set: "unseen" },
      { age: 4, set: "echoes" },
    ]);
  } finally {
    richApi.close();
  }
});
