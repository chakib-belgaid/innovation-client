import { Database } from "bun:sqlite";
import {
  type Action,
  type Extension,
  extensions,
  type Catalog,
  type Seat,
  type Play,
  type Game,
  type Snapshot,
  needsBot,
  actingSeat,
  playerName,
  seatOrder,
} from "../src/model";
import { choose } from "./bot";

interface Session {
  matchId: string;
  you: string;
  bot: string;
  extraTokens: string;
  history: string;
  extensions: string;
}
export class Problem extends Error {
  constructor(
    message: string,
    readonly status = 409,
  ) {
    super(message);
  }
}

function describe(action: Action, seat: Seat, catalog: Catalog) {
  const name = playerName[seat];
  switch (action.type) {
    case "initial_meld":
      return `${name} chose an opening card.`;
    case "draw":
      return `${name} drew a card.`;
    case "achieve":
      return `${name} claimed Age ${action.age}.`;
    case "dogma":
      return `${name} activated ${catalog.cards[action.card].name}.`;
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

export function matches(url: string, dbPath: string, catalog: Catalog) {
  const db = new Database(dbPath, { create: true });
  db.run(
    "CREATE TABLE IF NOT EXISTS games (key TEXT PRIMARY KEY, matchId TEXT, you TEXT, bot TEXT, history TEXT)",
  );
  if (!db.query("SELECT name FROM pragma_table_info('games') WHERE name='extensions'").get())
    db.run("ALTER TABLE games ADD COLUMN extensions TEXT NOT NULL DEFAULT '[]'");
  if (!db.query("SELECT name FROM pragma_table_info('games') WHERE name='extraTokens'").get())
    db.run("ALTER TABLE games ADD COLUMN extraTokens TEXT NOT NULL DEFAULT '{}'");
  const sessions = db.query<Session, [string]>("SELECT * FROM games WHERE key=?");
  const find = (key: string) => sessions.get(key);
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
    if (!response.ok)
      throw new Problem(
        `Engine rejected the request (${result.error?.code ?? response.status}).`,
        response.status,
      );
    return result as T;
  }
  async function start(key: string, selection: unknown = [], count: unknown = 2) {
    const seats = selectedSeats(count);
    const enabled = selectExtensions(selection);
    const { matchId, joinCodes } = await engine<{ matchId: string; joinCodes: Record<Seat, string> }>(
      "",
      undefined,
      {
        seats,
        plugins: ["base", ...enabled],
        ...(enabled.length > 1 ? { preset: "official" } : {}),
      },
    );
    const join = async (seat: Seat) =>
      (
        await engine<{ token: string }>(`/${matchId}/join`, undefined, {
          joinCode: joinCodes[seat],
        })
      ).token;
    const you = await join("you"),
      bot = await join("bot");
    const extraTokens: Partial<Record<Seat, string>> = {};
    for (const seat of seats.slice(2)) extraTokens[seat] = await join(seat);
    const data = await engine<Snapshot>(`/${matchId}`, you);
    db.run(
      "INSERT OR REPLACE INTO games (key,matchId,you,bot,history,extensions,extraTokens) VALUES (?,?,?,?,?,?,?)",
      [key, matchId, you, bot, "[]", JSON.stringify(enabled), JSON.stringify(extraTokens)],
    );
    return { ...data, history: [], extensions: enabled } as Game;
  }
  async function state(key: string): Promise<Game | null> {
    const session = find(key);
    if (!session) return null;
    const data = await engine<Snapshot>(`/${session.matchId}`, session.you);
    return { ...data, history: JSON.parse(session.history), extensions: JSON.parse(session.extensions) };
  }
  async function move(key: string, play: Play) {
    const session = find(key);
    const human = await state(key);
    if (
      !session ||
      !human ||
      !play ||
      session.matchId !== play.matchId ||
      human.streamSeq !== play.seq ||
      human.view.status.finished
    ) {
      throw new Problem("The table has changed. Refresh to see the current move.");
    }
    const seat = needsBot(human) ? actingSeat(human.view) : "you";
    const automated = seat !== "you";
    if ((play.index === -1) !== automated) throw new Problem("Wait for the active player.");
    const token =
      seat === "you" || seat === "bot" ? session[seat] : JSON.parse(session.extraTokens)[seat];
    if (!token) throw new Problem("This seat is unavailable.");
    const snapshot = automated ? await engine<Snapshot>(`/${session.matchId}`, token) : human;
    const { index, selected } = automated ? choose(snapshot, catalog) : play;
    const action = Number.isInteger(index) ? snapshot.legalActions[index] : null;
    if (!action) throw new Problem("This action is unavailable.");
    const command =
      action.type === "answer"
        ? { ...snapshot.resolution, selected }
        : { expectedVersion: snapshot.version, action };
    const result = await engine<Snapshot>(`/${session.matchId}/commands`, token, {
      ...command,
      commandId: crypto.randomUUID(),
    });
    const line = describe(action, seat, catalog);
    if (line) {
      human.history.unshift(line);
      db.run("UPDATE games SET history=? WHERE key=? AND matchId=?", [
        JSON.stringify(human.history.slice(0, 100)),
        key,
        session.matchId,
      ]);
    }
    // Bot responses include its private cards. Re-project the match for the human every time.
    return automated
      ? state(key)
      : { ...result, history: human.history.slice(0, 100), extensions: human.extensions };
  }
  return { start, state, move, close: () => db.close() };
}
