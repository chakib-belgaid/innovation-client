import { Database } from "bun:sqlite";
import { SQL } from "bun";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Action, Extension, GameRules, MatchSummary, Seat } from "../src/model";

export interface ReplayBundle {
  matchId: string;
  rulesetHash: string;
  plugins: string[];
  preset: unknown;
  config: unknown;
  seats: Seat[];
  seed: string;
  version: number;
  status: {
    finished: boolean;
    winners: Seat[];
    reason: string | null;
  };
  finalStateHash: string;
  commands: Array<{
    seq: number;
    commandId: string;
    seat: Seat;
    action: Action;
    answers: unknown[];
    stateHashAfter: string;
  }>;
}

export interface CompletedGameRecord {
  matchId: string;
  rulesetHash: string;
  plugins: string[];
  extensions: Extension[];
  rules: GameRules;
  playerCount: number;
  /** Strictly anonymous seat kinds ("human" | "bot"); excludes display names, cookies, and tokens. */
  seatKinds: Partial<Record<Seat, "human" | "bot">>;
  winners: Seat[];
  winReason: string | null;
  startedAt: number;
  finishedAt: number;
  summary: MatchSummary;
  replayBundle: ReplayBundle;
}

export interface SnapshotEntry {
  name: string;
  payload: Uint8Array<ArrayBuffer>;
  sha256: string;
  rawBytes: number;
}

export interface PersistenceBackend {
  init(): Promise<void>;
  loadSnapshots(
    names: readonly string[],
  ): Promise<Record<string, { payload: Uint8Array<ArrayBuffer>; sha256: string }>>;
  saveSnapshots(entries: readonly SnapshotEntry[]): Promise<void>;
  saveCompletedGame(record: CompletedGameRecord): Promise<void>;
  close(): Promise<void>;
}

const SQLITE_MAGIC = "SQLite format 3\0";

function isSqliteHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < SQLITE_MAGIC.length) return false;
  for (let i = 0; i < SQLITE_MAGIC.length; i++) {
    if (bytes[i] !== SQLITE_MAGIC.charCodeAt(i)) return false;
  }
  return true;
}

function toUint8Array(value: unknown): Uint8Array<ArrayBuffer> {
  if (value instanceof Uint8Array) return Uint8Array.from(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return Uint8Array.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
  }
  if (typeof value === "string" && value.startsWith("\\x")) {
    return Uint8Array.from(Buffer.from(value.slice(2), "hex"));
  }
  throw Error("Snapshot payload is not binary data.");
}

export function resolveCookieName(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const configured = env.COOKIE_NAME?.trim();
  if (!configured) return `innovation_${env.PORT ?? "4173"}`;
  if (!/^[A-Za-z0-9_-]+$/.test(configured)) {
    throw Error("COOKIE_NAME must contain only letters, digits, hyphens, or underscores.");
  }
  return configured;
}

export function resolveDatabaseUrl(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | null {
  const raw = env.DATABASE_URL?.trim() || env.POSTGRES_HOST?.trim() || "";
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw Error("DATABASE_URL must be a valid postgres:// or postgresql:// URL.");
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw Error("DATABASE_URL must use the postgres:// or postgresql:// protocol.");
  }
  return raw;
}

export function createPostgresBackend(databaseUrl: string): PersistenceBackend {
  const sql = new SQL(databaseUrl, {
    max: 3,
    idleTimeout: 30,
    maxLifetime: 300,
    connectionTimeout: 15,
  });

  return {
    async init() {
      await sql`
        CREATE TABLE IF NOT EXISTS innovation_sqlite_snapshots (
          name TEXT PRIMARY KEY,
          payload BYTEA NOT NULL,
          sha256 TEXT NOT NULL,
          raw_bytes INTEGER NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS innovation_completed_games (
          match_id TEXT PRIMARY KEY,
          ruleset_hash TEXT NOT NULL,
          plugins JSONB NOT NULL,
          extensions JSONB NOT NULL,
          rules JSONB NOT NULL,
          player_count INTEGER NOT NULL,
          seat_kinds JSONB NOT NULL,
          winners JSONB NOT NULL,
          win_reason TEXT,
          started_at TIMESTAMPTZ NOT NULL,
          finished_at TIMESTAMPTZ NOT NULL,
          summary JSONB NOT NULL,
          replay_bundle JSONB NOT NULL,
          recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await sql`
        CREATE INDEX IF NOT EXISTS idx_completed_games_ruleset
        ON innovation_completed_games (ruleset_hash)
      `;
      await sql`
        CREATE INDEX IF NOT EXISTS idx_completed_games_finished
        ON innovation_completed_games (finished_at DESC)
      `;
    },

    async loadSnapshots(names) {
      if (!names.length) return {};
      const wanted = new Set(names);
      const rows = await sql<{ name: string; payload: unknown; sha256: string }[]>`
        SELECT name, payload, sha256
        FROM innovation_sqlite_snapshots
      `;
      const out: Record<string, { payload: Uint8Array<ArrayBuffer>; sha256: string }> = {};
      for (const row of rows) {
        if (!wanted.has(row.name)) continue;
        out[row.name] = {
          payload: toUint8Array(row.payload),
          sha256: row.sha256,
        };
      }
      return out;
    },

    async saveSnapshots(entries) {
      if (!entries.length) return;
      await sql.begin(async (tx) => {
        for (const entry of entries) {
          await tx`
            INSERT INTO innovation_sqlite_snapshots (name, payload, sha256, raw_bytes, updated_at)
            VALUES (${entry.name}, ${entry.payload}, ${entry.sha256}, ${entry.rawBytes}, now())
            ON CONFLICT (name) DO UPDATE SET
              payload = EXCLUDED.payload,
              sha256 = EXCLUDED.sha256,
              raw_bytes = EXCLUDED.raw_bytes,
              updated_at = now()
          `;
        }
      });
    },

    async saveCompletedGame(record) {
      const started = new Date(record.startedAt || record.finishedAt);
      const finished = new Date(record.finishedAt);
      await sql`
        INSERT INTO innovation_completed_games (
          match_id,
          ruleset_hash,
          plugins,
          extensions,
          rules,
          player_count,
          seat_kinds,
          winners,
          win_reason,
          started_at,
          finished_at,
          summary,
          replay_bundle
        ) VALUES (
          ${record.matchId},
          ${record.rulesetHash},
          (${JSON.stringify(record.plugins)}::text)::jsonb,
          (${JSON.stringify(record.extensions)}::text)::jsonb,
          (${JSON.stringify(record.rules)}::text)::jsonb,
          ${record.playerCount},
          (${JSON.stringify(record.seatKinds)}::text)::jsonb,
          (${JSON.stringify(record.winners)}::text)::jsonb,
          ${record.winReason},
          ${started},
          ${finished},
          (${JSON.stringify(record.summary)}::text)::jsonb,
          (${JSON.stringify(record.replayBundle)}::text)::jsonb
        )
        ON CONFLICT (match_id) DO NOTHING
      `;
    },

    async close() {
      await sql.close({ timeout: 5 });
    },
  };
}

function readSqliteSnapshot(fullPath: string, dataDir: string): Uint8Array<ArrayBuffer> | null {
  if (!existsSync(fullPath)) return null;
  if (statSync(fullPath).size === 0) return null;

  const tmpPath = join(dataDir, `.snap-${crypto.randomUUID()}.sqlite`);
  const escaped = tmpPath.replaceAll("'", "''");
  const reader = new Database(fullPath);
  try {
    reader.run("PRAGMA busy_timeout = 5000");
    reader.run(`VACUUM INTO '${escaped}'`);
    return Uint8Array.from(readFileSync(tmpPath));
  } finally {
    reader.close();
    rmSync(tmpPath, { force: true });
  }
}

export interface PersistenceOptions {
  dataDir: string;
  files: readonly string[];
  backend: PersistenceBackend;
  debounceMs?: number;
}

export interface Persistence {
  initAndRestore(): Promise<string[]>;
  scheduleSnapshot(): void;
  flushSnapshots(): Promise<boolean>;
  recordCompletedGame(record: CompletedGameRecord): Promise<void>;
  close(): Promise<void>;
}

export function createPersistence({
  dataDir,
  files,
  backend,
  debounceMs = 5000,
}: PersistenceOptions): Persistence {
  const lastHashes = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let flushChain: Promise<boolean> = Promise.resolve(false);
  let closed = false;

  async function initAndRestore(): Promise<string[]> {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    await backend.init();
    const snapshots = await backend.loadSnapshots(files);
    const restored: string[] = [];
    for (const name of files) {
      const snap = snapshots[name];
      if (!snap) continue;
      const raw = Bun.gunzipSync(snap.payload);
      const actualHash = Bun.SHA256.hash(raw, "hex");
      if (actualHash !== snap.sha256) {
        throw Error(
          `Snapshot checksum mismatch for ${name}: expected ${snap.sha256}, got ${actualHash}`,
        );
      }
      if (!isSqliteHeader(raw)) {
        throw Error(`Restored snapshot for ${name} is not a valid SQLite database.`);
      }
      const target = join(dataDir, name);
      const tmp = join(dataDir, `.restore-${crypto.randomUUID()}.sqlite`);
      writeFileSync(tmp, raw, { mode: 0o600 });
      try {
        renameSync(tmp, target);
      } catch (err) {
        rmSync(tmp, { force: true });
        throw err;
      }
      rmSync(`${target}-wal`, { force: true });
      rmSync(`${target}-shm`, { force: true });
      lastHashes.set(name, actualHash);
      restored.push(name);
    }
    return restored;
  }

  async function runFlush(): Promise<boolean> {
    const entries: SnapshotEntry[] = [];
    for (const name of files) {
      const fullPath = join(dataDir, name);
      const raw = readSqliteSnapshot(fullPath, dataDir);
      if (!raw) continue;
      const sha256 = Bun.SHA256.hash(raw, "hex");
      if (lastHashes.get(name) === sha256) continue;
      entries.push({
        name,
        payload: Bun.gzipSync(raw),
        sha256,
        rawBytes: raw.byteLength,
      });
    }
    if (!entries.length) return false;
    await backend.saveSnapshots(entries);
    for (const entry of entries) lastHashes.set(entry.name, entry.sha256);
    return true;
  }

  function flushSnapshots(): Promise<boolean> {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const next = flushChain.then(
      () => runFlush(),
      () => runFlush(),
    );
    flushChain = next.catch(() => false);
    return next;
  }

  function scheduleSnapshot(): void {
    if (closed) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void flushSnapshots().catch((err) => {
        console.warn("SQLite snapshot sync failed:", err instanceof Error ? err.message : String(err));
      });
    }, debounceMs);
    if (typeof timer.unref === "function") timer.unref();
  }

  async function recordCompletedGame(record: CompletedGameRecord): Promise<void> {
    await backend.saveCompletedGame(record);
  }

  async function close(): Promise<void> {
    closed = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    await flushChain;
    await backend.close();
  }

  return {
    initAndRestore,
    scheduleSnapshot,
    flushSnapshots,
    recordCompletedGame,
    close,
  };
}
