import { Database } from "bun:sqlite";
import {
  type Action,
  type ChoiceOutcome,
  type Extension,
  extensions,
  type Catalog,
  type Seat,
  type Play,
  type Game,
  type Player,
  type Snapshot,
  needsBot,
  actingSeat,
  parsePrompt,
  playerName,
  seatOrder,
  pile,
  promptName,
} from "../src/model";
import { choose } from "./bot";

interface MatchRow {
  matchId: string;
  tokens: string;
  history: string;
  extensions: string;
  closed: number;
  moves: number;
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
function describe(action: Action, view: Snapshot["view"], catalog: Catalog) {
  const seat = view.viewer;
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

function randomToken() {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
}

export function matches(
  url: string,
  dbPath: string,
  catalog: Catalog,
  options: { publicUrl?: string } = {},
) {
  const db = new Database(dbPath, { create: true });
  const table = (name: string) =>
    !!db.query("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name);
  const fresh = !table("matches");
  db.run(
    "CREATE TABLE IF NOT EXISTS matches (matchId TEXT PRIMARY KEY, tokens TEXT NOT NULL, history TEXT NOT NULL DEFAULT '[]', extensions TEXT NOT NULL DEFAULT '[]', closed INTEGER NOT NULL DEFAULT 0, moves INTEGER NOT NULL DEFAULT 0)",
  );
  if (!db.query("SELECT name FROM pragma_table_info('matches') WHERE name='moves'").get())
    db.run("ALTER TABLE matches ADD COLUMN moves INTEGER NOT NULL DEFAULT 0");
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
        db.run("INSERT OR IGNORE INTO matches (matchId,tokens,history,extensions) VALUES (?,?,?,?)", [
          row.matchId,
          JSON.stringify(tokens),
          row.history,
          row.extensions,
        ]);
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

  // Every browser at a table listens for changes, then fetches its own projection.
  const listeners = new Map<string, Set<() => void>>();
  function notify(matchId: string) {
    for (const listener of listeners.get(matchId) ?? []) listener();
  }
  function watch(key: string, listener: () => void) {
    const player = findPlayer.get(key);
    if (!player) return () => {};
    const set = listeners.get(player.matchId) ?? new Set();
    listeners.set(player.matchId, set.add(listener));
    return () => {
      set.delete(listener);
      if (!set.size && listeners.get(player.matchId) === set) listeners.delete(player.matchId);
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

  function display(row: SeatRow, viewer: Seat): Player {
    const kind = row.kind === "bot" ? "bot" : row.owner ? "human" : "open";
    if (row.seat === viewer) return { name: "You", kind };
    if (kind === "bot") return { name: playerName[row.seat], kind };
    return { name: row.name ?? `Friend ${seatOrder.indexOf(row.seat)}`, kind };
  }
  function decorate(snapshot: Snapshot, viewer: Seat, match: MatchRow): Game {
    const rows = seatsOf.all(match.matchId);
    const players = Object.fromEntries(rows.map((row) => [row.seat, display(row, viewer)]));
    const history = (JSON.parse(match.history) as string[]).map((line) =>
      line
        .replace(/@(you|bot2|bot3|bot)’s\b/g, (ref, seat: Seat) =>
          seat === viewer ? "your" : `${players[seat]?.name ?? ref}’s`,
        )
        .replace(/@(you|bot2|bot3|bot)\b/g, (ref, seat: Seat) => players[seat]?.name ?? ref),
    );
    const game: Game = {
      ...snapshot,
      history,
      extensions: JSON.parse(match.extensions),
      players,
      moves: match.moves,
    };
    const lastChoice = lastChoices.get(match.matchId);
    if (lastChoice && lastChoice.moves === match.moves) game.lastChoice = lastChoice;
    const open = rows.filter((row) => row.kind === "human" && !row.owner && row.invite);
    if (viewer === "you" && open.length)
      game.invites = Object.fromEntries(
        open.map((row) => [row.seat, `${options.publicUrl ?? ""}/#join=${row.invite}`]),
      );
    return game;
  }

  /** A host who moves on closes a table shared with friends. A friend who leaves hands the seat to a bot. */
  function leave(key: string) {
    const player = findPlayer.get(key);
    if (!player) return;
    if (player.seat === "you") {
      const shared = seatsOf.all(player.matchId).some((s) => s.seat !== "you" && s.kind === "human");
      if (shared) db.run("UPDATE matches SET closed=1 WHERE matchId=?", [player.matchId]);
      lastChoices.delete(player.matchId);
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
  ) {
    const seats = selectedSeats(count);
    const friends = selectedFriends(invited, seats.length);
    const name = friends ? cleanName(host) : null;
    const enabled = selectExtensions(selection);
    if (enabled.some((id) => !catalog.sets[id]?.available))
      throw new Problem("Choose extensions that are installed on this table.", 400);
    const { matchId, joinCodes } = await engine<{ matchId: string; joinCodes: Record<Seat, string> }>(
      "",
      undefined,
      {
        seats,
        plugins: ["base", ...enabled],
        ...(enabled.length > 1 ? { preset: "official" } : {}),
      },
    );
    const tokens: Partial<Record<Seat, string>> = {};
    for (const seat of seats)
      tokens[seat] = (
        await engine<{ token: string }>(`/${matchId}/join`, undefined, { joinCode: joinCodes[seat] })
      ).token;
    db.transaction(() => {
      leave(key);
      db.run("INSERT INTO matches (matchId,tokens,extensions) VALUES (?,?,?)", [
        matchId,
        JSON.stringify(tokens),
        JSON.stringify(enabled),
      ]);
      seats.forEach((seat, i) => {
        const friend = i > 0 && i <= friends;
        db.run("INSERT INTO seats (matchId,seat,kind,owner,invite,name) VALUES (?,?,?,?,?,?)", [
          matchId,
          seat,
          i === 0 || friend ? "human" : "bot",
          i === 0 ? key : null,
          friend ? randomToken() : null,
          i === 0 ? name : null,
        ]);
      });
      db.run("INSERT INTO players (key,matchId,seat) VALUES (?,?,?)", [key, matchId, "you"]);
    })();
    return (await state(key)) as Game;
  }

  /** Retires a saved table that can no longer be loaded under the current engine ruleset. */
  function retire(matchId: string) {
    db.transaction(() => {
      db.run("UPDATE matches SET closed=1 WHERE matchId=?", [matchId]);
      db.run("DELETE FROM players WHERE matchId=?", [matchId]);
    })();
    lastChoices.delete(matchId);
    notify(matchId);
  }

  // Engine tokens are stored server-side per match, so UNAUTHORIZED means engine.sqlite lost the match.
  function isStaleEngineError(err: unknown): err is Problem {
    return (
      err instanceof Problem &&
      (err.code === "RULESET_MISMATCH" || err.code === "MATCH_NOT_FOUND" || err.code === "UNAUTHORIZED")
    );
  }

  async function state(key: string): Promise<Game | null> {
    const player = findPlayer.get(key);
    const match = player && findMatch.get(player.matchId);
    if (!player || !match || match.closed) return null;
    const token = JSON.parse(match.tokens)[player.seat];
    try {
      return decorate(await engine<Snapshot>(`/${match.matchId}`, token), player.seat, match);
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
      } else {
        db.run("INSERT OR REPLACE INTO players (key,matchId,seat) VALUES (?,?,?)", [
          key,
          match.matchId,
          seat.seat,
        ]);
      }
      const loaded = await state(key);
      if (!loaded)
        throw new Problem("This table expired after a rules update. Ask the host for a new game.", 410);
      return loaded;
    });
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
    notify(player.matchId);
    const loaded = await state(key);
    if (!loaded) throw new Problem("This table expired after a rules update. Start a new game.", 410);
    return loaded;
  }

  async function move(key: string, play: Play) {
    const player = findPlayer.get(key);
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
      const automated = seat !== player.seat;
      if (automated && human.players?.[seat]?.kind !== "bot")
        throw new Problem(`Waiting for ${human.players?.[seat]?.name ?? "another player"}.`);
      if ((play.index === -1) !== automated) throw new Problem("Wait for the active player.");
      const token = JSON.parse(match.tokens)[seat];
      if (!token) throw new Problem("This seat is unavailable.");
      const snapshot = automated ? await engine<Snapshot>(`/${match.matchId}`, token) : human;
      const { index, selected } = automated ? choose(snapshot, catalog) : play;
      const action = Number.isInteger(index) ? snapshot.legalActions[index] : null;
      if (!action) throw new Problem("This action is unavailable.");
      const command =
        action.type === "answer"
          ? { ...snapshot.resolution, selected }
          : { expectedVersion: snapshot.version, action };
      const result = await engine<Snapshot>(`/${match.matchId}/commands`, token, {
        ...command,
        commandId: crypto.randomUUID(),
      });
      const line = describe(action, snapshot.view, catalog);
      const history = line ? [line, ...JSON.parse(match.history)] : JSON.parse(match.history);
      db.run("UPDATE matches SET history=?, moves=moves+1 WHERE matchId=?", [
        JSON.stringify(history),
        match.matchId,
      ]);
      const updated = findMatch.get(match.matchId) as MatchRow;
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
      notify(match.matchId);
      // Bot responses include its private cards. Re-project the match for this player every time.
      return automated ? ((await state(key)) as Game) : decorate(result, player.seat, updated);
    });
  }
  return { start, state, join, fill, move, watch, close: () => db.close() };
}
