import { Database } from "bun:sqlite";
import { timingSafeEqual } from "node:crypto";
import {
  type Action,
  type AdminTable,
  actingSeat,
  bonusPoints,
  type Catalog,
  type ChoiceOutcome,
  type Extension,
  extensions,
  type Game,
  type GameRules,
  type MatchSummary,
  needsBot,
  type Pile,
  type Play,
  type Player,
  parsePrompt,
  pile,
  playerName,
  promptName,
  type Replay,
  ruleLimits,
  type Seat,
  type SeatActionCounts,
  type SeatSummary,
  type SetId,
  type Snapshot,
  seatOrder,
  yourPoints,
} from "../src/model";
import { type BotChooser, choose } from "./bot";
import type { CompletedGameRecord, ReplayBundle } from "./persist";
import { createPushService, type PushServiceOptions } from "./push";

interface MatchRow {
  matchId: string;
  tokens: string;
  history: string;
  extensions: string;
  closed: number;
  moves: number;
  startedAt: number;
  finishedAt: number | null;
  stats: string;
  rules: string;
  /** Token of the link that lets anyone watch this table without a seat. */
  watch: string | null;
  /** When the last move was made. */
  lastMoveAt: number | null;
  /** The winners and the reason the game ended, as JSON, once it is over. */
  outcome: string | null;
}
type StoredSeatScore = {
  points: number;
  scoreCards: number;
  bonusPoints: number;
};
type StoredStats = {
  actions?: Partial<Record<Seat, SeatActionCounts>>;
  scores?: Partial<Record<Seat, StoredSeatScore>>;
  finalized?: boolean;
  recorded?: boolean;
};

function emptyActionCounts(): SeatActionCounts {
  return { draws: 0, melds: 0, dogmas: 0, achieves: 0, showcases: 0, decrees: 0 };
}
function parseStats(raw: string | null | undefined): StoredStats {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as StoredStats) : {};
  } catch {
    return {};
  }
}
function parseHistory(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((line): line is string => typeof line === "string")
      : [];
  } catch {
    return [];
  }
}
const legacySeatByName: Record<string, Seat> = {
  You: "you",
  Atlas: "bot",
  Sage: "bot2",
  Iris: "bot3",
};
function backfillActionsFromHistory(history: string[]): Partial<Record<Seat, SeatActionCounts>> {
  const actions: Partial<Record<Seat, SeatActionCounts>> = {};
  for (const line of history) {
    let seat: Seat | null = null;
    let rest = "";
    const canonical = /^@(you|bot2|bot3|bot)\s+(.+)$/.exec(line);
    if (canonical) {
      seat = canonical[1] as Seat;
      rest = canonical[2];
    } else {
      const legacy = /^(You|Atlas|Sage|Iris)\s+(.+)$/.exec(line);
      if (legacy) {
        seat = legacySeatByName[legacy[1]] ?? null;
        rest = legacy[2];
      }
    }
    if (!seat) continue;
    let key: keyof SeatActionCounts | null = null;
    if (rest.startsWith("drew ")) key = "draws";
    else if (rest.startsWith("melded ")) key = "melds";
    else if (rest.startsWith("activated ")) key = "dogmas";
    else if (rest.startsWith("claimed ")) key = "achieves";
    else if (rest.startsWith("showcased ") || rest.startsWith("resolved Showcase")) key = "showcases";
    else if ((rest.startsWith("issued ") || rest.startsWith("returned ")) && rest.includes("Decree")) {
      key = "decrees";
    }
    if (!key) continue;
    const current = actions[seat] ?? emptyActionCounts();
    current[key] += 1;
    actions[seat] = current;
  }
  return actions;
}
function ensureActionCounts(
  stats: StoredStats,
  history: string[] | string | null | undefined,
): StoredStats {
  if (stats.actions !== undefined) return stats;
  const lines = Array.isArray(history) ? history : parseHistory(history);
  return {
    ...stats,
    actions: backfillActionsFromHistory(lines),
  };
}
function incrementAction(stats: StoredStats, seat: Seat, action: Action): StoredStats {
  const key =
    action.type === "draw"
      ? "draws"
      : action.type === "meld"
        ? "melds"
        : action.type === "dogma"
          ? "dogmas"
          : action.type === "achieve"
            ? "achieves"
            : action.type === "showcase"
              ? "showcases"
              : action.type === "decree"
                ? "decrees"
                : null;
  if (!key) return stats;
  const current = { ...emptyActionCounts(), ...stats.actions?.[seat] };
  current[key] += 1;
  return {
    ...stats,
    actions: { ...stats.actions, [seat]: current },
  };
}
function buildSummary(
  match: MatchRow,
  seats: Seat[],
  stats: StoredStats,
  finishedAt: number,
): MatchSummary {
  const seatSummaries: Partial<Record<Seat, SeatSummary>> = {};
  for (const seat of seats) {
    const actions = { ...emptyActionCounts(), ...stats.actions?.[seat] };
    const score = stats.scores?.[seat];
    seatSummaries[seat] = score
      ? {
          points: score.points,
          scoreCards: score.scoreCards,
          bonusPoints: score.bonusPoints,
          actions,
        }
      : { actions };
  }
  return {
    startedAt: match.startedAt || 0,
    finishedAt,
    seats: seatSummaries,
  };
}
interface SeatRow {
  matchId: string;
  seat: Seat;
  kind: "human" | "bot";
  owner: string | null;
  invite: string | null;
  name: string | null;
}
interface PlayerRow {
  key: string;
  matchId: string;
  seat: Seat;
}
export class Problem extends Error {
  constructor(
    message: string,
    readonly status = 409,
    readonly code?: string,
  ) {
    super(message);
  }
}

// History is stored with seat references so every player reads it from their own seat.
function describe(action: Action, view: Snapshot["view"], catalog: Catalog, seat = view.viewer) {
  const name = `@${seat}`;
  switch (action.type) {
    case "initial_meld":
      return `${name} chose an opening card.`;
    case "draw":
      return `${name} drew a card.`;
    case "achieve":
      return action.fromBoardColor
        ? `${name} claimed ${action.fromBoardColor} top card (Age ${action.age}).`
        : `${name} claimed Age ${action.age}.`;
    case "dogma": {
      const target =
        action.boardOwner && action.boardOwner !== seat ? ` on @${action.boardOwner}’s board` : "";
      const mod = [
        action.parley ? "Parley" : "",
        action.endorseCityColor ? "Endorse" : "",
        action.auspice ? "Auspice" : "",
      ]
        .filter(Boolean)
        .join(" + ");
      return `${name} activated ${catalog.cards[action.card].name}${target}${mod ? ` with ${mod}` : ""}.`;
    }
    case "showcase": {
      const card = pile(view, "display", seat).cards?.[0];
      return card
        ? `${name} showcased ${catalog.cards[card].name}${action.dogma ? " and activated its dogma" : ""}.`
        : `${name} resolved Showcase.`;
    }
    case "decree": {
      const decree = catalog.decrees?.[action.decreeId]?.name ?? promptName(action.decreeId);
      const holder = view.store.decrees?.[action.decreeId];
      return holder && holder !== seat
        ? `${name} returned ${decree} Decree.`
        : `${name} issued ${decree} Decree.`;
    }
    case "meld":
      return `${name} melded ${catalog.cards[action.card].name}.`;
    case "answer":
      return null;
  }
}

export function selectExtensions(input: unknown): Extension[] {
  if (
    !Array.isArray(input) ||
    new Set(input).size !== input.length ||
    input.some((id) => !extensions.includes(id))
  ) {
    throw new Problem("Choose each available extension at most once.", 400);
  }
  return extensions.filter((id) => input.includes(id));
}

export function selectedSeats(count: unknown): Seat[] {
  if (typeof count !== "number" || !Number.isInteger(count) || count < 2 || count > seatOrder.length)
    throw new Problem("Choose 2, 3 or 4 players.", 400);
  return seatOrder.slice(0, count);
}

export function selectedFriends(count: unknown, seats: number): number {
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0 || count >= seats)
    throw new Problem("Invite up to one friend for each seat other than yours.", 400);
  return count;
}

const reserved = new Set(["you", ...Object.values(playerName).map((n) => n.toLowerCase())]);
/** Display names are shown to every player at the table, so keep them short and plain. */
/** On autopilot a bot plays the host's seat too, so the host only watches. Friends cannot join. */
export function selectedAutoplay(input: unknown, friends: number): boolean {
  if (input === undefined || input === null || input === false) return false;
  if (input !== true) throw new Problem("Invalid game options.", 400);
  if (friends) throw new Problem("An all-bot game has no seats for friends.", 400);
  return true;
}

/** Checks the rules a host changed. Missing keys keep the ruleset's defaults. */
export function selectedRules(input: unknown): GameRules {
  if (input === undefined || input === null) return {};
  if (typeof input !== "object" || Array.isArray(input)) throw new Problem("Invalid game rules.", 400);
  const given = input as Record<string, unknown>;
  if (Object.keys(given).some((k) => !(k in ruleLimits))) throw new Problem("Invalid game rules.", 400);
  const rules: GameRules = {};
  for (const key of Object.keys(ruleLimits) as (keyof GameRules)[]) {
    const value = given[key];
    if (value === undefined || value === null) continue;
    const { min, max } = ruleLimits[key];
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max)
      throw new Problem(
        key === "achievements"
          ? `Choose between ${min} and ${max} achievements to win.`
          : `Choose a highest age between ${min} and ${max}.`,
        400,
      );
    rules[key] = value;
  }
  return rules;
}

/**
 * Engine config overrides. Only changed rules are sent. Expansions normally add to the
 * achievement target, so a chosen target zeroes their additions and is the final number.
 */
export function rulesConfig(rules: GameRules, players: number, enabled: readonly Extension[] = []) {
  const config: Record<string, Record<string, unknown>> = {};
  const base: Record<string, unknown> = {};
  if (rules.maxAge !== undefined) base.ages = { max: rules.maxAge };
  if (rules.achievements !== undefined) {
    base.achievements = { targetByPlayerCount: { [String(players)]: rules.achievements } };
    for (const id of enabled) config[id] = { achievementTargetDelta: 0 };
  }
  if (Object.keys(base).length) config.base = base;
  return Object.keys(config).length ? { config: { config } } : {};
}

function parseRules(raw: string | null | undefined): GameRules {
  try {
    return selectedRules(JSON.parse(raw || "{}"));
  } catch {
    return {};
  }
}

export function cleanName(input: unknown): string {
  const name = typeof input === "string" ? input.normalize("NFC").replace(/\s+/g, " ").trim() : "";
  if (!name || [...name].length > 20 || /[\p{Cc}\p{Cf}@]/u.test(name))
    throw new Problem("Enter a name of up to 20 characters.", 400);
  if (reserved.has(name.toLowerCase()) || /^friend \d$/i.test(name))
    throw new Problem(`“${name}” is reserved. Choose another name.`, 400);
  return name;
}

export function inviteToken(input: unknown): string {
  if (typeof input !== "string" || !/^[a-f0-9]{64}$/.test(input))
    throw new Problem("This invite link is not valid. Ask the host to send it again.", 400);
  return input;
}

export function watchToken(input: unknown): string {
  if (typeof input !== "string" || !/^[a-f0-9]{64}$/.test(input))
    throw new Problem("This spectator link is not valid. Ask the host to send it again.", 400);
  return input;
}

function randomToken() {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
}

export function matches(
  url: string,
  dbPath: string,
  catalog: Catalog,
  options: {
    publicUrl?: string;
    adminToken?: string;
    onMutate?: () => void;
    onFinished?: (record: CompletedGameRecord) => Promise<void> | void;
    push?: Omit<PushServiceOptions, "publicUrl" | "onMutate">;
    bot?: { choose: BotChooser; clearMatch?: (matchId: string) => void };
  } = {},
) {
  const chooseBot: BotChooser = options.bot?.choose ?? ((s, c) => choose(s, c));
  const db = new Database(dbPath, { create: true });
  const pushService = createPushService(db, {
    publicUrl: options.publicUrl,
    onMutate: options.onMutate,
    ...options.push,
  });
  const table = (name: string) =>
    !!db.query("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name);
  const fresh = !table("matches");
  db.run(
    "CREATE TABLE IF NOT EXISTS matches (matchId TEXT PRIMARY KEY, tokens TEXT NOT NULL, history TEXT NOT NULL DEFAULT '[]', extensions TEXT NOT NULL DEFAULT '[]', closed INTEGER NOT NULL DEFAULT 0, moves INTEGER NOT NULL DEFAULT 0, startedAt INTEGER NOT NULL DEFAULT 0, finishedAt INTEGER, stats TEXT NOT NULL DEFAULT '{}', rules TEXT NOT NULL DEFAULT '{}')",
  );
  const hasMatchCol = (name: string) =>
    !!db.query("SELECT name FROM pragma_table_info('matches') WHERE name=?").get(name);
  if (!hasMatchCol("moves")) db.run("ALTER TABLE matches ADD COLUMN moves INTEGER NOT NULL DEFAULT 0");
  if (!hasMatchCol("startedAt"))
    db.run("ALTER TABLE matches ADD COLUMN startedAt INTEGER NOT NULL DEFAULT 0");
  if (!hasMatchCol("finishedAt")) db.run("ALTER TABLE matches ADD COLUMN finishedAt INTEGER");
  if (!hasMatchCol("rules")) db.run("ALTER TABLE matches ADD COLUMN rules TEXT NOT NULL DEFAULT '{}'");
  if (!hasMatchCol("watch")) db.run("ALTER TABLE matches ADD COLUMN watch TEXT");
  db.run("CREATE UNIQUE INDEX IF NOT EXISTS matches_watch ON matches (watch)");
  // Spectators watch one table without a seat. A browser either plays at a table or watches one.
  db.run("CREATE TABLE IF NOT EXISTS watchers (key TEXT PRIMARY KEY, matchId TEXT NOT NULL)");
  if (!hasMatchCol("lastMoveAt")) db.run("ALTER TABLE matches ADD COLUMN lastMoveAt INTEGER");
  if (!hasMatchCol("outcome")) db.run("ALTER TABLE matches ADD COLUMN outcome TEXT");
  // Browsers signed in as admin, with the hash of the token they used: a new token signs them out.
  db.run("CREATE TABLE IF NOT EXISTS admins (key TEXT PRIMARY KEY, token TEXT NOT NULL)");
  if (!hasMatchCol("stats")) {
    db.run("ALTER TABLE matches ADD COLUMN stats TEXT NOT NULL DEFAULT '{}'");
    const existing = db
      .query<{ matchId: string; history: string }, []>("SELECT matchId, history FROM matches")
      .all();
    db.transaction(() => {
      for (const row of existing) {
        const backfilled: StoredStats = {
          actions: backfillActionsFromHistory(parseHistory(row.history)),
        };
        db.run("UPDATE matches SET stats=? WHERE matchId=?", [JSON.stringify(backfilled), row.matchId]);
      }
    })();
  }
  db.run(
    "CREATE TABLE IF NOT EXISTS seats (matchId TEXT NOT NULL, seat TEXT NOT NULL, kind TEXT NOT NULL, owner TEXT, invite TEXT UNIQUE, name TEXT, PRIMARY KEY (matchId, seat))",
  );
  db.run(
    "CREATE TABLE IF NOT EXISTS players (key TEXT PRIMARY KEY, matchId TEXT NOT NULL, seat TEXT NOT NULL)",
  );
  // Single-player saves from earlier versions keep working: the human was seat "you", the rest bots.
  if (fresh && table("games")) {
    const column = (name: string) =>
      !!db.query("SELECT name FROM pragma_table_info('games') WHERE name=?").get(name);
    const rows = db
      .query<Record<string, string>, []>(
        `SELECT key, matchId, you, bot, history, ${column("extensions") ? "extensions" : "'[]' AS extensions"}, ${column("extraTokens") ? "extraTokens" : "'{}' AS extraTokens"} FROM games`,
      )
      .all();
    db.transaction(() => {
      for (const row of rows) {
        const tokens = { you: row.you, bot: row.bot, ...JSON.parse(row.extraTokens) };
        const stats: StoredStats = {
          actions: backfillActionsFromHistory(parseHistory(row.history)),
        };
        db.run(
          "INSERT OR IGNORE INTO matches (matchId,tokens,history,extensions,stats) VALUES (?,?,?,?,?)",
          [row.matchId, JSON.stringify(tokens), row.history, row.extensions, JSON.stringify(stats)],
        );
        for (const seat of seatOrder.filter((s) => tokens[s]))
          db.run("INSERT OR IGNORE INTO seats (matchId,seat,kind,owner) VALUES (?,?,?,?)", [
            row.matchId,
            seat,
            seat === "you" ? "human" : "bot",
            seat === "you" ? row.key : null,
          ]);
        db.run("INSERT OR IGNORE INTO players (key,matchId,seat) VALUES (?,?,?)", [
          row.key,
          row.matchId,
          "you",
        ]);
      }
    })();
  }
  const findPlayer = db.query<PlayerRow, [string]>("SELECT * FROM players WHERE key=?");
  const findMatch = db.query<MatchRow, [string]>("SELECT * FROM matches WHERE matchId=?");
  const seatsOf = db.query<SeatRow, [string]>("SELECT * FROM seats WHERE matchId=?");
  const byInvite = db.query<SeatRow, [string]>("SELECT * FROM seats WHERE invite=?");
  const findWatcher = db.query<{ key: string; matchId: string }, [string]>(
    "SELECT * FROM watchers WHERE key=?",
  );
  const byWatch = db.query<MatchRow, [string]>("SELECT * FROM matches WHERE watch=?");
  const watcherCount = db.query<{ n: number }, [string]>(
    "SELECT COUNT(*) AS n FROM watchers WHERE matchId=?",
  );

  // Every browser at a table listens for changes, then fetches its own projection.
  const listeners = new Map<string, Set<() => void>>();
  function notify(matchId: string) {
    for (const listener of listeners.get(matchId) ?? []) listener();
  }
  function watch(key: string, listener: () => void) {
    const matchId = findPlayer.get(key)?.matchId ?? findWatcher.get(key)?.matchId;
    return matchId ? listen(matchId, listener) : () => {};
  }
  function listen(matchId: string, listener: () => void) {
    const set = listeners.get(matchId) ?? new Set();
    listeners.set(matchId, set.add(listener));
    return () => {
      set.delete(listener);
      if (!set.size && listeners.get(matchId) === set) listeners.delete(matchId);
    };
  }
  // Moves on one match run one at a time, so two browsers cannot advance the same bot twice.
  const queues = new Map<string, Promise<unknown>>();
  const lastChoices = new Map<string, ChoiceOutcome>();
  function serial<T>(matchId: string, task: () => Promise<T>): Promise<T> {
    const run = (queues.get(matchId) ?? Promise.resolve()).then(task, task);
    const tail = run.catch(() => undefined);
    queues.set(matchId, tail);
    void tail.then(() => queues.get(matchId) === tail && queues.delete(matchId));
    return run;
  }

  async function engine<T>(path: string, token?: string, body?: unknown): Promise<T> {
    const response = await fetch(`${url}/matches${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    });
    const result = await response.json();
    if (!response.ok) {
      const code = typeof result?.error?.code === "string" ? result.error.code : undefined;
      throw new Problem(
        `Engine rejected the request (${code ?? response.status}).`,
        response.status,
        code,
      );
    }
    return result as T;
  }

  // Deduplicates post-game score finalization independently of serial() to avoid re-entrant deadlocks.
  const finalizing = new Map<string, Promise<MatchSummary>>();
  const recording = new Map<string, Promise<void>>();
  let dbClosed = false;

  function maybeRecordCompleted(
    matchId: string,
    knownSeat: Seat,
    knownSnapshot: Snapshot,
    summary: MatchSummary,
  ) {
    if (!options.onFinished || dbClosed || recording.has(matchId)) return;
    const current = findMatch.get(matchId);
    if (!current) return;
    const stats = parseStats(current.stats);
    if (stats.recorded) return;
    const tokens = JSON.parse(current.tokens) as Partial<Record<Seat, string>>;
    const token = tokens[knownSeat] ?? tokens.you;
    if (!token) return;
    const seatRows = seatsOf.all(matchId);
    const seatKinds: Partial<Record<Seat, "human" | "bot">> = {};
    for (const row of seatRows) {
      seatKinds[row.seat] = row.kind === "bot" ? "bot" : "human";
    }
    const extensionsList = JSON.parse(current.extensions) as Extension[];
    const rules = parseRules(current.rules);
    const startedAt = current.startedAt || 0;
    const finishedAt =
      current.finishedAt && current.finishedAt > 0 ? current.finishedAt : summary.finishedAt;

    const task = (async () => {
      try {
        const replayBundle = await engine<ReplayBundle>(`/${matchId}/replay`, token);
        const record: CompletedGameRecord = {
          matchId,
          rulesetHash: replayBundle.rulesetHash,
          plugins: replayBundle.plugins,
          extensions: extensionsList,
          rules,
          playerCount: knownSnapshot.view.seats.length,
          seatKinds,
          winners: knownSnapshot.view.status.winners,
          winReason: knownSnapshot.view.status.reason,
          startedAt,
          finishedAt,
          summary,
          replayBundle,
        };
        await options.onFinished?.(record);
        if (!dbClosed) {
          const latest = findMatch.get(matchId);
          if (latest) {
            const latestStats = parseStats(latest.stats);
            if (!latestStats.recorded) {
              db.run("UPDATE matches SET stats=? WHERE matchId=?", [
                JSON.stringify({ ...latestStats, recorded: true }),
                matchId,
              ]);
              options.onMutate?.();
            }
          }
        }
      } catch (err) {
        console.warn(
          `Failed to record completed game ${matchId}:`,
          err instanceof Error ? err.message : String(err),
        );
      }
    })();
    recording.set(matchId, task);
    void task.finally(() => {
      if (recording.get(matchId) === task) recording.delete(matchId);
    });
  }

  function finalizeSummary(
    match: MatchRow,
    knownSeat: Seat,
    knownSnapshot: Snapshot,
  ): Promise<MatchSummary> | undefined {
    if (!knownSnapshot.view.status.finished) return undefined;
    const inflight = finalizing.get(match.matchId);
    if (inflight) return inflight;
    const run = (async () => {
      const { winners, reason } = knownSnapshot.view.status;
      const outcomeChange = db.run("UPDATE matches SET outcome=? WHERE matchId=? AND outcome IS NULL", [
        JSON.stringify({ winners, reason }),
        match.matchId,
      ]);
      const current = findMatch.get(match.matchId) ?? match;
      const rawStats = parseStats(current.stats);
      const stats = ensureActionCounts(rawStats, current.history);
      const backfilled = rawStats.actions === undefined;
      const finishedAt = current.finishedAt && current.finishedAt > 0 ? current.finishedAt : Date.now();
      let mutated = outcomeChange.changes > 0;
      if (!current.finishedAt) {
        db.run("UPDATE matches SET finishedAt=? WHERE matchId=? AND finishedAt IS NULL", [
          finishedAt,
          current.matchId,
        ]);
        mutated = true;
      }
      if (stats.finalized) {
        if (backfilled) {
          db.run("UPDATE matches SET stats=? WHERE matchId=?", [JSON.stringify(stats), current.matchId]);
          mutated = true;
        }
        if (mutated) options.onMutate?.();
        const summary = buildSummary(current, knownSnapshot.view.seats, stats, finishedAt);
        if (!stats.recorded) maybeRecordCompleted(current.matchId, knownSeat, knownSnapshot, summary);
        return summary;
      }
      const tokens = JSON.parse(current.tokens) as Partial<Record<Seat, string>>;
      const scores: Partial<Record<Seat, StoredSeatScore>> = { ...stats.scores };
      let allSucceeded = true;
      for (const seat of knownSnapshot.view.seats) {
        let seatSnapshot: Snapshot | null = null;
        if (seat === knownSeat) {
          seatSnapshot = knownSnapshot;
        } else {
          const seatToken = tokens[seat];
          if (!seatToken) {
            allSucceeded = false;
            continue;
          }
          try {
            seatSnapshot = await engine<Snapshot>(`/${current.matchId}`, seatToken);
          } catch {
            allSucceeded = false;
            continue;
          }
        }
        if (!seatSnapshot.view.status.finished) {
          allSucceeded = false;
          continue;
        }
        scores[seat] = {
          points: yourPoints(seatSnapshot.view, catalog),
          scoreCards: pile(seatSnapshot.view, "score", seat).count,
          bonusPoints: bonusPoints(seatSnapshot.view, seat, catalog),
        };
      }
      const latest = findMatch.get(current.matchId) ?? current;
      const latestStats = ensureActionCounts(parseStats(latest.stats), latest.history);
      const resolvedFinishedAt =
        latest.finishedAt && latest.finishedAt > 0 ? latest.finishedAt : finishedAt;
      if (allSucceeded) {
        const nextStats: StoredStats = {
          ...latestStats,
          scores: { ...latestStats.scores, ...scores },
          finalized: true,
        };
        db.run("UPDATE matches SET stats=?, finishedAt=COALESCE(finishedAt, ?) WHERE matchId=?", [
          JSON.stringify(nextStats),
          resolvedFinishedAt,
          current.matchId,
        ]);
        options.onMutate?.();
        const summary = buildSummary(latest, knownSnapshot.view.seats, nextStats, resolvedFinishedAt);
        maybeRecordCompleted(current.matchId, knownSeat, knownSnapshot, summary);
        return summary;
      }
      if (mutated) options.onMutate?.();
      return buildSummary(
        latest,
        knownSnapshot.view.seats,
        { ...latestStats, scores: { ...latestStats.scores, ...scores } },
        resolvedFinishedAt,
      );
    })();
    finalizing.set(match.matchId, run);
    void run.finally(() => {
      if (finalizing.get(match.matchId) === run) finalizing.delete(match.matchId);
    });
    return run;
  }

  /** A spectator (no viewer) sees no "You": the host's seat goes by the host's name. */
  function display(row: SeatRow, viewer: Seat | null): Player {
    const kind = row.kind === "bot" ? "bot" : row.owner ? "human" : "open";
    if (row.seat === viewer) return { name: "You", kind };
    if (row.seat === "you") return { name: kind === "bot" ? "Host’s bot" : (row.name ?? "Host"), kind };
    if (kind === "bot") return { name: playerName[row.seat], kind };
    return { name: row.name ?? `Friend ${seatOrder.indexOf(row.seat)}`, kind };
  }
  /** Replaces the seat references in a history line with names from the viewer's seat. */
  function named(line: string, players: Partial<Record<Seat, Player>>, viewer: Seat | null) {
    return line
      .replace(/@(you|bot2|bot3|bot)’s\b/g, (ref, seat: Seat) =>
        seat === viewer ? "your" : `${players[seat]?.name ?? ref}’s`,
      )
      .replace(/@(you|bot2|bot3|bot)\b/g, (ref, seat: Seat) => players[seat]?.name ?? ref);
  }
  /** The host's spectator link, made the first time the host's table is read. */
  function watchLink(match: MatchRow) {
    let token = match.watch;
    if (!token) {
      token = randomToken();
      db.run("UPDATE matches SET watch=? WHERE matchId=? AND watch IS NULL", [token, match.matchId]);
      token = findMatch.get(match.matchId)?.watch ?? token;
      options.onMutate?.();
    }
    return `${options.publicUrl ?? ""}/#watch=${token}`;
  }

  /**
   * Adds names, history and links to an engine snapshot. A null viewer is a spectator: the
   * snapshot is the public one, laid out from the host's seat, and nothing in it can be played.
   */
  function decorate(
    snapshot: Snapshot,
    viewer: Seat | null,
    match: MatchRow,
    summary?: MatchSummary,
  ): Game {
    const rows = seatsOf.all(match.matchId);
    const players = Object.fromEntries(rows.map((row) => [row.seat, display(row, viewer)]));
    const history = (JSON.parse(match.history) as string[]).map((line) => named(line, players, viewer));
    // On autopilot the viewer's own seat is a bot: this browser watches and advances it like any other.
    const watching = viewer === null || players[viewer]?.kind === "bot";
    const game: Game = {
      ...snapshot,
      ...(watching ? { legalActions: [], resolution: null } : {}),
      // A spectator has no seat stream, so its sequence is the table's move count.
      ...(viewer === null
        ? {
            view: { ...snapshot.view, viewer: snapshot.view.seats[0] },
            streamSeq: match.moves,
            spectator: true as const,
          }
        : {}),
      history,
      extensions: JSON.parse(match.extensions),
      players,
      moves: match.moves,
      ...(snapshot.view.status.finished && summary ? { summary } : {}),
    };
    const rules = parseRules(match.rules);
    if (Object.keys(rules).length) game.rules = rules;
    const lastChoice = lastChoices.get(match.matchId);
    if (lastChoice && lastChoice.moves === match.moves) game.lastChoice = lastChoice;
    const open = rows.filter((row) => row.kind === "human" && !row.owner && row.invite);
    if (viewer === "you" && open.length)
      game.invites = Object.fromEntries(
        open.map((row) => [row.seat, `${options.publicUrl ?? ""}/#join=${row.invite}`]),
      );
    if (viewer === "you" && !snapshot.view.status.finished) game.watchLink = watchLink(match);
    return game;
  }

  const publicBackZones = new Set(["hand", "score", "forecast", "safe"]);
  type BackMeta = { age: number; set: SetId };
  const backsCache = new Map<string, Map<string, BackMeta[]>>();
  const hasCatalogCards = Object.keys(catalog.cards ?? {}).length > 0;

  function clearMatchBacks(matchId: string) {
    const prefix = `${matchId}:`;
    for (const k of backsCache.keys()) {
      if (k.startsWith(prefix)) backsCache.delete(k);
    }
  }

  function extractSeatBacks(seatSnap: Snapshot, seat: Seat): Map<string, BackMeta[]> {
    const byZone = new Map<string, BackMeta[]>();
    for (const p of seatSnap.view.piles) {
      if (p.seat !== seat || !publicBackZones.has(p.zone) || p.count <= 0) continue;
      if (p.backs && p.backs.length === p.count) {
        byZone.set(
          p.zone,
          [...p.backs].sort((a, b) => a.age - b.age || a.set.localeCompare(b.set)),
        );
      } else if (p.cards && p.cards.length === p.count) {
        const mapped: BackMeta[] = [];
        let allResolved = true;
        for (const id of p.cards) {
          const card = catalog.cards[id];
          if (!card) {
            allResolved = false;
            break;
          }
          mapped.push({ age: card.age ?? card.value, set: card.set ?? "base" });
        }
        if (allResolved) {
          mapped.sort((a, b) => a.age - b.age || a.set.localeCompare(b.set));
          byZone.set(p.zone, mapped);
        }
      }
    }
    return byZone;
  }

  /**
   * Populates public card-back metadata ({ age, set }) on hidden seat piles (hand, score,
   * forecast, safe) whenever the engine omits `backs`, without ever leaking card identities or order.
   */
  async function enrichPublicBacks(match: MatchRow, snapshot: Snapshot): Promise<Snapshot> {
    if (!hasCatalogCards) return snapshot;
    const neededSeats = new Set<Seat>();
    for (const p of snapshot.view.piles) {
      if (
        p.seat &&
        publicBackZones.has(p.zone) &&
        p.count > 0 &&
        !p.cards?.length &&
        (!p.backs || p.backs.length !== p.count)
      ) {
        neededSeats.add(p.seat);
      }
    }
    if (!neededSeats.size) return snapshot;

    const tokens = JSON.parse(match.tokens) as Partial<Record<Seat, string>>;
    const resolvedBySeat = new Map<Seat, Map<string, BackMeta[]>>();
    await Promise.all(
      [...neededSeats].map(async (seat) => {
        const cacheKey = `${match.matchId}:${snapshot.version}:${seat}`;
        const cached = backsCache.get(cacheKey);
        if (cached) {
          resolvedBySeat.set(seat, cached);
          return;
        }
        const seatToken = tokens[seat];
        if (!seatToken) return;
        try {
          const seatSnap = await engine<Snapshot>(`/${match.matchId}`, seatToken);
          const byZone = extractSeatBacks(seatSnap, seat);
          if (backsCache.size >= 240) {
            const oldest = backsCache.keys().next().value;
            if (oldest) backsCache.delete(oldest);
          }
          backsCache.set(cacheKey, byZone);
          resolvedBySeat.set(seat, byZone);
        } catch {
          /* Ignore transient read failures; next read will retry cleanly. */
        }
      }),
    );

    if (!resolvedBySeat.size) return snapshot;
    let changed = false;
    const piles = snapshot.view.piles.map((p) => {
      if (
        !p.seat ||
        !publicBackZones.has(p.zone) ||
        p.count <= 0 ||
        p.cards?.length ||
        (p.backs && p.backs.length === p.count)
      ) {
        return p;
      }
      const backs = resolvedBySeat.get(p.seat)?.get(p.zone);
      if (!backs || backs.length !== p.count) return p;
      changed = true;
      return { ...p, backs };
    });
    return changed ? { ...snapshot, view: { ...snapshot.view, piles } } : snapshot;
  }

  /** A host who moves on closes a table shared with friends. A friend who leaves hands the seat to a bot. */
  function leave(key: string) {
    db.run("DELETE FROM watchers WHERE key=?", [key]);
    const player = findPlayer.get(key);
    if (!player) return;
    if (player.seat === "you") {
      // Spectators also lose a table the host leaves, so they are told it closed.
      const shared =
        seatsOf.all(player.matchId).some((s) => s.seat !== "you" && s.kind === "human") ||
        (watcherCount.get(player.matchId)?.n ?? 0) > 0;
      if (shared) db.run("UPDATE matches SET closed=1 WHERE matchId=?", [player.matchId]);
      lastChoices.delete(player.matchId);
      clearMatchBacks(player.matchId);
    } else {
      db.run("UPDATE seats SET kind='bot', owner=NULL WHERE matchId=? AND seat=? AND owner=?", [
        player.matchId,
        player.seat,
        key,
      ]);
    }
    db.run("DELETE FROM players WHERE key=?", [key]);
    notify(player.matchId);
  }

  async function start(
    key: string,
    selection: unknown = [],
    count: unknown = 2,
    invited: unknown = 0,
    host?: unknown,
    changes?: unknown,
    autoplay?: unknown,
  ) {
    const seats = selectedSeats(count);
    const friends = selectedFriends(invited, seats.length);
    const watch = selectedAutoplay(autoplay, friends);
    const name = friends ? cleanName(host) : null;
    const enabled = selectExtensions(selection);
    const rules = selectedRules(changes);
    if (enabled.some((id) => !catalog.sets[id]?.available))
      throw new Problem("Choose extensions that are installed on this table.", 400);
    const { matchId, joinCodes } = await engine<{ matchId: string; joinCodes: Record<Seat, string> }>(
      "",
      undefined,
      {
        seats,
        plugins: ["base", ...enabled],
        ...(enabled.length > 1 ? { preset: "official" } : {}),
        ...rulesConfig(rules, seats.length, enabled),
      },
    );
    const tokens: Partial<Record<Seat, string>> = {};
    for (const seat of seats)
      tokens[seat] = (
        await engine<{ token: string }>(`/${matchId}/join`, undefined, { joinCode: joinCodes[seat] })
      ).token;
    db.transaction(() => {
      leave(key);
      db.run(
        "INSERT INTO matches (matchId,tokens,extensions,startedAt,stats,rules) VALUES (?,?,?,?,?,?)",
        [
          matchId,
          JSON.stringify(tokens),
          JSON.stringify(enabled),
          Date.now(),
          JSON.stringify({ actions: {} }),
          JSON.stringify(rules),
        ],
      );
      seats.forEach((seat, i) => {
        const friend = i > 0 && i <= friends;
        db.run("INSERT INTO seats (matchId,seat,kind,owner,invite,name) VALUES (?,?,?,?,?,?)", [
          matchId,
          seat,
          (i === 0 && !watch) || friend ? "human" : "bot",
          i === 0 ? key : null,
          friend ? randomToken() : null,
          i === 0 ? name : null,
        ]);
      });
      db.run("INSERT INTO players (key,matchId,seat) VALUES (?,?,?)", [key, matchId, "you"]);
    })();
    options.onMutate?.();
    return (await state(key)) as Game;
  }

  /** Retires a saved table that can no longer be loaded under the current engine ruleset. */
  function retire(matchId: string) {
    db.transaction(() => {
      db.run("UPDATE matches SET closed=1 WHERE matchId=?", [matchId]);
      db.run("DELETE FROM players WHERE matchId=?", [matchId]);
      db.run("DELETE FROM watchers WHERE matchId=?", [matchId]);
    })();
    lastChoices.delete(matchId);
    clearMatchBacks(matchId);
    options.onMutate?.();
    notify(matchId);
  }

  // Engine tokens are stored server-side per match, so UNAUTHORIZED means engine.sqlite lost the match.
  function isStaleEngineError(err: unknown): err is Problem {
    return (
      err instanceof Problem &&
      (err.code === "RULESET_MISMATCH" || err.code === "MATCH_NOT_FOUND" || err.code === "UNAUTHORIZED")
    );
  }

  /** A spectator's table: the public view, read with the host's seat token. */
  async function spectate(matchId: string): Promise<Game | null> {
    let match = findMatch.get(matchId);
    if (!match || match.closed) return null;
    const tokens = JSON.parse(match.tokens) as Partial<Record<Seat, string>>;
    try {
      const raw = await engine<Snapshot>(`/${matchId}/public`, tokens.you);
      let summary: MatchSummary | undefined;
      if (raw.view.status.finished) {
        // Final scores are revealed to everyone at the end, so the summary uses the host's seat.
        const host = await engine<Snapshot>(`/${matchId}`, tokens.you);
        summary = await finalizeSummary(match, "you", host);
        match = findMatch.get(matchId) ?? match;
      }
      const snapshot = await enrichPublicBacks(match, raw);
      return decorate(snapshot, null, match, summary);
    } catch (err) {
      if (isStaleEngineError(err)) {
        retire(matchId);
        return null;
      }
      throw err;
    }
  }

  async function state(key: string): Promise<Game | null> {
    const player = findPlayer.get(key);
    if (!player) {
      const watcher = findWatcher.get(key);
      return watcher ? spectate(watcher.matchId) : null;
    }
    let match = findMatch.get(player.matchId);
    if (!match || match.closed) return null;
    const token = JSON.parse(match.tokens)[player.seat];
    try {
      const raw = await engine<Snapshot>(`/${match.matchId}`, token);
      let summary: MatchSummary | undefined;
      if (raw.view.status.finished) {
        summary = await finalizeSummary(match, player.seat, raw);
        match = findMatch.get(match.matchId) ?? match;
      }
      const snapshot = await enrichPublicBacks(match, raw);
      return decorate(snapshot, player.seat, match, summary);
    } catch (err) {
      if (isStaleEngineError(err)) {
        retire(match.matchId);
        return null;
      }
      throw err;
    }
  }

  async function join(key: string, invite: unknown, name: unknown) {
    const seat = byInvite.get(inviteToken(invite));
    const match = seat && findMatch.get(seat.matchId);
    if (!seat || !match)
      throw new Problem("This invite link is not valid. Ask the host to send it again.", 404);
    if (match.closed) throw new Problem("The host has closed this table.", 410);
    return serial(match.matchId, async () => {
      if (findMatch.get(match.matchId)?.closed)
        throw new Problem("The host has closed this table.", 410);
      const current = seatsOf.all(match.matchId);
      const mine = current.find((s) => s.owner === key);
      if (mine && mine.seat !== seat.seat)
        throw new Problem("You already have a seat at this table. Send the link to a friend.", 409);
      if (!mine) {
        if (seat.kind === "bot") throw new Problem("A bot now plays this seat.", 409);
        if (seat.owner)
          throw new Problem("Someone has already taken this seat. Ask the host for help.", 409);
        const chosen = cleanName(name);
        const taken = current.some(
          (s) =>
            s.seat !== seat.seat && s.kind === "human" && s.name?.toLowerCase() === chosen.toLowerCase(),
        );
        if (taken) throw new Problem(`Someone at this table is already called “${chosen}”.`, 409);
        const host = JSON.parse(match.tokens).you;
        let snapshot: Snapshot;
        try {
          snapshot = await engine<Snapshot>(`/${match.matchId}`, host);
        } catch (err) {
          if (isStaleEngineError(err)) {
            retire(match.matchId);
            throw new Problem(
              "This table expired after a rules update. Ask the host for a new game.",
              410,
              err.code,
            );
          }
          throw err;
        }
        if (snapshot.view.status.finished) throw new Problem("This game is already over.", 410);
        db.transaction(() => {
          if (findPlayer.get(key)?.matchId !== match.matchId) leave(key);
          const claim = db.run(
            "UPDATE seats SET owner=?, name=? WHERE matchId=? AND seat=? AND owner IS NULL AND kind='human'",
            [key, chosen, match.matchId, seat.seat],
          );
          if (claim.changes !== 1) throw new Problem("Someone has already taken this seat.", 409);
          db.run("INSERT OR REPLACE INTO players (key,matchId,seat) VALUES (?,?,?)", [
            key,
            match.matchId,
            seat.seat,
          ]);
        })();
        notify(match.matchId);
        const hostRow = current.find((s) => s.seat === "you" && s.kind === "human" && s.owner);
        if (hostRow?.owner && hostRow.owner !== key) {
          void pushService.notifyOwner(
            hostRow.owner,
            {
              title: "Friend joined — Innovation",
              body: `${chosen} joined your table.`,
              tag: `innovation-join-${match.matchId}`,
              url: "/",
              matchId: match.matchId,
            },
            `join-${match.matchId.slice(0, 24)}`,
          );
        }
      } else {
        db.run("INSERT OR REPLACE INTO players (key,matchId,seat) VALUES (?,?,?)", [
          key,
          match.matchId,
          seat.seat,
        ]);
      }
      options.onMutate?.();
      const loaded = await state(key);
      if (!loaded)
        throw new Problem("This table expired after a rules update. Ask the host for a new game.", 410);
      return loaded;
    });
  }

  /** Anyone with the host's spectator link can watch the table, seeing only public cards. */
  async function spectateByLink(key: string, input: unknown) {
    const match = byWatch.get(watchToken(input));
    if (!match)
      throw new Problem("This spectator link is not valid. Ask the host to send it again.", 404);
    if (match.closed) throw new Problem("The host has closed this table.", 410);
    const player = findPlayer.get(key);
    if (player?.matchId === match.matchId)
      throw new Problem("You already have a seat at this table.", 409);
    db.transaction(() => {
      leave(key);
      db.run("INSERT OR REPLACE INTO watchers (key, matchId) VALUES (?, ?)", [key, match.matchId]);
    })();
    options.onMutate?.();
    const loaded = await spectate(match.matchId);
    if (!loaded) throw new Problem("This table is no longer available.", 410);
    return loaded;
  }

  /** The host can hand an unclaimed seat to a bot, so a missing friend never blocks the table. */
  async function fill(key: string, input: unknown) {
    const player = findPlayer.get(key);
    if (player?.seat !== "you") throw new Problem("Only the host can change seats.", 403);
    const seat = seatOrder.find((s) => s === input && s !== "you");
    const change = db.run(
      "UPDATE seats SET kind='bot', invite=NULL WHERE matchId=? AND seat=? AND kind='human' AND owner IS NULL",
      [player.matchId, seat ?? ""],
    );
    if (change.changes !== 1) throw new Problem("This seat is no longer open.");
    options.onMutate?.();
    notify(player.matchId);
    const loaded = await state(key);
    if (!loaded) throw new Problem("This table expired after a rules update. Start a new game.", 410);
    return loaded;
  }

  /** Sends Web Push notifications when control passes to a human seat or a match ends. */
  function pushTurnUpdate(
    match: MatchRow,
    actorSeat: Seat,
    afterView: Snapshot["view"],
    history: string[],
  ) {
    const rows = seatsOf.all(match.matchId);
    const actorRow = rows.find((r) => r.seat === actorSeat);
    const tag = `innovation-turn-${match.matchId}`;
    const topic = `turn-${match.matchId.slice(0, 24)}`;

    if (afterView.status.finished) {
      for (const row of rows) {
        if (row.kind !== "human" || !row.owner) continue;
        if (row.seat === actorSeat && actorRow?.kind === "human") continue;
        const players = Object.fromEntries(rows.map((r) => [r.seat, display(r, row.seat)]));
        const winners = afterView.status.winners;
        const body = winners.includes(row.seat)
          ? "You won the match!"
          : winners.length
            ? `${winners.map((s) => players[s]?.name ?? playerName[s]).join(" & ")} won the match.`
            : "The match ended in a draw.";
        void pushService.notifyOwner(
          row.owner,
          { title: "Game over — Innovation", body, tag, url: "/", matchId: match.matchId },
          topic,
        );
      }
      return;
    }

    if (afterView.store.turn.phase === "setup") return;

    const nextSeat = actingSeat(afterView);
    if (nextSeat === actorSeat) return;
    const nextRow = rows.find((r) => r.seat === nextSeat);
    if (nextRow?.kind !== "human" || !nextRow.owner) return;

    const players = Object.fromEntries(rows.map((r) => [r.seat, display(r, nextSeat)]));
    const latestLine = history[0] ? named(history[0], players, nextSeat).replace(/\.$/, "") : "";
    const isChoice = Boolean(afterView.pending && afterView.pending.seat === nextSeat);
    const title = isChoice ? "Your choice — Innovation" : "Your turn — Innovation";
    const { turn } = afterView.store;
    const actionsLabel = `${turn.actionsRemaining} ${turn.actionsRemaining === 1 ? "action" : "actions"}`;
    const turnMeta = `Turn ${turn.turnNumber} · ${actionsLabel}`;
    const body = isChoice
      ? latestLine
        ? `${latestLine}. Respond to continue.`
        : "A dogma effect awaits your choice."
      : latestLine
        ? `${latestLine} · ${turnMeta}`
        : turnMeta;
    void pushService.notifyOwner(
      nextRow.owner,
      { title, body, tag, url: "/", matchId: match.matchId },
      topic,
    );
  }

  /**
   * Plays one of `seat`'s legal actions in `snapshot`, its own view, and records it. Moves on a
   * match must run inside serial().
   */
  async function commit(
    match: MatchRow,
    seat: Seat,
    snapshot: Snapshot,
    index: number | undefined,
    selected?: string[],
  ) {
    const token = JSON.parse(match.tokens)[seat];
    const action = Number.isInteger(index) ? snapshot.legalActions[index as number] : null;
    if (!token || !action) throw new Problem("This action is unavailable.");
    const command =
      action.type === "answer"
        ? { ...snapshot.resolution, selected }
        : { expectedVersion: snapshot.version, action };
    const result = await engine<Snapshot>(`/${match.matchId}/commands`, token, {
      ...command,
      commandId: crypto.randomUUID(),
    });
    const fresh = findMatch.get(match.matchId) ?? match;
    const prevHistory = parseHistory(fresh.history);
    const line = describe(action, snapshot.view, catalog);
    const history = line ? [line, ...prevHistory] : prevHistory;
    const nextStats = incrementAction(
      ensureActionCounts(parseStats(fresh.stats), prevHistory),
      seat,
      action,
    );
    db.run("UPDATE matches SET history=?, moves=moves+1, stats=?, lastMoveAt=? WHERE matchId=?", [
      JSON.stringify(history),
      JSON.stringify(nextStats),
      Date.now(),
      match.matchId,
    ]);
    let updated = findMatch.get(match.matchId) as MatchRow;
    if (action.type === "answer" && !result.view.status.finished) {
      const { base } = parsePrompt(action.choice.prompt);
      const skipped = !selected?.length || (base === "echoes.foreseen_dogma" && selected[0] === "no");
      lastChoices.set(match.matchId, {
        moves: updated.moves,
        seat,
        prompt: action.choice.prompt,
        skipped,
      });
    } else {
      lastChoices.delete(match.matchId);
    }
    let summary: MatchSummary | undefined;
    if (result.view.status.finished) {
      summary = await finalizeSummary(updated, seat, result);
      updated = findMatch.get(match.matchId) as MatchRow;
      options.bot?.clearMatch?.(match.matchId);
    }
    options.onMutate?.();
    notify(match.matchId);
    pushTurnUpdate(updated, seat, result.view, history);
    return { result, updated, summary };
  }

  async function move(key: string, play: Play) {
    const player = findPlayer.get(key);
    if (!player && findWatcher.get(key)) throw new Problem("Spectators watch without playing.", 403);
    if (!player) throw new Problem("The table has changed. Refresh to see the current move.");
    return serial(player.matchId, async () => {
      const human = await state(key);
      const match = findMatch.get(player.matchId);
      if (
        !match ||
        !human ||
        !play ||
        match.matchId !== play.matchId ||
        human.streamSeq !== play.seq ||
        human.view.status.finished
      ) {
        throw new Problem("The table has changed. Refresh to see the current move.");
      }
      const seat = needsBot(human) ? actingSeat(human.view) : player.seat;
      // On autopilot the player's own seat is a bot, which this browser advances like the others.
      const automated = human.players?.[seat]?.kind === "bot";
      if (seat !== player.seat && !automated)
        throw new Problem(`Waiting for ${human.players?.[seat]?.name ?? "another player"}.`);
      if ((play.index === -1) !== automated) throw new Problem("Wait for the active player.");
      const token = JSON.parse(match.tokens)[seat];
      if (!token) throw new Problem("This seat is unavailable.");
      const snapshot = automated ? await engine<Snapshot>(`/${match.matchId}`, token) : human;
      const { index, selected } = automated
        ? await chooseBot(snapshot, catalog, {
            extensions: JSON.parse(match.extensions) as string[],
            matchId: match.matchId,
          })
        : play;
      const { result, updated, summary } = await commit(match, seat, snapshot, index, selected);
      // Bot responses include its private cards. Re-project the match for this player every time.
      if (automated) return (await state(key)) as Game;
      const enriched = await enrichPublicBacks(updated, result);
      return decorate(enriched, player.seat, updated, summary);
    });
  }
  /**
   * A finished table seen from this browser's seat, one position per action, to watch it back.
   * Each position after the opening names the action that led to it.
   */
  async function replay(key: string): Promise<Replay> {
    const player = findPlayer.get(key);
    const match = player && findMatch.get(player.matchId);
    if (!player || !match || match.closed) throw new Problem("There is no game to watch back.", 404);
    const token = JSON.parse(match.tokens)[player.seat];
    let frames: { seat: Seat | null; action: Action | null; view: Snapshot["view"] }[];
    try {
      ({ frames } = await engine<{ frames: typeof frames }>(`/${match.matchId}/replay/frames`, token));
    } catch (err) {
      if (err instanceof Problem && err.code === "MATCH_NOT_FINISHED")
        throw new Problem("Finish the game to watch it back.", 409);
      throw err;
    }
    const players = Object.fromEntries(
      seatsOf.all(match.matchId).map((row) => [row.seat, display(row, player.seat)]),
    );
    return {
      frames: frames.map(({ seat, action, view }, i) => {
        const line = seat && action && i > 0 && describe(action, frames[i - 1].view, catalog, seat);
        return line ? { view, line: named(line, players, player.seat) } : { view };
      }),
    };
  }

  async function flush() {
    while (queues.size > 0 || finalizing.size > 0 || recording.size > 0) {
      await Promise.allSettled([...queues.values(), ...finalizing.values(), ...recording.values()]);
    }
    await pushService.flush();
  }

  const push = {
    config: (key: string) => pushService.config(key),
    async subscribe(key: string, input: unknown) {
      try {
        return await pushService.subscribe(key, input);
      } catch (err) {
        throw new Problem(err instanceof Error ? err.message : "Invalid push subscription.", 400);
      }
    },
    unsubscribe: (key: string, endpoint?: unknown) => pushService.unsubscribe(key, endpoint),
  };

  // Admin: every table on this server. Only browsers signed in with ADMIN_TOKEN reach it.
  const sha256 = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");
  const adminHash = options.adminToken ? sha256(options.adminToken) : null;
  const findAdmin = db.query<{ token: string }, [string]>("SELECT token FROM admins WHERE key=?");
  const recentTables = db.query<MatchRow, []>(
    "SELECT * FROM matches ORDER BY startedAt DESC, rowid DESC LIMIT 200",
  );
  const sameHash = (a: string, b: string) =>
    timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
  function signedIn(key: string) {
    const row = adminHash ? findAdmin.get(key) : null;
    return !!row && !!adminHash && sameHash(row.token, adminHash);
  }
  function requireAdmin(key: string) {
    if (!adminHash) throw new Problem("Admin mode is off on this server.", 404);
    if (!signedIn(key)) throw new Problem("Sign in as admin first.", 401);
  }
  const botsOnly = (matchId: string) => {
    const rows = seatsOf.all(matchId);
    return rows.length > 0 && rows.every((row) => row.kind === "bot");
  };
  /** One view of the table with every seat's private piles, from each seat's own projection. */
  function everyHand(snapshots: Snapshot[]): Pile[] {
    const id = (p: Pile) => `${p.zone}|${p.seat ?? ""}|${p.key ?? ""}`;
    const piles = new Map<string, Pile>();
    for (const { view } of snapshots)
      for (const pile of view.piles) {
        const known = piles.get(id(pile));
        if (!known || (!known.cards && pile.cards)) piles.set(id(pile), pile);
      }
    return [...piles.values()];
  }
  /**
   * The table as the admin sees it. In a bots-only game that is every hand. A table where people
   * play shows only public cards, as it does to spectators.
   */
  async function inspect(matchId: string): Promise<Game> {
    let match = findMatch.get(matchId);
    if (!match) throw new Problem("There is no table with this id.", 404);
    const allHands = botsOnly(matchId);
    const tokens = JSON.parse(match.tokens) as Partial<Record<Seat, string>>;
    try {
      // Moves wait while the seats are read, so every view shows the same position.
      const [snapshot, known] = await serial(matchId, async (): Promise<[Snapshot, Snapshot?]> => {
        if (!allHands) return [await engine<Snapshot>(`/${matchId}/public`, tokens.you)];
        const host = await engine<Snapshot>(`/${matchId}`, tokens.you);
        const others = await Promise.all(
          host.view.seats
            .filter((seat) => seat !== "you")
            .map((seat) => engine<Snapshot>(`/${matchId}`, tokens[seat])),
        );
        return [{ ...host, view: { ...host.view, piles: everyHand([host, ...others]) } }, host];
      });
      let summary: MatchSummary | undefined;
      if (snapshot.view.status.finished) {
        // Final scores are revealed to everyone at the end, so the summary uses the host's seat.
        const host = known ?? (await engine<Snapshot>(`/${matchId}`, tokens.you));
        summary = await finalizeSummary(match, "you", host);
        match = findMatch.get(matchId) ?? match;
      }
      return {
        ...decorate(snapshot, null, match, summary),
        admin: { allHands, ...(match.closed ? { closed: true as const } : {}) },
      };
    } catch (err) {
      if (isStaleEngineError(err)) throw new Problem("The engine no longer has this table.", 410);
      throw err;
    }
  }
  const admin = {
    status: (key: string) => ({ enabled: !!adminHash, signedIn: signedIn(key) }),
    check: requireAdmin,
    signIn(key: string, token: unknown) {
      if (!adminHash) throw new Problem("Admin mode is off on this server.", 404);
      if (typeof token !== "string" || !token || !sameHash(sha256(token), adminHash))
        throw new Problem("That admin token is not right.", 403);
      db.run("INSERT OR REPLACE INTO admins (key, token) VALUES (?, ?)", [key, adminHash]);
      options.onMutate?.();
      return admin.status(key);
    },
    signOut(key: string) {
      db.run("DELETE FROM admins WHERE key=?", [key]);
      options.onMutate?.();
      return admin.status(key);
    },
    tables(key: string): { tables: AdminTable[] } {
      requireAdmin(key);
      return {
        tables: recentTables.all().map((match) => {
          const rows = seatsOf.all(match.matchId);
          const outcome = match.outcome
            ? (JSON.parse(match.outcome) as Pick<AdminTable, "winners" | "reason">)
            : {};
          const rules = parseRules(match.rules);
          return {
            matchId: match.matchId,
            status: match.finishedAt ? "finished" : match.closed ? "closed" : "live",
            players: seatOrder.flatMap((seat) => {
              const row = rows.find((r) => r.seat === seat);
              return row ? [{ seat, ...display(row, null) }] : [];
            }),
            extensions: JSON.parse(match.extensions),
            ...(Object.keys(rules).length ? { rules } : {}),
            moves: match.moves,
            startedAt: match.startedAt,
            lastMoveAt: match.lastMoveAt,
            finishedAt: match.finishedAt,
            ...outcome,
            botsOnly: rows.length > 0 && rows.every((row) => row.kind === "bot"),
            watchers: watcherCount.get(match.matchId)?.n ?? 0,
          };
        }),
      };
    },
    async table(key: string, matchId: unknown) {
      requireAdmin(key);
      if (typeof matchId !== "string") throw new Problem("Choose a table.", 400);
      return inspect(matchId);
    },
    /** Plays the next bot move in a bots-only game, as the host's browser would. */
    async advance(key: string, matchId: unknown, moves: unknown) {
      requireAdmin(key);
      if (typeof matchId !== "string") throw new Problem("Choose a table.", 400);
      await serial(matchId, async () => {
        const match = findMatch.get(matchId);
        if (!match || match.closed) throw new Problem("This table is closed.", 410);
        if (!botsOnly(matchId)) throw new Problem("Only bots-only games can be run from here.", 403);
        if (match.moves !== moves) throw new Problem("The table has changed.", 409);
        const tokens = JSON.parse(match.tokens) as Partial<Record<Seat, string>>;
        const host = await engine<Snapshot>(`/${matchId}`, tokens.you);
        if (host.view.status.finished) throw new Problem("This game is over.", 409);
        const seat = actingSeat(host.view);
        const snapshot = seat === "you" ? host : await engine<Snapshot>(`/${matchId}`, tokens[seat]);
        const { index, selected } = await chooseBot(snapshot, catalog, {
          extensions: JSON.parse(match.extensions) as string[],
          matchId,
        });
        await commit(match, seat, snapshot, index, selected);
      });
      return inspect(matchId);
    },
    /** Tells an admin's browser when a table changes. */
    listen(key: string, matchId: string, listener: () => void) {
      requireAdmin(key);
      return listen(matchId, listener);
    },
  };

  return {
    start,
    state,
    admin,
    push,
    join,
    fill,
    move,
    watch,
    replay,
    spectate: spectateByLink,
    flush,
    close: () => {
      dbClosed = true;
      db.close();
    },
  };
}
