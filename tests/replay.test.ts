import { afterAll, beforeEach, expect, test } from "bun:test";
import { app } from "../server/app";
import { matches } from "../server/matches";
import type { Catalog, Game, Seat } from "../src/model";
import { fakeEngine } from "./fakeEngine";

const engine = fakeEngine();
const catalog = { cards: {}, visible: {} } as unknown as Catalog;
let api: ReturnType<typeof matches>;
beforeEach(() => {
  api = matches(engine.url, ":memory:", catalog);
});
afterAll(() => engine.stop());

const play = (game: Game, index = 0) => ({ matchId: game.view.matchId, seq: game.streamSeq, index });
const hand = (view: Game["view"], seat: Seat) =>
  view.piles.find((p) => p.zone === "hand" && p.seat === seat);
async function finish(game: Game, key = "host") {
  while (!game.view.status.finished)
    game = await api.move(key, play(game, game.legalActions.length ? 0 : -1));
  return game;
}

test("a finished game is watched back from the player's seat, one position per action", async () => {
  const host = await finish(await api.start("host", [], 2));
  const { frames } = await api.replay("host");
  // The opening, then ten draws.
  expect(frames).toHaveLength(11);
  expect(frames[0].line).toBeUndefined();
  expect(frames.slice(1, 4).map((f) => f.line)).toEqual([
    "You drew a card.",
    "Atlas drew a card.",
    "You drew a card.",
  ]);
  expect(frames.every((f) => f.view.viewer === "you")).toBe(true);
  // The player sees their own cards as they drew them, and only counts for the bot's.
  expect(hand(frames[1].view, "you")?.cards).toEqual(["B001"]);
  expect(hand(frames[2].view, "bot")).toMatchObject({ count: 1 });
  expect(hand(frames[2].view, "bot")?.cards).toBeUndefined();
  expect(frames[0].view.status.finished).toBe(false);
  expect(frames.at(-1)?.view).toEqual(host.view);
});

test("a friend watches back from their own seat, with the host's name", async () => {
  let host = await api.start("host", [], 2, 1, "Chakib");
  const invite = host.invites?.bot?.split("#join=")[1] ?? "";
  let friend = await api.join("friend", invite, "Lea");
  while (!host.view.status.finished) {
    if (host.legalActions.length) host = await api.move("host", play(host));
    else friend = await api.move("friend", play(friend));
    host = (await api.state("host")) as Game;
    friend = (await api.state("friend")) as Game;
  }
  const { frames } = await api.replay("friend");
  expect(frames.slice(1, 3).map((f) => f.line)).toEqual(["Chakib drew a card.", "You drew a card."]);
  expect(frames.every((f) => f.view.viewer === "bot")).toBe(true);
  expect(hand(frames[2].view, "bot")?.cards).toEqual(["B002"]);
  expect(hand(frames[2].view, "you")?.cards).toBeUndefined();
});

test("there is nothing to watch back before the end, or without a table", async () => {
  const game = await api.start("host", [], 2);
  await api.move("host", play(game));
  await expect(api.replay("host")).rejects.toThrow("Finish the game to watch it back.");
  await expect(api.replay("stranger")).rejects.toThrow("There is no game to watch back.");
  // Spectators have no seat to watch back from.
  await api.start("other", [], 2);
  await expect(api.replay("watcher")).rejects.toMatchObject({ status: 404 });
});

test("the replay endpoint serves the frames", async () => {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app({ games: api, catalogJson: "{}", assets: new Map(), cookie: "test" }),
  });
  try {
    const first = await fetch(`${server.url.origin}/api/replay`);
    expect(first.status).toBe(404);
    const cookie = first.headers.get("set-cookie")?.split(";")[0] ?? "";
    // The server keys a browser by the hash of its session cookie.
    const key = Bun.SHA256.hash(cookie.split("=")[1], "hex");
    await finish(await api.start(key, [], 2), key);
    const ok = await fetch(`${server.url.origin}/api/replay`, { headers: { Cookie: cookie } });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { frames: unknown[] }).frames).toHaveLength(11);
  } finally {
    server.stop(true);
  }
});
