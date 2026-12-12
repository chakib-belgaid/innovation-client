import {
  type Game,
  type Catalog,
  type Seat,
  type View,
  colors,
  board,
  achievementCount,
  pile,
  eras,
  promptName,
} from "./model";

export type Entry = {
  id: number;
  turn?: number;
  seat: Seat;
  text: string;
  details: string[];
  card?: string;
};

function fallback(text: string, id: number, c: Catalog): Entry {
  const seat = text.startsWith("Atlas ") ? "bot" : "you";
  const ref = text.match(/^(?:You|Atlas) (?:melded|activated) (.+)\.$/)?.[1];
  const card = ref && Object.values(c.cards).find((card) => card.name === ref);
  return { id, seat, text, details: [], card: card ? card.id : undefined };
}

function signed(n: number) {
  return n > 0 ? `+${n}` : `−${-n}`;
}

function changes(a: View, b: View, seat: Seat, c: Catalog, action: string) {
  const notes: string[] = [];
  const hand = pile(b, "hand", seat).count - pile(a, "hand", seat).count;
  if (hand && !/ (drew|melded) /.test(action)) notes.push(`${signed(hand)} in hand`);
  const points = (v: View) =>
    seat === "you"
      ? (pile(v, "score", seat).cards ?? []).reduce((sum, id) => sum + c.cards[id].value, 0)
      : pile(v, "score", seat).count;
  const score = points(b) - points(a);
  if (score) {
    const unit = seat === "you" ? "point" : "scored card";
    notes.push(`${signed(score)} ${unit}${Math.abs(score) === 1 ? "" : "s"}`);
  }
  const claims = achievementCount(b, seat) - achievementCount(a, seat);
  if (claims && !action.includes(" claimed "))
    notes.push(`${signed(claims)} achievement${Math.abs(claims) === 1 ? "" : "s"}`);
  for (const color of colors) {
    const old = board(a, seat, color),
      fresh = board(b, seat, color),
      top = fresh.cards?.at(-1);
    if (top !== old.cards?.at(-1) && !action.includes(" melded "))
      notes.push(top ? `${c.cards[top].name} on top` : `${color} cleared`);
    else if (fresh.count !== old.count && !action.includes(" melded "))
      notes.push(`${signed(fresh.count - old.count)} ${color}`);
    const direction = fresh.attrs.splay ?? "none";
    if (fresh.count && direction !== (old.attrs.splay ?? "none"))
      notes.push(direction === "none" ? `${color} unsplayed` : `${color} splayed ${direction}`);
  }
  return notes;
}

/** Only human-seat projections are compared. A choice never includes option IDs or answers. */
export function describeMove(before: Game, after: Game, c: Catalog): Entry {
  const a = before.view,
    b = after.view;
  const actor = a.pending?.seat ?? (before.legalActions.length ? "you" : "bot");
  const name = actor === "you" ? "You" : "Atlas";
  const entry = fallback(after.history[0] ?? `${name} played.`, after.streamSeq, c);
  entry.turn = a.store.turn.turnNumber;
  entry.seat = actor;
  if (a.store.turn.phase === "setup") {
    if (b.store.turn.phase === "playing") {
      const opening = (s: Seat) =>
        b.piles.find((p) => p.zone === "board" && p.seat === s && p.count)?.cards?.at(-1);
      const you = opening("you"),
        atlas = opening("bot");
      if (you && atlas) {
        entry.text = `You opened with ${c.cards[you].name}.`;
        entry.details = [`Atlas opened with ${c.cards[atlas].name}.`];
        entry.card = you;
        entry.seat = "you";
      }
    }
    return entry;
  }
  if (a.pending) {
    const source = c.cards[a.pending.prompt.split(".")[0]];
    entry.text = source ? `${name} responded to ${source.name}.` : `${name} made a choice.`;
    entry.card = source?.id;
  } else if (entry.text.endsWith("drew a card.")) {
    const age = eras.find(
      (x) => pile(a, "deck", undefined, String(x)).count > pile(b, "deck", undefined, String(x)).count,
    );
    if (age) entry.text = `${name} drew from Age ${age}.`;
  }
  for (const s of ["you", "bot"] as const) {
    const notes = changes(a, b, s, c, s === actor ? entry.text : "");
    if (notes.length) entry.details.push(`${s === "you" ? "You" : "Atlas"} · ${notes.join(", ")}`);
  }
  if (b.pending) entry.details.push(b.pending.own ? "Choose how to respond." : "Waiting for Atlas.");
  if (b.status.finished) {
    const winners = b.status.winners;
    const winner = winners.includes("you") ? "You won" : winners.length ? "Atlas won" : "Draw";
    entry.details.push(`${winner} · ${promptName(b.status.reason ?? "Game over")}`);
  }
  return entry;
}

const key = "innovation.live-log";
export function restoreLog(game: Game, c: Catalog): Entry[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (
      saved?.match === game.view.matchId &&
      saved.seq === game.streamSeq &&
      Array.isArray(saved.entries)
    )
      return saved.entries;
  } catch {
    /* The engine's history is also available without browser storage. */
  }
  return game.history.map((line, i) => fallback(line, -i - 1, c));
}
export function appendLog(before: Game, next: Game, c: Catalog, entries: Entry[]) {
  const entry = describeMove(before, next, c);
  // Both opening cards become public together.
  const previous = before.view.store.turn.phase === "setup" ? [] : entries;
  const updated = [entry, ...previous].slice(0, 100);
  try {
    sessionStorage.setItem(
      key,
      JSON.stringify({ match: next.view.matchId, seq: next.streamSeq, entries: updated }),
    );
  } catch {
    /* Keep the in-memory log when storage is disabled. */
  }
  return updated;
}
