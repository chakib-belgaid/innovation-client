import { afterAll, beforeEach, expect, test } from "bun:test";
import { app } from "../server/app";
import { matches, watchToken } from "../server/matches";
import type { Catalog, Game } from "../src/model";
import { fakeEngine } from "./fakeEngine";

const engine = fakeEngine();
const catalog = { cards: {}, visible: {} } as unknown as Catalog;
let api: ReturnType<typeof matches>;
beforeEach(() => {
  api = matches(engine.url, ":memory:", catalog, { publicUrl: "https://table.example" });
});
afterAll(() => engine.stop());

const link = (game: Game) => game.watchLink?.split("#watch=")[1] ?? "";
const play = (game: Game, index = 0) => ({ matchId: game.view.matchId, seq: game.streamSeq, index });

test("spectator links are 64 hex characters", () => {
  expect(watchToken("a".repeat(64))).toBe("a".repeat(64));
  expect(() => watchToken("nope")).toThrow("spectator link");
  expect(() => watchToken(undefined)).toThrow("spectator link");
});

test("the host gets a spectator link; a spectator sees only public cards and no You", async () => {
  let host = await api.start("host", [], 3, 1, "Chakib");
  expect(host.watchLink).toMatch(/^https:\/\/table\.example\/#watch=[a-f0-9]{64}$/);
  // The host draws a card only they can see.
  host = await api.move("host", play(host));
  expect(host.view.piles.find((p) => p.zone === "hand" && p.seat === "you")?.cards).toHaveLength(1);

  const seen = await api.spectate("watcher", link(host));
  expect(seen.spectator).toBe(true);
  expect(seen.view.viewer).toBe("you");
  expect(seen.legalActions).toEqual([]);
  expect(seen.resolution).toBeNull();
  expect(seen.invites).toBeUndefined();
  expect(seen.watchLink).toBeUndefined();
  expect(seen.players).toEqual({
    you: { name: "Chakib", kind: "human" },
    bot: { name: "Friend 1", kind: "open" },
    bot2: { name: "Sage", kind: "bot" },
  });
  for (const pile of seen.view.piles.filter((p) => p.zone === "hand"))
    expect(pile.cards).toBeUndefined();
  expect(seen.history).toEqual(["Chakib drew a card."]);
  expect(await api.state("watcher")).toMatchObject({ spectator: true, streamSeq: 1 });
});

test("spectators cannot move and hear every move", async () => {
  const host = await api.start("host", [], 2);
  await api.spectate("watcher", link(host));
  await expect(api.move("watcher", play(host))).rejects.toThrow("Spectators");
  let heard = 0;
  const stop = api.watch("watcher", () => heard++);
  await api.move("host", play(host));
  expect(heard).toBe(1);
  stop();
});

test("a spectator follows the game to its end and sees the final result", async () => {
  let host = await api.start("host", [], 2);
  await api.spectate("watcher", link(host));
  while (!host.view.status.finished)
    host = await api.move("host", play(host, host.legalActions.length ? 0 : -1));
  const seen = (await api.state("watcher")) as Game;
  expect(seen.view.status.finished).toBe(true);
  expect(seen.summary?.seats.you?.actions.draws).toBe(5);
  expect(seen.watchLink).toBeUndefined();
  expect(host.watchLink).toBeUndefined();
});

test("when the host leaves, spectators are told the table closed", async () => {
  const host = await api.start("host", [], 2);
  await api.spectate("watcher", link(host));
  await api.start("host", [], 2);
  expect(await api.state("watcher")).toBeNull();
  await expect(api.spectate("late", link(host))).rejects.toThrow("closed");
});

test("watching and playing replace each other in one browser", async () => {
  const first = await api.start("host", [], 2);
  const other = await api.start("other", [], 2);
  // Someone playing a table who opens a spectator link leaves their own table.
  await api.spectate("other", link(first));
  expect((await api.state("other"))?.spectator).toBe(true);
  expect((await api.state("other"))?.view.matchId).toBe(first.view.matchId);
  // A spectator who starts a game stops watching.
  const own = await api.start("other", [], 2);
  expect((await api.state("other"))?.view.matchId).toBe(own.view.matchId);
  expect((await api.state("other"))?.spectator).toBeUndefined();
  // The host cannot watch their own table.
  await expect(api.spectate("host", link(first))).rejects.toThrow("seat");
  void other;
});

test("unknown links are refused, and a table lost by the engine stops being watched", async () => {
  await expect(api.spectate("watcher", "f".repeat(64))).rejects.toThrow("not valid");
  const host = await api.start("host", [], 2);
  await api.spectate("watcher", link(host));
  engine.setFailure(host.view.matchId, { status: 404, code: "MATCH_NOT_FOUND" });
  expect(await api.state("watcher")).toBeNull();
  engine.setFailure(host.view.matchId, null);
});

test("the watch endpoint takes a spectator link", async () => {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app({ games: api, catalogJson: "{}", assets: new Map(), cookie: "test" }),
  });
  try {
    const host = await api.start("host", [], 2);
    const post = (body: unknown) =>
      fetch(`${server.url.origin}/api/watch`, {
        method: "POST",
        headers: { Origin: server.url.origin, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const ok = await post({ watch: link(host) });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as Game).spectator).toBe(true);
    expect((await post({ watch: "x" })).status).toBe(400);
  } finally {
    server.stop(true);
  }
});
