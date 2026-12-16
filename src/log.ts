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
  bonusPoints,
  parsePrompt,
  pile,
  drawnAge,
  scorePoints,
  promptName,
  eras,
} from "./model";

export type Entry = {
  id: number;
  turn?: number;
  seat: Seat;
  text: string;
  details: string[];
  card?: string;
};

export type Segment = {
  offset: number;
  text: string;
  card?: string;
};

const namesByCatalog = new WeakMap<Catalog, Map<string, string>>();
function cardNames(c: Catalog) {
  let map = namesByCatalog.get(c);
  if (!map) {
    map = new Map();
    for (const card of Object.values(c.cards)) {
      if (card?.id && card?.name) map.set(card.name, card.id);
    }
    namesByCatalog.set(c, map);
  }
  return map;
}

/** Splits an entry's headline around its public card mention without colliding with player names. */
export function entryTextSegments(entry: Pick<Entry, "text" | "card">, c: Catalog): Segment[] {
  const card = entry.card ? c.cards[entry.card] : undefined;
  if (!card?.name) return [{ offset: 0, text: entry.text }];
  const { text } = entry;
  let idx = -1;
  for (const verb of text.matchAll(
    /(?: |\()(?:melded|activated|showcased|opened with|responded to|promoted|to share|to avoid|to activate|taking|did not share|skipped) /g,
  )) {
    if (verb.index === undefined) continue;
    const start = verb.index + verb[0].length;
    if (text.startsWith(card.name, start)) {
      idx = start;
      break;
    }
  }
  if (idx < 0) {
    const fallbackIdx = text.lastIndexOf(card.name);
    if (fallbackIdx > 0) idx = fallbackIdx;
  }
  if (idx < 0) return [{ offset: 0, text }];
  const out: Segment[] = [];
  if (idx > 0) out.push({ offset: 0, text: text.slice(0, idx) });
  out.push({ offset: idx, text: card.name, card: card.id });
  const tail = idx + card.name.length;
  if (tail < text.length) out.push({ offset: tail, text: text.slice(tail) });
  return out;
}

/** Splits a detail note around public card mentions ("opened with <Card>." and "<Card> on top"). */
export function detailSegments(detail: string, c: Catalog): Segment[] {
  const byName = cardNames(c);
  const openedAt = detail.indexOf(" opened with ");
  if (openedAt >= 0 && detail.endsWith(".")) {
    const start = openedAt + " opened with ".length;
    const candidate = detail.slice(start, -1);
    const id = byName.get(candidate);
    if (id) {
      return [
        { offset: 0, text: detail.slice(0, start) },
        { offset: start, text: candidate, card: id },
        { offset: detail.length - 1, text: "." },
      ];
    }
  }
  const sep = detail.indexOf(" · ");
  if (sep < 0 || !detail.includes(" on top")) return [{ offset: 0, text: detail }];
  const out: Segment[] = [];
  let cursor = 0;
  let searchFrom = sep + 3;
  while (searchFrom < detail.length) {
    const onTop = detail.indexOf(" on top", searchFrom);
    if (onTop < 0) break;
    const after = onTop + " on top".length;
    if (after < detail.length && !detail.startsWith(", ", after)) {
      searchFrom = after;
      continue;
    }
    const starts = [Math.max(sep + 3, cursor)];
    let comma = detail.indexOf(", ", starts[0]);
    while (comma >= 0 && comma < onTop) {
      starts.push(comma + 2);
      comma = detail.indexOf(", ", comma + 2);
    }
    let matchedStart = -1;
    let matchedId: string | undefined;
    for (const s of starts) {
      const id = byName.get(detail.slice(s, onTop));
      if (id) {
        matchedStart = s;
        matchedId = id;
        break;
      }
    }
    if (matchedId && matchedStart >= 0) {
      if (matchedStart > cursor) out.push({ offset: cursor, text: detail.slice(cursor, matchedStart) });
      out.push({ offset: matchedStart, text: detail.slice(matchedStart, onTop), card: matchedId });
      cursor = onTop;
    }
    searchFrom = after;
  }
  if (!out.length) return [{ offset: 0, text: detail }];
  if (cursor < detail.length) out.push({ offset: cursor, text: detail.slice(cursor) });
  return out;
}

const CARD_SUFFIX_RE = /^(?:['’]s|[.,;:!?)])/;

/**
 * Peels leading possessive ('s / ’s) or closing punctuation attached immediately after a card name
 * so the renderer can keep it flush with the card link and prevent orphaned line breaks.
 */
export function peelCardSuffix(nextText: string): { suffix: string; rest: string } {
  const match = nextText.match(CARD_SUFFIX_RE);
  if (!match) return { suffix: "", rest: nextText };
  return { suffix: match[0], rest: nextText.slice(match[0].length) };
}

export type LogFilterCategory = "all" | "dogma" | "achievement";

export type LogFilter = {
  query?: string;
  seat?: Seat | "all";
  category?: LogFilterCategory;
};

const DOGMA_LOG_RE =
  /\b(?:activated|dogma|echo|echoes|responded to|shared|demanded|foreseen|showcased|auspice|endorse|parley)\b/i;
const ACHIEVEMENT_LOG_RE = /\b(?:claimed|achievement|achievements|decree|won|victory|special)\b/i;

/** Filters match history entries by search query, acting seat, and event category. */
export function filterEntries(entries: readonly Entry[], filter: LogFilter, c?: Catalog): Entry[] {
  const q = filter.query?.trim().toLowerCase() ?? "";
  const seat = filter.seat && filter.seat !== "all" ? filter.seat : null;
  const category = filter.category ?? "all";
  if (!q && !seat && category === "all") return [...entries];
  return entries.filter((entry) => {
    if (seat && entry.seat !== seat) return false;
    const combined = `${entry.text} ${entry.details.join(" ")}`;
    if (category === "dogma" && !DOGMA_LOG_RE.test(combined)) return false;
    if (category === "achievement" && !ACHIEVEMENT_LOG_RE.test(combined)) return false;
    if (q) {
      const turnLabel =
        entry.turn === undefined ? "" : entry.turn === 0 ? "opening" : `turn ${entry.turn}`;
      const cardName = entry.card && c?.cards[entry.card] ? c.cards[entry.card].name : "";
      const haystack = `${combined} ${turnLabel} ${cardName}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

function fallback(text: string, id: number, c: Catalog, g: Game): Entry {
  // Longer names first, so "Mia Rose" is never read as "Mia".
  const seats = [...g.view.seats].sort((a, b) => nameOf(g, b).length - nameOf(g, a).length);
  const seat = seats.find((s) => text.startsWith(`${nameOf(g, s)} `)) ?? g.view.viewer;
  const ref = text
    .slice(nameOf(g, seat).length)
    .match(
      /^ (?:melded|activated|showcased) (.+?)(?: on (?:.+?’s|your) board)?(?: with (?:Parley|Endorse|Auspice)(?: \+ (?:Endorse|Auspice))*| and activated its dogma)?\.$/,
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
  const oldPts = scorePoints(a, seat, c);
  const newPts = scorePoints(b, seat, c);
  if (oldPts !== null && newPts !== null) {
    const score = newPts - oldPts;
    if (score) notes.push(`${signed(score)} point${Math.abs(score) === 1 ? "" : "s"}`);
  } else {
    const score = pile(b, "score", seat).count - pile(a, "score", seat).count;
    if (score) notes.push(`${signed(score)} scored card${Math.abs(score) === 1 ? "" : "s"}`);
    const bonusDelta = bonusPoints(b, seat, c) - bonusPoints(a, seat, c);
    if (bonusDelta) notes.push(`${signed(bonusDelta)} bonus`);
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

function buildMoveEntries(before: Game, after: Game, c: Catalog, splitPending: boolean): Entry[] {
  const a = before.view,
    b = after.view;
  // Opening cards are chosen in any order, so look for the seat that just committed.
  const committed =
    a.store.turn.phase === "setup"
      ? a.seats.find((s) => !a.store.meldCommitted[s] && b.store.meldCommitted[s])
      : undefined;
  const actor = committed ?? actingSeat(a);
  const name = nameOf(after, actor);
  const historyEntry = fallback(after.history[0] ?? `${name} played.`, after.streamSeq, c, after);
  const entry: Entry = { ...historyEntry, details: [], turn: a.store.turn.turnNumber, seat: actor };
  if (a.store.turn.phase === "setup") {
    if (b.store.turn.phase === "playing") {
      const opening = (s: Seat) =>
        b.piles.find((p) => p.zone === "board" && p.seat === s && p.count)?.cards?.at(-1);
      const you = opening(b.viewer);
      if (you) {
        entry.text = after.spectator
          ? `${nameOf(after, b.viewer)} opened with ${c.cards[you].name}.`
          : `You opened with ${c.cards[you].name}.`;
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
    return [entry];
  }
  let promptSource = undefined as Catalog["cards"][string] | undefined;
  if (a.pending) {
    const { base: promptBase, cardId: promptCardId } = parsePrompt(a.pending.prompt);
    const contextCard = promptCardId ? c.cards[promptCardId] : undefined;
    const directCard = c.cards[promptBase.split(".")[0]];
    const source = contextCard ?? directCard;
    promptSource = source;
    const choiceMeta =
      after.lastChoice &&
      after.lastChoice.seat === actor &&
      (after.moves === undefined || after.lastChoice.moves === after.moves)
        ? after.lastChoice
        : undefined;
    if (directCard) {
      entry.text = `${name} responded to ${directCard.name}.`;
      entry.card = directCard.id;
    } else if (promptBase === "echoes.promote") {
      const promoted = colors
        .map((color) => {
          const prev = board(a, actor, color).cards?.at(-1);
          const next = board(b, actor, color).cards?.at(-1);
          return next && next !== prev ? next : undefined;
        })
        .find((id): id is string => Boolean(id && c.cards[id]));
      if (promoted) {
        entry.text = `${name} promoted ${c.cards[promoted].name} from Forecast.`;
        entry.card = promoted;
      } else if (pile(b, "forecast", actor).count < pile(a, "forecast", actor).count) {
        entry.text = `${name} promoted a card from Forecast.`;
      } else {
        entry.text = `${name} skipped Forecast promotion.`;
      }
    } else if (promptBase === "echoes.foreseen_dogma") {
      const cardName = source?.name;
      if (choiceMeta?.skipped) {
        entry.text = cardName
          ? `${name} skipped ${cardName}’s foreseen dogma.`
          : `${name} skipped foreseen dogma.`;
      } else if (choiceMeta) {
        entry.text = cardName
          ? `${name} activated ${cardName}’s foreseen dogma.`
          : `${name} activated foreseen dogma.`;
      } else {
        entry.text = cardName
          ? `${name} resolved ${cardName}’s foreseen dogma.`
          : `${name} resolved foreseen dogma.`;
      }
      if (source) entry.card = source.id;
    } else if (promptBase === "base.parley_share") {
      const skipped =
        choiceMeta !== undefined
          ? choiceMeta.skipped
          : pile(b, "hand", actor).count === pile(a, "hand", actor).count &&
            changes(a, b, actor, c, "").length === 0;
      entry.text = skipped
        ? source
          ? `${name} declined Parley (did not share ${source.name}).`
          : `${name} declined Parley (did not share).`
        : source
          ? `${name} paid Parley to share ${source.name}.`
          : `${name} paid Parley to share.`;
      if (source) entry.card = source.id;
    } else if (promptBase === "base.parley_avoid_demand") {
      const skipped =
        choiceMeta !== undefined
          ? choiceMeta.skipped
          : pile(b, "hand", actor).count >= pile(a, "hand", actor).count;
      entry.text = skipped
        ? source
          ? `${name} skipped Parley (taking ${source.name} demand).`
          : `${name} skipped Parley (taking demand).`
        : source
          ? `${name} paid Parley to avoid ${source.name} demand.`
          : `${name} paid Parley to avoid demand.`;
      if (source) entry.card = source.id;
    } else if (promptBase === "base.parley_dogma") {
      entry.text = source
        ? `${name} paid Parley to activate ${source.name}.`
        : `${name} paid Parley for a distant dogma.`;
      if (source) entry.card = source.id;
    } else {
      entry.text = `${name} made a choice.`;
    }
  } else if (entry.text.endsWith("drew a card.")) {
    const age = drawnAge(a, b);
    if (age !== undefined) entry.text = `${name} drew from Age ${age}.`;
  }
  const seatDetails: { seat: Seat; line: string }[] = [];
  for (const s of b.seats) {
    const notes = changes(a, b, s, c, s === actor ? entry.text : "");
    if (notes.length) seatDetails.push({ seat: s, line: `${nameOf(after, s)} · ${notes.join(", ")}` });
  }
  const tableDetails: string[] = [];
  const junkedAges: number[] = [];
  const movedAges: number[] = [];
  const addedAges: number[] = [];
  for (const age of eras.slice(0, 10)) {
    const key = String(age);
    const poolDelta =
      pile(b, "achievementPool", undefined, key).count -
      pile(a, "achievementPool", undefined, key).count;
    const claimedDelta = b.seats.reduce(
      (sum, seat) =>
        sum + (pile(b, "achievements", seat, key).count - pile(a, "achievements", seat, key).count),
      0,
    );
    const unclaimedRemoved = Math.max(0, -poolDelta - Math.max(0, claimedDelta));
    if (unclaimedRemoved > 0) {
      const junkDelta = pile(b, "junk", undefined, key).count - pile(a, "junk", undefined, key).count;
      if (junkDelta > 0) junkedAges.push(age);
      else movedAges.push(age);
    }
    if (poolDelta > 0) addedAges.push(age);
  }
  if (junkedAges.length) tableDetails.push(`Achievements · Age ${junkedAges.join(", ")} junked`);
  if (movedAges.length)
    tableDetails.push(`Achievements · Age ${movedAges.join(", ")} removed from pool`);
  if (addedAges.length) tableDetails.push(`Achievements · Age ${addedAges.join(", ")} added to pool`);
  const junkedSpecials = (a.store.specialPool ?? []).filter(
    (id) =>
      !(b.store.specialPool ?? []).includes(id) &&
      !b.seats.some((seat) => (b.store.specials[seat] ?? []).includes(id)),
  );
  for (const id of junkedSpecials) {
    tableDetails.push(`Achievements · ${c.special?.[id]?.name ?? promptName(id)} junked`);
  }
  if (b.status.finished) {
    const winners = b.status.winners;
    const winner = winners.length ? `${winners.map((s) => nameOf(after, s)).join(" & ")} won` : "Draw";
    tableDetails.push(`${winner} · ${promptName(b.status.reason ?? "Game over")}`);
  }
  const turnOwner = a.seats[a.store.turn.active];
  if (splitPending && a.pending && turnOwner && actor !== turnOwner) {
    const actorDetails = seatDetails.filter((d) => d.seat === actor).map((d) => d.line);
    const otherDetails = [
      ...seatDetails.filter((d) => d.seat !== actor).map((d) => d.line),
      ...tableDetails,
    ];
    if (otherDetails.length > 0) {
      entry.details = actorDetails;
      const parentCard = promptSource ?? (historyEntry.card ? c.cards[historyEntry.card] : undefined);
      const possessive =
        turnOwner === b.viewer && !after.spectator ? "Your" : `${nameOf(after, turnOwner)}’s`;
      const verb = b.pending ? "continued" : "resolved";
      const resolution: Entry = {
        id: after.streamSeq + 0.5,
        turn: a.store.turn.turnNumber,
        seat: turnOwner,
        text: parentCard ? `${possessive} ${parentCard.name} ${verb}.` : `${possessive} turn ${verb}.`,
        details: otherDetails,
        card: parentCard?.id,
      };
      return [resolution, entry];
    }
  }
  entry.details = [...seatDetails.map((d) => d.line), ...tableDetails];
  return [entry];
}

/** Only human-seat projections are compared. A choice never includes option IDs or answers. */
export function describeMove(before: Game, after: Game, c: Catalog): Entry {
  return buildMoveEntries(before, after, c, false)[0];
}

/** Splits post-choice dogma effects onto the active turn owner so another seat's choice does not claim them. */
export function describeMoves(before: Game, after: Game, c: Catalog): Entry[] {
  return buildMoveEntries(before, after, c, true);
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
  return historyLog(game, c);
}
/** The log from the server's move summaries alone. */
export function historyLog(game: Game, c: Catalog): Entry[] {
  return game.history.map((line, i) => fallback(line, -i - 1, c, game));
}
/**
 * Applies a refreshed view. A single move gets a detailed entry and its animation.
 * When other players made several moves in between, the log falls back to the server's summaries.
 */
export function catchUp(before: Game, next: Game, c: Catalog, entries: Entry[], save = true) {
  if (before.view.matchId !== next.view.matchId)
    return { entries: save ? restoreLog(next, c) : historyLog(next, c), animate: false };
  if (next.streamSeq <= before.streamSeq) return { entries, animate: false };
  if ((next.moves ?? 0) - (before.moves ?? 0) > 1)
    return { entries: historyLog(next, c), animate: false };
  return { entries: appendLog(before, next, c, entries, save), animate: true };
}
/** Adds the latest move to the log. The browser keeps it for this table unless `save` is false. */
export function appendLog(before: Game, next: Game, c: Catalog, entries: Entry[], save = true) {
  const added = describeMoves(before, next, c);
  // Both opening cards become public together.
  const previous = before.view.store.turn.phase === "setup" ? [] : entries;
  const updated = [...added, ...previous];
  if (!save) return updated;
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
