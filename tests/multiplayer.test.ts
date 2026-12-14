import { afterAll, beforeEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanName, matches } from "../server/matches";
import type { Catalog, Game } from "../src/model";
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
