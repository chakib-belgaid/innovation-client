import { afterAll, beforeEach, expect, test } from "bun:test";
import { app } from "../server/app";
import { matches, rulesConfig, selectedRules } from "../server/matches";
import { type Catalog, type Game, defaultTarget } from "../src/model";
import { fakeEngine } from "./fakeEngine";

const engine = fakeEngine();
const catalog = { cards: {}, visible: {} } as unknown as Catalog;
let api: ReturnType<typeof matches>;
beforeEach(() => {
  api = matches(engine.url, ":memory:", catalog);
});
afterAll(() => engine.stop());

test("rules accept whole numbers within the ruleset's bounds and nothing else", () => {
  expect(selectedRules(undefined)).toEqual({});
  expect(selectedRules({})).toEqual({});
  expect(selectedRules({ achievements: 3, maxAge: 5 })).toEqual({ achievements: 3, maxAge: 5 });
  expect(selectedRules({ achievements: null, maxAge: 1 })).toEqual({ maxAge: 1 });
  expect(selectedRules({ achievements: 12, maxAge: 11 })).toEqual({ achievements: 12, maxAge: 11 });
  for (const bad of [
    { achievements: 0 },
    { achievements: 13 },
    { achievements: 2.5 },
    { achievements: "3" },
    { maxAge: 0 },
    { maxAge: 12 },
    { turns: 3 },
    [3],
    "fast",
  ])
    expect(() => selectedRules(bad)).toThrow();
});

test("only changed rules become engine config, with the target set for this player count", () => {
  expect(rulesConfig({}, 2)).toEqual({});
  expect(rulesConfig({ achievements: 3 }, 4)).toEqual({
    config: { config: { base: { achievements: { targetByPlayerCount: { "4": 3 } } } } },
  });
  expect(rulesConfig({ maxAge: 6 }, 2)).toEqual({ config: { config: { base: { ages: { max: 6 } } } } });
});

test("a chosen target is final: expansions stop adding to it", () => {
  expect(rulesConfig({ achievements: 3 }, 2, ["echoes", "figures"])).toEqual({
    config: {
      config: {
        echoes: { achievementTargetDelta: 0 },
        figures: { achievementTargetDelta: 0 },
        base: { achievements: { targetByPlayerCount: { "2": 3 } } },
      },
    },
  });
  // Without a chosen target, expansions keep their usual additions.
  expect(rulesConfig({ maxAge: 4 }, 2, ["echoes"])).toEqual({
    config: { config: { base: { ages: { max: 4 } } } },
  });
});

test("the default target counts each enabled expansion's addition", () => {
  const defaults = {
    achievementsByPlayers: { "2": 6, "3": 5, "4": 4 },
    targetDelta: { unseen: 1, echoes: 1, cities: 1, artifacts: 1, figures: 1 },
    maxAge: 11,
  };
  expect(defaultTarget(defaults, 2, [])).toBe(6);
  expect(defaultTarget(defaults, 4, ["unseen", "echoes", "cities", "artifacts", "figures"])).toBe(9);
});

test("a new game sends its rules to the engine and keeps them with the table", async () => {
  const game = await api.start("host", [], 3, 0, undefined, { achievements: 2, maxAge: 4 });
  expect(game.rules).toEqual({ achievements: 2, maxAge: 4 });
  expect(engine.getCreated(game.view.matchId)).toEqual({
    seats: ["you", "bot", "bot2"],
    plugins: ["base"],
    config: {
      config: { base: { ages: { max: 4 }, achievements: { targetByPlayerCount: { "3": 2 } } } },
    },
  });
  expect((await api.state("host"))?.rules).toEqual({ achievements: 2, maxAge: 4 });

  const plain = await api.start("host", [], 2);
  expect(plain.rules).toBeUndefined();
  expect(engine.getCreated(plain.view.matchId)).not.toHaveProperty("config");
});

test("invalid rules are refused before a match is created", async () => {
  await expect(api.start("host", [], 2, 0, undefined, { achievements: 99 })).rejects.toThrow(
    "achievements",
  );
  expect(await api.state("host")).toBeNull();
});

test("the new-game endpoint takes rules alongside the other options", async () => {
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
    const ok = await post({ extensions: [], rules: { achievements: 3 } });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as Game).rules).toEqual({ achievements: 3 });
    expect((await post({ extensions: [], rules: { maxAge: 40 } })).status).toBe(400);
    expect((await post({ extensions: [], rules: { speed: 2 } })).status).toBe(400);
  } finally {
    server.stop(true);
  }
});
