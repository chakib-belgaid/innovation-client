import { test, expect } from "bun:test";
import { resolve } from "node:path";
import { matches } from "../server/matches";
import { choose } from "../server/bot";
import { readCatalog } from "../server/catalog";
import { needsBot, pile } from "../src/model";

test("play through the live HTTP engine using the same two-seat bridge as the browser", async () => {
  const root = resolve(process.env.INNOVATION_ROOT ?? "../innovation");
  const { startHttpServer } = await import(resolve(root, "packages/server/src/cli.ts"));
  const server = await startHttpServer({ port: 0, dbPath: ":memory:" });
  const catalog = await readCatalog(root);
  const api = matches(server.url, ":memory:", catalog);
  try {
    expect(Object.values(catalog.cards)).toHaveLength(115);
    let game = await api.start("one");
    expect(game?.legalActions).toHaveLength(2);
    const old = game;
    let step = 0;
    const actions = new Set<string>();
    while (game && !game.view.status.finished && step++ < 600) {
      const { view, streamSeq } = game;
      expect(view.viewer).toBe("you");
      expect(pile(view, "hand", "bot").cards).toBeUndefined();
      expect(pile(view, "score", "bot").cards).toBeUndefined();
      const play = needsBot(game) ? { index: -1 } : choose(game, catalog);
      if (play.index >= 0) actions.add(game.legalActions[play.index].type);
      game = await api.move("one", { ...play, matchId: view.matchId, seq: streamSeq });
      if (step === 1) {
        expect(await api.state("one")).toEqual(game);
        expect(await api.state("two")).toBeNull();
        await expect(
          api.move("one", { index: 0, seq: streamSeq, matchId: view.matchId }),
        ).rejects.toThrow("changed");
      }
    }
    expect(game?.view.matchId).toBe(old?.view.matchId);
    expect(game?.view.status.finished).toBe(true);
    console.log({ step, actions: [...actions], result: game?.view.status });
  } finally {
    api.close();
    await server.stop();
  }
}, 30000);
