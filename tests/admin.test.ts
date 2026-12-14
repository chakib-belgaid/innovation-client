import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { app } from "../server/app";
import { matches } from "../server/matches";
import type { Catalog, Game, Seat } from "../src/model";
import { fakeEngine } from "./fakeEngine";

const engine = fakeEngine();
const catalog = { cards: {}, visible: {} } as unknown as Catalog;
const token = "admin-token-for-tests";
let api: ReturnType<typeof matches>;
beforeEach(() => {
  api = matches(engine.url, ":memory:", catalog, { adminToken: token });
});
afterAll(() => engine.stop());

const hand = (game: Game, seat: Seat) =>
  game.view.piles.find((p) => p.zone === "hand" && p.seat === seat);
const play = (game: Game) => ({ matchId: game.view.matchId, seq: game.streamSeq, index: 0 });
const allBots = (key: string) => api.start(key, [], 3, 0, undefined, undefined, true);

test("admin mode is off without a token, and needs the token to sign in", async () => {
  const off = matches(engine.url, ":memory:", catalog);
  expect(off.admin.status("me")).toEqual({ enabled: false, signedIn: false });
  expect(() => off.admin.signIn("me", "anything")).toThrow("off");
  expect(() => off.admin.tables("me")).toThrow("off");

  expect(api.admin.status("me")).toEqual({ enabled: true, signedIn: false });
  expect(() => api.admin.tables("me")).toThrow("Sign in");
  expect(() => api.admin.signIn("me", "wrong")).toThrow("not right");
  expect(() => api.admin.signIn("me", undefined)).toThrow("not right");
  expect(api.admin.signIn("me", token)).toEqual({ enabled: true, signedIn: true });
  // Signing in is per browser.
  expect(api.admin.status("other").signedIn).toBe(false);
  expect(api.admin.signOut("me").signedIn).toBe(false);
  expect(() => api.admin.tables("me")).toThrow("Sign in");
});

test("a new token signs every admin out", () => {
  const dir = mkdtempSync(join(tmpdir(), "admin-"));
  try {
    const first = matches(engine.url, join(dir, "s.sqlite"), catalog, { adminToken: token });
    first.admin.signIn("me", token);
    first.close();
    const same = matches(engine.url, join(dir, "s.sqlite"), catalog, { adminToken: token });
    expect(same.admin.status("me").signedIn).toBe(true);
    same.close();
    const changed = matches(engine.url, join(dir, "s.sqlite"), catalog, {
      adminToken: "a-different-admin-token",
    });
    expect(changed.admin.status("me").signedIn).toBe(false);
    changed.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the dashboard lists every table, newest first, with its players and state", async () => {
  api.admin.signIn("admin", token);
  const human = await api.start("host", [], 2, 1, "Chakib");
  let bots = await allBots("tester");
  // Two bot moves, played from the dashboard.
  bots = await api.admin.advance("admin", bots.view.matchId, 0);
  bots = await api.admin.advance("admin", bots.view.matchId, 1);
  const { tables } = api.admin.tables("admin");
  expect(tables.map((t) => t.matchId)).toEqual([bots.view.matchId, human.view.matchId]);
  expect(tables[0]).toMatchObject({
    status: "live",
    botsOnly: true,
    moves: 2,
    players: [
      { seat: "you", name: "Host’s bot", kind: "bot" },
      { seat: "bot", name: "Atlas", kind: "bot" },
      { seat: "bot2", name: "Sage", kind: "bot" },
    ],
  });
  expect(tables[0].lastMoveAt).toBeGreaterThan(0);
  expect(tables[1]).toMatchObject({
    status: "live",
    botsOnly: false,
    moves: 0,
    lastMoveAt: null,
    players: [
      { seat: "you", name: "Chakib", kind: "human" },
      { seat: "bot", name: "Friend 1", kind: "open" },
    ],
  });
});

test("in a bots-only game the admin sees every hand; with people, only public cards", async () => {
  api.admin.signIn("admin", token);
  let bots = await allBots("tester");
  for (let moves = 0; moves < 3; moves++)
    bots = await api.admin.advance("admin", bots.view.matchId, moves);
  const seen = await api.admin.table("admin", bots.view.matchId);
  expect(seen.admin).toEqual({ allHands: true });
  expect(seen.spectator).toBe(true);
  expect(seen.legalActions).toEqual([]);
  expect(hand(seen, "you")?.cards).toEqual(["B001"]);
  expect(hand(seen, "bot")?.cards).toEqual(["B002"]);
  expect(hand(seen, "bot2")?.cards).toEqual(["B003"]);

  let host = await api.start("host", [], 2);
  host = await api.move("host", play(host));
  const watched = await api.admin.table("admin", host.view.matchId);
  expect(watched.admin).toEqual({ allHands: false });
  for (const seat of ["you", "bot"] as Seat[]) expect(hand(watched, seat)?.cards).toBeUndefined();
  await expect(api.admin.table("admin", "nope")).rejects.toThrow("no table");
  await expect(api.admin.table("someone", host.view.matchId)).rejects.toThrow("Sign in");
});

test("the dashboard runs bots-only games to the end, and nothing else", async () => {
  api.admin.signIn("admin", token);
  let bots = await allBots("tester");
  await expect(api.admin.advance("admin", bots.view.matchId, 5)).rejects.toThrow("changed");
  while (!bots.view.status.finished)
    bots = await api.admin.advance("admin", bots.view.matchId, bots.moves);
  expect(bots.summary).toBeDefined();
  await expect(api.admin.advance("admin", bots.view.matchId, bots.moves)).rejects.toThrow("over");
  const [finished] = api.admin.tables("admin").tables;
  expect(finished).toMatchObject({ status: "finished", moves: 10, winners: ["you"], reason: "score" });
  // The host's own browser follows along.
  expect((await api.state("tester"))?.view.status.finished).toBe(true);

  const people = await api.start("host", [], 2);
  await expect(api.admin.advance("admin", people.view.matchId, 0)).rejects.toThrow("bots-only");
});

test("a table shared with friends closes when its host leaves; a bots-only one can still run", async () => {
  api.admin.signIn("admin", token);
  const shared = await api.start("host", [], 2, 1, "Chakib");
  const invite = shared.invites?.bot?.split("#join=")[1] ?? "";
  await api.join("friend", invite, "Lea");
  const bots = await allBots("tester");
  // Both hosts start other games.
  await api.start("host", [], 2);
  await api.start("tester", [], 2);
  const status = (id: string) => api.admin.tables("admin").tables.find((t) => t.matchId === id)?.status;
  expect(status(shared.view.matchId)).toBe("closed");
  expect((await api.admin.table("admin", shared.view.matchId)).admin).toEqual({
    allHands: false,
    closed: true,
  });
  await expect(api.admin.advance("admin", shared.view.matchId, 0)).rejects.toThrow("closed");
  expect(status(bots.view.matchId)).toBe("live");
  expect((await api.admin.advance("admin", bots.view.matchId, 0)).moves).toBe(1);
});

test("admin endpoints need a signed-in browser", async () => {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app({ games: api, catalogJson: "{}", assets: new Map(), cookie: "test" }),
  });
  try {
    const origin = server.url.origin;
    const first = await fetch(`${origin}/api/admin`);
    expect(await first.json()).toEqual({ enabled: true, signedIn: false });
    const cookie = first.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect((await fetch(`${origin}/api/admin/tables`, { headers: { Cookie: cookie } })).status).toBe(
      401,
    );
    expect(
      (await fetch(`${origin}/api/admin/events?match=x`, { headers: { Cookie: cookie } })).status,
    ).toBe(401);
    const signIn = (body: unknown) =>
      fetch(`${origin}/api/admin/sign-in`, {
        method: "POST",
        headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    expect((await signIn({ token: "wrong" })).status).toBe(403);
    expect((await signIn({ token })).status).toBe(200);
    const listed = await fetch(`${origin}/api/admin/tables`, { headers: { Cookie: cookie } });
    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual({ tables: [] });
  } finally {
    server.stop(true);
  }
});
