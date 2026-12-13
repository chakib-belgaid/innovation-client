import { test, expect } from "bun:test";
import { resolve } from "node:path";
import { loadRules } from "../server/rules";
import { matches } from "../server/matches";
import { choose } from "../server/bot";
import { readCatalog } from "../server/catalog";
import { needsBot, pile, type Extension } from "../src/model";

const setups: Extension[][] = [[], ["unseen"], ["echoes"], ["unseen", "echoes"]];
for (const enabled of setups) {
  test(`play through the live engine with ${["base", ...enabled].join(" + ")}`, async () => {
    const root = resolve(process.env.INNOVATION_ROOT ?? "../innovation");
    const rules = await loadRules(root);
    const server = await rules.start(":memory:");
    const catalog = await readCatalog(root, rules.plugins);
    const api = matches(server.url, ":memory:", catalog);
    try {
      expect(catalog.sets.base.available).toBe(115);
      let game: Awaited<ReturnType<typeof api.state>> = await api.start("one", enabled);
      expect(game.extensions).toEqual(enabled);
      expect(game.view.store.target).toBe(6 + enabled.length);
      expect(game.view.store.specialPool).toHaveLength(5 * (1 + enabled.length));
      for (const id of ["unseen", "echoes"] as const) {
        expect(game.view.piles.some((p) => p.zone === `${id}Deck` && p.count > 0)).toBe(
          enabled.includes(id),
        );
      }
      await expect(api.start("one", ["fake"])).rejects.toThrow("extension");
      expect(await api.state("one")).toEqual(game);
      expect(game?.legalActions).toHaveLength(2);
      const old = game;
      let step = 0;
      const actions = new Set<string>();
      while (game && !game.view.status.finished && step++ < 600) {
        const { view, streamSeq } = game;
        expect(view.viewer).toBe("you");
        expect(game.extensions).toEqual(enabled);
        for (const p of view.piles) {
          if (p.zone === "safe" || (p.zone === "forecast" && p.seat === "bot"))
            expect(p.cards).toBeUndefined();
          for (const id of p.cards ?? []) expect(catalog.cards[id]).toBeDefined();
        }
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
}
