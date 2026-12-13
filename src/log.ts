import {
  type Game,
  type Catalog,
  type Seat,
  type View,
  colors,
  nameOf,
  actingSeat,
  board,
  achievementCount,
  pile,
  drawnAge,
  yourPoints,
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

function fallback(text: string, id: number, c: Catalog, g: Game): Entry {
  // Longer names first, so "Mia Rose" is never read as "Mia".
  const seats = [...g.view.seats].sort((a, b) => nameOf(g, b).length - nameOf(g, a).length);
  const seat = seats.find((s) => text.startsWith(`${nameOf(g, s)} `)) ?? g.view.viewer;
  const ref = text
    .slice(nameOf(g, seat).length)
    .match(
      /^ (?:melded|activated|showcased) (.+?)(?: on (?:.+?’s|your) board)?(?: with (?:Endorse|Auspice)| and activated its dogma)?\.$/,
    )?.[1];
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
  for (const zone of ["safe", "forecast", "display", "museum"]) {
    const delta = pile(b, zone, seat).count - pile(a, zone, seat).count;
    if (delta) notes.push(`${signed(delta)} in ${promptName(zone)}`);
  }
  const mine = seat === b.viewer;
  const points = (v: View) => (mine ? yourPoints(v, c) : pile(v, "score", seat).count);
  const score = points(b) - points(a);
  if (score) {
    const unit = mine ? "point" : "scored card";
    notes.push(`${signed(score)} ${unit}${Math.abs(score) === 1 ? "" : "s"}`);
  }
  const gained = (b.store.specials[seat] ?? []).filter((id) => !a.store.specials[seat]?.includes(id));
  for (const id of gained) notes.push(`claimed ${c.special?.[id]?.name ?? promptName(id)}`);
  const decreeGain = Object.entries(b.store.decrees ?? {}).filter(
    ([id, owner]) => owner === seat && a.store.decrees?.[id as keyof typeof a.store.decrees] !== seat,
  );
  for (const [id] of decreeGain)
    notes.push(`holds ${c.decrees?.[id as keyof typeof c.decrees]?.name ?? promptName(id)} Decree`);
  const claims =
    achievementCount(b, seat, c) - achievementCount(a, seat, c) - gained.length - decreeGain.length;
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
  // Opening cards are chosen in any order, so look for the seat that just committed.
  const committed =
    a.store.turn.phase === "setup"
      ? a.seats.find((s) => !a.store.meldCommitted[s] && b.store.meldCommitted[s])
      : undefined;
  const actor = committed ?? actingSeat(a);
  const name = nameOf(after, actor);
  const entry = fallback(after.history[0] ?? `${name} played.`, after.streamSeq, c, after);
  entry.turn = a.store.turn.turnNumber;
  entry.seat = actor;
  if (a.store.turn.phase === "setup") {
    if (b.store.turn.phase === "playing") {
      const opening = (s: Seat) =>
        b.piles.find((p) => p.zone === "board" && p.seat === s && p.count)?.cards?.at(-1);
      const you = opening(b.viewer);
      if (you) {
        entry.text = `You opened with ${c.cards[you].name}.`;
        entry.details = b.seats
          .filter((s) => s !== b.viewer)
          .flatMap((s) => {
            const card = opening(s);
            return card ? [`${nameOf(after, s)} opened with ${c.cards[card].name}.`] : [];
          });
        entry.card = you;
        entry.seat = b.viewer;
      }
    }
    return entry;
  }
  if (a.pending) {
    const source = c.cards[a.pending.prompt.split(".")[0]];
    entry.text = source ? `${name} responded to ${source.name}.` : `${name} made a choice.`;
    entry.card = source?.id;
  } else if (entry.text.endsWith("drew a card.")) {
    const age = drawnAge(a, b);
    if (age !== undefined) entry.text = `${name} drew from Age ${age}.`;
  }
  for (const s of b.seats) {
    const notes = changes(a, b, s, c, s === actor ? entry.text : "");
    if (notes.length) entry.details.push(`${nameOf(after, s)} · ${notes.join(", ")}`);
  }
  if (b.status.finished) {
    const winners = b.status.winners;
    const winner = winners.length ? `${winners.map((s) => nameOf(after, s)).join(" & ")} won` : "Draw";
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
  return game.history.map((line, i) => fallback(line, -i - 1, c, game));
}
/**
 * Applies a refreshed view. A single move gets a detailed entry and its animation.
 * When other players made several moves in between, the log falls back to the server's summaries.
 */
export function catchUp(before: Game, next: Game, c: Catalog, entries: Entry[]) {
  if (before.view.matchId !== next.view.matchId) return { entries: restoreLog(next, c), animate: false };
  if (next.streamSeq <= before.streamSeq) return { entries, animate: false };
  if ((next.moves ?? 0) - (before.moves ?? 0) > 1)
    return { entries: next.history.map((line, i) => fallback(line, -i - 1, c, next)), animate: false };
  return { entries: appendLog(before, next, c, entries), animate: true };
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
