import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { app } from "../server/app";
import { matches } from "../server/matches";
import {
  type CompletedGameRecord,
  type PersistenceBackend,
  type SnapshotEntry,
  createPersistence,
  resolveCookieName,
  resolveDatabaseUrl,
} from "../server/persist";
import type { Catalog } from "../src/model";
import { fakeEngine } from "./fakeEngine";

function memoryBackend() {
  const snapshots = new Map<string, SnapshotEntry>();
  const completed: CompletedGameRecord[] = [];
  let saveCalls = 0;
  let lastSavedNames: string[] = [];
  let initCalls = 0;
  let closed = false;
  const backend: PersistenceBackend = {
    async init() {
      initCalls++;
    },
    async loadSnapshots(names) {
      const out: Record<string, { payload: Uint8Array<ArrayBuffer>; sha256: string }> = {};
      for (const name of names) {
        const entry = snapshots.get(name);
        if (entry) out[name] = { payload: entry.payload, sha256: entry.sha256 };
      }
      return out;
    },
    async saveSnapshots(entries) {
      saveCalls++;
      lastSavedNames = entries.map((e) => e.name);
      for (const entry of entries) snapshots.set(entry.name, entry);
    },
    async saveCompletedGame(record) {
      if (!completed.some((g) => g.matchId === record.matchId)) {
        completed.push(record);
      }
    },
    async close() {
      closed = true;
    },
  };
  return {
    backend,
    snapshots,
    completed,
    stats: () => ({ saveCalls, lastSavedNames, initCalls, closed }),
  };
}

test("resolveCookieName defaults by PORT and rejects invalid cookie token characters", () => {
  expect(resolveCookieName({})).toBe("innovation_4173");
  expect(resolveCookieName({ PORT: "8080" })).toBe("innovation_8080");
  expect(resolveCookieName({ COOKIE_NAME: "innovation_prod" })).toBe("innovation_prod");
  expect(() => resolveCookieName({ COOKIE_NAME: "bad; name" })).toThrow(/COOKIE_NAME/);
});

test("resolveDatabaseUrl reads DATABASE_URL or POSTGRES_HOST and validates protocol", () => {
  expect(resolveDatabaseUrl({})).toBeNull();
  expect(resolveDatabaseUrl({ DATABASE_URL: "postgresql://u:p@host/db?sslmode=require" })).toBe(
    "postgresql://u:p@host/db?sslmode=require",
  );
  expect(resolveDatabaseUrl({ POSTGRES_HOST: "postgres://u:p@host/db" })).toBe("postgres://u:p@host/db");
  expect(() => resolveDatabaseUrl({ DATABASE_URL: "http://example.com" })).toThrow(/postgres/);
  expect(() => resolveDatabaseUrl({ DATABASE_URL: "not-a-url" })).toThrow(/valid/);
});

test("healthz bypasses Host allowlist and HTTPS published URL sets Secure + SameSite=Lax cookie", async () => {
  const engine = fakeEngine();
  const catalog = { cards: {}, visible: {} } as unknown as Catalog;
  const games = matches(engine.url, ":memory:", catalog);
  const httpsServer = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app({
      games,
      catalogJson: "{}",
      assets: new Map(),
      cookie: "test",
      published: new URL("https://innovation.example"),
    }),
  });
  const localServer = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app({
      games,
      catalogJson: "{}",
      assets: new Map(),
      cookie: "test",
    }),
  });
  try {
    const probe = await fetch(`${httpsServer.url.origin}/healthz`, {
      headers: { Host: "10.0.0.42:4173" },
    });
    expect(probe.status).toBe(200);
    expect(await probe.json()).toEqual({ ok: true });

    const headProbe = await fetch(`${httpsServer.url.origin}/healthz`, {
      method: "HEAD",
      headers: { Host: "internal.render" },
    });
    expect(headProbe.status).toBe(200);

    const blocked = await fetch(`${httpsServer.url.origin}/api/game`, {
      headers: { Host: "10.0.0.42:4173" },
    });
    expect(blocked.status).toBe(403);

    const httpsResp = await fetch(`${httpsServer.url.origin}/api/game`, {
      headers: { Host: "innovation.example" },
    });
    const httpsCookie = httpsResp.headers.get("set-cookie") ?? "";
    expect(httpsCookie).toContain("HttpOnly");
    expect(httpsCookie).toContain("SameSite=Lax");
    expect(httpsCookie).toContain("; Secure");

    const localResp = await fetch(`${localServer.url.origin}/api/game`);
    const localCookie = localResp.headers.get("set-cookie") ?? "";
    expect(localCookie).toContain("SameSite=Strict");
    expect(localCookie).not.toContain("Secure");
  } finally {
    httpsServer.stop(true);
    localServer.stop(true);
    games.close();
    engine.stop();
  }
});

test("createPersistence snapshots live WAL SQLite databases and restores across disk wipe", async () => {
  const dir1 = mkdtempSync(join(tmpdir(), "innov-persist-1-"));
  const dir2 = mkdtempSync(join(tmpdir(), "innov-persist-2-"));
  const mem = memoryBackend();
  try {
    const p1 = createPersistence({
      dataDir: dir1,
      files: ["engine.sqlite", "sessions.sqlite"],
      backend: mem.backend,
      debounceMs: 50,
    });
    expect(await p1.initAndRestore()).toEqual([]);

    const engineDb = new Database(join(dir1, "engine.sqlite"), { create: true });
    engineDb.run(
      "PRAGMA journal_mode = WAL; CREATE TABLE matches (id TEXT PRIMARY KEY, v INT); INSERT INTO matches VALUES ('m1', 7);",
    );
    const sessionsDb = new Database(join(dir1, "sessions.sqlite"), { create: true });
    sessionsDb.run(
      "PRAGMA journal_mode = WAL; CREATE TABLE players (k TEXT PRIMARY KEY, m TEXT); INSERT INTO players VALUES ('p1', 'm1');",
    );

    // Live WAL flush via VACUUM INTO.
    expect(await p1.flushSnapshots()).toBe(true);
    expect(mem.stats().saveCalls).toBe(1);
    expect(mem.snapshots.has("engine.sqlite")).toBe(true);
    expect(mem.snapshots.has("sessions.sqlite")).toBe(true);

    // Unchanged databases skip redundant uploads.
    expect(await p1.flushSnapshots()).toBe(false);
    expect(mem.stats().saveCalls).toBe(1);

    // Mutate only engine.sqlite and flush after close (simulating SIGTERM shutdown).
    engineDb.run("UPDATE matches SET v = 9 WHERE id = 'm1'");
    engineDb.close();
    sessionsDb.close();
    expect(await p1.flushSnapshots()).toBe(true);
    expect(mem.stats().saveCalls).toBe(2);
    expect(mem.stats().lastSavedNames).toEqual(["engine.sqlite"]);
    await p1.close();
    expect(mem.stats().closed).toBe(true);

    // Boot a fresh instance on an empty directory (ephemeral disk wipe).
    const p2 = createPersistence({
      dataDir: dir2,
      files: ["engine.sqlite", "sessions.sqlite"],
      backend: mem.backend,
    });
    expect(await p2.initAndRestore()).toEqual(["engine.sqlite", "sessions.sqlite"]);

    const restoredEngine = new Database(join(dir2, "engine.sqlite"), { readonly: true });
    const restoredSessions = new Database(join(dir2, "sessions.sqlite"), { readonly: true });
    expect(restoredEngine.query("SELECT id, v FROM matches").all()).toEqual([{ id: "m1", v: 9 }]);
    expect(restoredSessions.query("SELECT k, m FROM players").all()).toEqual([{ k: "p1", m: "m1" }]);
    restoredEngine.close();
    restoredSessions.close();
  } finally {
    rmSync(dir1, { recursive: true, force: true });
    rmSync(dir2, { recursive: true, force: true });
  }
});

test("createPersistence rejects corrupted snapshot checksums", async () => {
  const dir = mkdtempSync(join(tmpdir(), "innov-corrupt-"));
  const mem = memoryBackend();
  mem.snapshots.set("sessions.sqlite", {
    name: "sessions.sqlite",
    payload: Bun.gzipSync(Buffer.from("SQLite format 3\0corrupted")),
    sha256: "0".repeat(64),
    rawBytes: 25,
  });
  try {
    const p = createPersistence({
      dataDir: dir,
      files: ["sessions.sqlite"],
      backend: mem.backend,
    });
    await expect(p.initAndRestore()).rejects.toThrow(/checksum mismatch/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const engine = fakeEngine();
afterAll(() => engine.stop());

test("matches records anonymous CompletedGameRecord with ReplayBundle once on finish and retries after transient error", async () => {
  const catalog = {
    cards: {},
    sets: { base: { available: 115, total: 115 } },
    visible: {},
  } as unknown as Catalog;
  const recorded: CompletedGameRecord[] = [];
  let failOnce = true;
  let mutations = 0;

  const games = matches(engine.url, ":memory:", catalog, {
    onMutate: () => {
      mutations++;
    },
    onFinished: async (record) => {
      if (failOnce) {
        failOnce = false;
        throw Error("transient postgres timeout");
      }
      recorded.push(record);
    },
  });

  try {
    let g = await games.start("host-key", [], 2, 1, "Alice");
    const invite = g.invites?.bot?.split("#join=")[1] ?? "";
    await games.join("guest-key", invite, "Bob");
    expect(mutations).toBeGreaterThanOrEqual(2);

    for (let i = 0; i < 10; i++) {
      const actorKey = i % 2 === 0 ? "host-key" : "guest-key";
      const cur = await games.state(actorKey);
      if (!cur || cur.view.status.finished) break;
      g = await games.move(actorKey, {
        matchId: cur.view.matchId,
        seq: cur.streamSeq,
        index: 0,
      });
    }
    expect(g.view.status.finished).toBe(true);
    // First attempt failed transiently; gameplay still succeeded.
    await games.flush();
    expect(recorded.length).toBe(0);

    // Subsequent read retries recording and succeeds once.
    await games.state("host-key");
    await games.flush();
    expect(recorded.length).toBe(1);

    // Reading again does not duplicate the record.
    await games.state("guest-key");
    await games.flush();
    expect(recorded.length).toBe(1);

    const rec = recorded[0];
    expect(rec.matchId).toBe(g.view.matchId);
    expect(rec.rulesetHash).toBe("fake_ruleset_hash_v1");
    expect(rec.plugins).toEqual(["base"]);
    expect(rec.playerCount).toBe(2);
    expect(rec.seatKinds).toEqual({ you: "human", bot: "human" });
    expect(rec.winners).toEqual(["you"]);
    expect(rec.winReason).toBe("score");
    expect(rec.replayBundle.commands.length).toBe(10);
    expect(rec.replayBundle.seed).toBe("00112233445566778899aabbccddeeff");
    // Strictly anonymous: no player display names or session keys leaked.
    const serialized = JSON.stringify(rec);
    expect(serialized).not.toContain("Alice");
    expect(serialized).not.toContain("Bob");
    expect(serialized).not.toContain("host-key");
    expect(serialized).not.toContain("guest-key");
  } finally {
    games.close();
  }
});
