import { afterAll, expect, test } from "bun:test";
import { app } from "../server/app";
import { matches, selectedAutoplay } from "../server/matches";
import { type Catalog, type Game, botTurn } from "../src/model";
import { fakeEngine } from "./fakeEngine";

const engine = fakeEngine();
const opening = fakeEngine({ opening: true });
// Plain Age 1 cards for every id the fake engine deals, so the bot can weigh its opening melds.
const cards = Object.fromEntries(
  Array.from({ length: 40 }, (_, i) => {
    const id = `B${String(i + 1).padStart(3, "0")}`;
    return [id, { id, set: "base", name: id, age: 1, value: 1, color: "red", slots: [], effects: [] }];
  }),
);
const catalog = { cards, visible: {} } as unknown as Catalog;
afterAll(() => {
  engine.stop();
  opening.stop();
});
const advance = (game: Game) => ({ matchId: game.view.matchId, seq: game.streamSeq, index: -1 });

test("autoplay is a plain yes or no, and leaves no seats for friends", () => {
  expect(selectedAutoplay(undefined, 0)).toBe(false);
  expect(selectedAutoplay(false, 2)).toBe(false);
  expect(selectedAutoplay(true, 0)).toBe(true);
  expect(() => selectedAutoplay("yes", 0)).toThrow("Invalid");
  expect(() => selectedAutoplay(true, 1)).toThrow("friends");
});

test("in an all-bot game the host's seat is a bot, which the host's browser advances", async () => {
  const api = matches(engine.url, ":memory:", catalog);
  let game = await api.start("host", [], 3, 0, undefined, undefined, true);
  expect(game.players).toEqual({
    you: { name: "You", kind: "bot" },
    bot: { name: "Atlas", kind: "bot" },
    bot2: { name: "Sage", kind: "bot" },
  });
  // The host's own actions are hidden, so the browser treats every turn as a bot turn.
  expect(game.legalActions).toEqual([]);
  expect(game.resolution).toBeNull();
  expect(botTurn(game)).toBe(true);
  // The host cannot act for their seat by hand.
  await expect(api.move("host", { ...advance(game), index: 0 })).rejects.toThrow("Wait");

  let moves = 0;
  while (!game.view.status.finished && moves++ < 50) game = await api.move("host", advance(game));
  expect(game.view.status.finished).toBe(true);
  expect(game.summary?.seats.you?.actions.draws).toBe(4);
  expect(game.summary?.seats.bot?.actions.draws).toBe(3);
  api.close();
});

test("bots also choose the host's opening card", async () => {
  const api = matches(opening.url, ":memory:", catalog);
  let game = await api.start("host", [], 2, 0, undefined, undefined, true);
  expect(game.view.store.turn.phase).toBe("setup");
  for (let i = 0; i < 2; i++) {
    expect(botTurn(game)).toBe(true);
    game = await api.move("host", advance(game));
  }
  expect(game.view.store.turn.phase).toBe("playing");
  expect(game.history.filter((line) => line.endsWith("chose an opening card."))).toHaveLength(2);
  api.close();
});

test("a normal game still waits for the host's own move", async () => {
  const api = matches(engine.url, ":memory:", catalog);
  const game = await api.start("host", [], 2);
  expect(game.players?.you?.kind).toBe("human");
  expect(game.legalActions.length).toBeGreaterThan(0);
  expect(botTurn(game)).toBe(false);
  await expect(api.move("host", advance(game))).rejects.toThrow("Wait");
  api.close();
});

test("the new-game endpoint takes autoplay and refuses it with friends", async () => {
  const api = matches(engine.url, ":memory:", catalog);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app({ games: api, catalogJson: "{}", assets: new Map(), cookie: "test" }),
  });
  try {
    const post = (body: unknown) =>
      fetch(`${server.url.origin}/api/new`, {
        method: "POST",
        headers: { Origin: server.url.origin, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const ok = await post({ extensions: [], autoplay: true });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as Game).players?.you?.kind).toBe("bot");
    expect((await post({ extensions: [], autoplay: true, friends: 1, name: "Ana" })).status).toBe(400);
  } finally {
    server.stop(true);
    api.close();
  }
});
