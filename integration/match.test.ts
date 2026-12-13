import { test, expect } from "bun:test";
import { resolve } from "node:path";
import { loadRules } from "../server/rules";
import { matches } from "../server/matches";
import { choose } from "../server/bot";
import { readCatalog } from "../server/catalog";
import { needsBot, pile, extensions, seatOrder, actingSeat } from "../src/model";

const setups = Array.from({ length: 1 << extensions.length }, (_, mask) =>
  extensions.filter((_, i) => mask & (1 << i)),
);
for (const players of [2, 3, 4]) {
  for (const enabled of setups) {
    test(`${players} players with ${["base", ...enabled].join(" + ")}`, async () => {
      const root = resolve(process.env.INNOVATION_ROOT ?? "../innovation");
      const rules = await loadRules(root);
      const server = await rules.start(":memory:");
      const catalog = await readCatalog(root, rules.plugins);
      const api = matches(server.url, ":memory:", catalog);
      try {
        expect(catalog.sets.base.available).toBe(115);
        let game: Awaited<ReturnType<typeof api.state>> = await api.start("one", enabled, players);
        expect(game.view.seats).toEqual(seatOrder.slice(0, players));
        expect(game.extensions).toEqual(enabled);
        expect(game.view.store.target).toBe(8 - players + enabled.length);
        expect(game.view.store.specialPool).toHaveLength(
          5 * (1 + enabled.filter((id) => id !== "artifacts").length),
        );
        for (const id of extensions) {
          expect(game.view.piles.some((p) => p.zone === `${id}Deck` && p.count > 0)).toBe(
            enabled.includes(id),
          );
        }
        await expect(api.start("one", ["fake"])).rejects.toThrow("extension");
        expect(await api.state("one")).toEqual(game);
        expect(game?.legalActions).toHaveLength(2);
        const old = game;
        let step = 0;
        const committed: string[] = [];
        const actions = new Set<string>();
        while (game) {
          const { view, streamSeq } = game;
          const human = await server.server.service.getMatchState(view.matchId, "you");
          expect(view.viewer).toBe("you");
          expect(view).toEqual(human.view);
          expect(game.legalActions).toEqual(human.legalActions);
          expect(game.extensions).toEqual(enabled);
          // Hitchhiking can delegate hand and score access during a pending choice.
          // The human projection above determines exactly which faces are authorized.
          const canDelegate =
            enabled.includes("unseen") &&
            view.store.turn.phase === "playing" &&
            !!view.pending &&
            !view.status.finished;
          for (const p of view.piles) {
            if (
              p.zone === "safe" ||
              (p.seat !== "you" &&
                (p.zone === "forecast" || (!canDelegate && ["hand", "score"].includes(p.zone))))
            )
              expect(p.cards).toBeUndefined();
            for (const id of p.cards ?? []) expect(catalog.cards[id]).toBeDefined();
          }
          expect(game).not.toHaveProperty("extraTokens");
          if (view.status.finished || step >= 1500) break;
          step++;
          if (view.store.turn.phase === "setup") {
            committed.push(actingSeat(view));
            for (const seat of view.seats.filter((s) => s !== "you")) {
              expect(pile(view, "hand", seat).cards).toBeUndefined();
            }
          }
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
        expect(committed).toEqual(seatOrder.slice(0, players));
        expect(game?.view.matchId).toBe(old?.view.matchId);
        expect(game?.view.status.finished).toBe(true);
        console.log({ step, actions: [...actions], result: game?.view.status });
      } finally {
        api.close();
        await server.stop();
      }
    }, 30000);
  }
}
