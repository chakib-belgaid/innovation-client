import { test, expect } from "bun:test";
import { resolve } from "node:path";
import { loadRules } from "../server/rules";
import { matches } from "../server/matches";
import { choose } from "../server/bot";
import { readCatalog } from "../server/catalog";
import { needsBot, pile, board, extensions, type Extension, seatOrder, actingSeat } from "../src/model";

const specialExtensions = new Set<Extension>(["unseen", "echoes", "cities"]);
const allCombos: Extension[][] = Array.from({ length: 1 << extensions.length }, (_, mask) =>
  extensions.filter((_, i) => (mask & (1 << i)) !== 0),
);

test("all 32 extension combinations start cleanly against the live engine", async () => {
  const root = resolve(process.env.INNOVATION_ROOT ?? "../innovation");
  const rules = await loadRules(root);
  const server = await rules.start(":memory:");
  const catalog = await readCatalog(root, rules.plugins);
  const api = matches(server.url, ":memory:", catalog);
  try {
    expect(catalog.sets.base.available).toBe(115);
    expect(catalog.sets.unseen.available).toBe(115);
    expect(catalog.sets.echoes.available).toBe(115);
    expect(catalog.sets.cities.available).toBe(115);
    expect(catalog.sets.artifacts.available).toBe(115);
    expect(catalog.sets.figures.available).toBe(130);
    expect(catalog.visible).toEqual({
      none: [],
      left: ["topRight", "bottomRight"],
      right: ["topLeft", "bottomLeft"],
      up: ["bottomLeft", "bottomCenter", "bottomRight"],
      aslant: ["topLeft", "bottomLeft", "bottomCenter", "bottomRight"],
    });
    for (const enabled of allCombos) {
      const game = await api.start("combo", enabled, 2);
      expect(game.extensions).toEqual(enabled);
      expect(game.view.store.target).toBe(6 + enabled.length);
      expect(game.view.store.specialPool).toHaveLength(
        5 * (1 + enabled.filter((id) => specialExtensions.has(id)).length),
      );
      for (const id of extensions) {
        expect(game.view.piles.some((p) => p.zone === `${id}Deck` && p.count > 0)).toBe(
          enabled.includes(id),
        );
      }
    }
  } finally {
    api.close();
    await server.stop();
  }
}, 30000);

const fullMatches: [number, Extension[]][] = [
  [2, []],
  [2, ["unseen"]],
  [2, ["echoes"]],
  [2, ["cities"]],
  [2, ["artifacts"]],
  [2, ["figures"]],
  [2, [...extensions]],
  [3, [...extensions]],
  [4, [...extensions]],
];

for (const [players, enabled] of fullMatches) {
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
        5 * (1 + enabled.filter((id) => specialExtensions.has(id)).length),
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
        // Unseen Hitchhiking can delegate hand/score access during a pending choice;
        // Figures F074 reveals opponent hands on the owner's first action of the turn.
        const canDelegate =
          enabled.includes("unseen") &&
          view.store.turn.phase === "playing" &&
          !!view.pending &&
          !view.status.finished;
        const sharedHand =
          enabled.includes("figures") &&
          view.store.turn.phase === "playing" &&
          !view.status.finished &&
          !view.store.eliminated?.includes("you") &&
          view.seats[view.store.turn.active] === "you" &&
          (view.store.actionsCompletedThisTurn ?? 0) === 0 &&
          board(view, "you", "purple").cards?.at(-1) === "F074";
        for (const p of view.piles) {
          if (
            p.zone === "safe" ||
            (p.seat !== "you" &&
              (p.zone === "forecast" ||
                (p.zone === "score" && !canDelegate) ||
                (p.zone === "hand" && !canDelegate && !sharedHand)))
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
  }, 60000);
}
