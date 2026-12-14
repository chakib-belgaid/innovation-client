export const extensions = ["unseen", "echoes", "cities", "artifacts", "figures"] as const;
export type Extension = (typeof extensions)[number];
export type SetId = "base" | Extension;
export const decreeIds = [
  "figures-war",
  "figures-trade",
  "figures-expansion",
  "figures-rivalry",
  "figures-advancement",
] as const;
export type DecreeId = (typeof decreeIds)[number];
export const seatOrder = ["you", "bot", "bot2", "bot3"] as const;
export type Seat = (typeof seatOrder)[number];
export const playerName: Record<Seat, string> = { you: "You", bot: "Atlas", bot2: "Sage", bot3: "Iris" };
type PerPlayer<T> = Record<"you" | "bot", T> & Partial<Record<Seat, T>>;
export const colors = ["red", "yellow", "green", "blue", "purple"] as const;
export type Color = (typeof colors)[number];
const standardIcons = ["castle", "crown", "leaf", "bulb", "factory", "clock"] as const;
export const specials = ["wonder", "empire", "universe", "world", "monument"] as const;
export type Special = (typeof specials)[number];
export const eras = Array.from({ length: 11 }, (_, i) => i + 1);
export type Card = {
  set: SetId;
  id: string;
  name: string;
  color: Color;
  value: number;
  age?: number;
  featured: string | null;
  slots: {
    slot: string;
    icon: string | null;
    motif?: string;
    search_icon?: string | null;
    bonus_points?: number | null;
  }[];
  effects: { kind: string; text: string }[];
};
export type Glyph = { silhouette: string; detail?: string };
export type Catalog = {
  maxPlayers?: number;
  sets: Record<SetId, { available: number; total: number }>;
  special: Record<string, { set: SetId; name: string; description: string }>;
  decrees?: Record<DecreeId, { name: string; color: Color }>;
  cards: Record<string, Card>;
  glyphs: Record<string, Glyph>;
  motifs: Record<string, Glyph>;
  visible: Record<string, string[]>;
};
export type Pile = {
  zone: string;
  seat?: Seat;
  key?: string;
  count: number;
  cards?: string[];
  backs?: { age: number; set: SetId }[];
  attrs: { splay?: string };
};
export type Prompt = {
  prompt: string;
  min: number;
  max: number;
  ordered: boolean;
  options: { id: string; enabled: boolean }[];
};
export type Action =
  | { type: "draw"; age: number }
  | { type: "initial_meld" | "meld"; card: string }
  | {
      type: "dogma";
      color: Color;
      card: string;
      boardOwner?: Seat;
      endorseCityColor?: Color;
      endorseJunkCard?: string;
      auspice?: boolean;
      parley?: boolean;
    }
  | { type: "showcase"; dogma: boolean }
  | { type: "decree"; decreeId: DecreeId }
  | { type: "achieve"; age: number; fromSafeIndex?: number; fromBoardColor?: Color; required: number }
  | { type: "answer"; choice: Prompt };
export type View = {
  matchId: string;
  viewer: Seat;
  seats: Seat[];
  piles: Pile[];
  status: { finished: boolean; winners: Seat[]; reason: string | null };
  pending: { own: boolean; seat: Seat; prompt: string } | null;
  store: {
    turn: { phase: "setup" | "playing"; active: number; actionsRemaining: number; turnNumber: number };
    target: number;
    specials: PerPlayer<string[]>;
    eliminated?: Seat[];
    specialPool: string[];
    meldCommitted: PerPlayer<boolean>;
    claimedMuseums?: Partial<Record<Seat, string[]>>;
    museumSupply?: number;
    decrees?: Partial<Record<DecreeId, Seat | null>>;
    age0Introduced?: boolean;
    actionsCompletedThisTurn?: number;
  };
};
export type Snapshot = {
  view: View;
  legalActions: Action[];
  version: number;
  streamSeq: number;
  resolution: { resolutionId: string; choiceIndex: number } | null;
};
export type SeatActionCounts = {
  draws: number;
  melds: number;
  dogmas: number;
  achieves: number;
  showcases: number;
  decrees: number;
};
export type SeatSummary = {
  points?: number;
  scoreCards?: number;
  bonusPoints?: number;
  actions: SeatActionCounts;
};
export type MatchSummary = {
  startedAt: number;
  finishedAt: number;
  seats: Partial<Record<Seat, SeatSummary>>;
};
/** "open" is an invited seat that nobody has claimed yet. */
export type Player = { name: string; kind: "human" | "bot" | "open" };
export type Game = Snapshot & {
  history: string[];
  extensions?: Extension[];
  /** Names from the viewer's perspective: the viewer is always "You". */
  players?: Partial<Record<Seat, Player>>;
  /** Unclaimed invite links, sent only to the host. */
  invites?: Partial<Record<Seat, string>>;
  /** Moves made at this table, so a browser can tell when it missed some. */
  moves?: number;
  /** Post-match telemetry and revealed final scores, attached strictly after finish. */
  summary?: MatchSummary;
};
export type Play = { matchId: string; seq: number; index: number; selected?: string[] };

export function pile(v: View, zone: string, seat?: Seat, key?: string): Pile {
  return (
    v.piles.find((p) => p.zone === zone && p.seat === seat && p.key === key) ?? {
      zone,
      seat,
      key,
      count: 0,
      attrs: {},
    }
  );
}
export function board(v: View, seat: Seat, color: Color) {
  return pile(v, "board", seat, color);
}
export function achievements(v: View, seat: Seat) {
  return v.piles.filter((p) => p.zone === "achievements" && p.seat === seat && p.count > 0);
}
function hasTopCard(v: View, seat: Seat, cardId: string) {
  if (v.store?.eliminated?.includes(seat)) return false;
  return colors.some((color) => board(v, seat, color).cards?.at(-1) === cardId);
}
function isSharedHandActive(v: View, seat: Seat) {
  const turn = v.store?.turn;
  if (turn?.phase !== "playing" || v.status?.finished) return false;
  if (v.seats?.[turn.active] !== seat) return false;
  if ((v.store.actionsCompletedThisTurn ?? 0) !== 0) return false;
  return hasTopCard(v, seat, "F074");
}
function activeOpponentsOf(v: View, seat: Seat) {
  return (v.seats ?? []).filter((other) => other !== seat && !v.store?.eliminated?.includes(other));
}
function effectiveHandCards(v: View, seat: Seat) {
  const cards = [...(pile(v, "hand", seat).cards ?? [])];
  if (isSharedHandActive(v, seat)) {
    for (const opp of activeOpponentsOf(v, seat)) {
      cards.push(...(pile(v, "hand", opp).cards ?? []));
    }
  }
  return cards;
}
function effectiveHandCount(v: View, seat: Seat) {
  let count = pile(v, "hand", seat).count;
  if (isSharedHandActive(v, seat)) {
    for (const opp of activeOpponentsOf(v, seat)) count += pile(v, "hand", opp).count;
  }
  return count;
}
export function heldDecrees(v: View, seat: Seat) {
  return Object.values(v.store?.decrees ?? {}).filter((owner) => owner === seat).length;
}
export function achievementCount(v: View, seat: Seat, catalog?: Catalog) {
  return (
    achievements(v, seat).reduce((n, p) => n + p.count, 0) +
    (v.store?.specials?.[seat]?.length ?? 0) +
    (v.store?.claimedMuseums?.[seat]?.length ?? 0) +
    heldDecrees(v, seat) +
    (catalog ? cityAchievements(v, seat, catalog) + figureAchievements(v, seat, catalog) : 0)
  );
}
/** Cards are bottom to top. Drawing and counting use exactly the same slot mask. */
export function exposedSlots(catalog: Catalog, id: string, splay: string, top: boolean) {
  const slots = catalog.cards?.[id]?.slots ?? [];
  return top ? slots : slots.filter(({ slot }) => catalog.visible?.[splay]?.includes(slot));
}

function visibleSlots(v: View, seat: Seat, catalog: Catalog) {
  return colors.flatMap((color) => {
    const p = board(v, seat, color);
    return (
      p.cards?.flatMap((id, i, ids) =>
        exposedSlots(catalog, id, p.attrs.splay ?? "none", i === ids.length - 1),
      ) ?? []
    );
  });
}
function rawIcons(v: View, seat: Seat, catalog: Catalog) {
  const result: Record<string, number> = {};
  for (const { icon } of visibleSlots(v, seat, catalog)) {
    if (icon && icon !== "hex") result[icon] = (result[icon] ?? 0) + 1;
  }
  return result;
}
export function icons(v: View, seat: Seat, catalog: Catalog) {
  const raw = rawIcons(v, seat, catalog);
  if (!catalog.sets?.figures?.available || v.store?.eliminated?.includes(seat)) return raw;
  const result = { ...raw };
  const add = (icon: string, n: number) => {
    if (n > 0) result[icon] = (result[icon] ?? 0) + n;
  };
  if (hasTopCard(v, seat, "F002") && raw.castle) {
    add("castle", raw.castle);
    add("factory", raw.castle);
  }
  if (hasTopCard(v, seat, "F026") && (raw.castle ?? 0) >= 2) {
    const delta = Math.floor((raw.castle ?? 0) / 2);
    for (const icon of standardIcons) {
      if (icon !== "castle" && (raw[icon] ?? 0) > 0) add(icon, delta);
    }
  }
  if (hasTopCard(v, seat, "F060") && raw.crown) {
    add("crown", raw.crown * 2);
  }
  if (hasTopCard(v, seat, "F064") && raw.bulb) {
    add("bulb", raw.bulb);
    add("clock", raw.bulb);
  }
  if (hasTopCard(v, seat, "F073")) {
    const hand = effectiveHandCount(v, seat);
    if (hand > 0) {
      for (const icon of standardIcons) {
        if ((raw[icon] ?? 0) > 0) add(icon, hand);
      }
    }
  }
  return result;
}
function visibleBoardCards(v: View, seat: Seat) {
  return colors.reduce((sum, color) => {
    const p = board(v, seat, color);
    return sum + (!p.attrs.splay || p.attrs.splay === "none" ? Math.min(1, p.count) : p.count);
  }, 0);
}
export function cityAchievements(v: View, seat: Seat, catalog: Catalog) {
  if (!catalog.sets?.cities?.available) return 0;
  const visibleCount = (p: Pile) =>
    !p.attrs.splay || p.attrs.splay === "none" ? Math.min(1, p.count) : p.count;
  const activeOpponents = activeOpponentsOf(v, seat);
  return colors.reduce((total, color) => {
    const stack = board(v, seat, color);
    const cards = stack.cards ?? [];
    if (!cards.some((id) => catalog.cards?.[id]?.set === "cities")) return total;
    const canCountFlags = activeOpponents.every(
      (other) => visibleCount(board(v, other, color)) <= visibleCount(stack),
    );
    const slots = cards.flatMap((id, i) =>
      exposedSlots(catalog, id, stack.attrs.splay ?? "none", i === cards.length - 1),
    );
    return (
      total +
      slots.filter(({ icon }) => icon === "fountain" || (icon === "flag" && canCountFlags)).length
    );
  }, 0);
}
export function figureAchievements(v: View, seat: Seat, catalog: Catalog) {
  if (!catalog.sets?.figures?.available || v.store?.eliminated?.includes(seat)) return 0;
  let total = 0;
  const activeOpponents = activeOpponentsOf(v, seat);
  if (hasTopCard(v, seat, "F044")) {
    for (const color of colors) {
      if (board(v, seat, color).attrs.splay !== "right") continue;
      if (activeOpponents.every((opp) => board(v, opp, color).attrs.splay !== "right")) total++;
    }
  }
  const counts = icons(v, seat, catalog);
  if (hasTopCard(v, seat, "F066")) {
    total += Math.floor((counts.leaf ?? 0) / 7);
  }
  if (hasTopCard(v, seat, "F071")) {
    const oppCounts = activeOpponents.map((opp) => icons(v, opp, catalog));
    for (const icon of standardIcons) {
      const mine = counts[icon] ?? 0;
      if (mine > 0 && oppCounts.every((o) => mine >= 2 * (o[icon] ?? 0))) total++;
    }
  }
  if (hasTopCard(v, seat, "F082")) {
    const vals = new Set<number>();
    for (const id of pile(v, "score", seat).cards ?? []) {
      const card = catalog.cards?.[id];
      if (!card) continue;
      const age = card.age ?? card.value;
      if (age > 6) vals.add(age);
    }
    if (hasTopCard(v, seat, "F039")) {
      for (const id of effectiveHandCards(v, seat)) {
        const card = catalog.cards?.[id];
        if (!card) continue;
        const age = card.age ?? card.value;
        if (age > 6) vals.add(age);
      }
    }
    if (hasTopCard(v, seat, "F093")) {
      for (const age of eras) {
        if (age > 6 && pile(v, "junk", undefined, String(age)).count > 0) vals.add(age);
      }
    }
    total += vals.size;
  }
  if (hasTopCard(v, seat, "F086")) {
    total += Math.floor((counts.person ?? 0) / 2);
  }
  return total;
}
// The Echoes/Cities/Figures score modifier counts the highest visible bonus and one per other bonus.
export function bonusPoints(v: View, seat: Seat, catalog: Catalog) {
  const values = visibleSlots(v, seat, catalog).flatMap((s) =>
    s.icon === "bonus" && s.bonus_points != null ? [s.bonus_points] : [],
  );
  return values.length ? Math.max(...values) + values.length - 1 : 0;
}
export function yourPoints(v: View, c: Catalog) {
  let total = (pile(v, "score", v.viewer).cards ?? []).reduce(
    (sum, id) => sum + (c.cards?.[id]?.age ?? c.cards?.[id]?.value ?? 0),
    bonusPoints(v, v.viewer, c),
  );
  if (c.sets?.figures?.available && !v.store?.eliminated?.includes(v.viewer)) {
    const counts = icons(v, v.viewer, c);
    for (const opp of activeOpponentsOf(v, v.viewer)) {
      if (hasTopCard(v, opp, "F002")) total -= counts.castle ?? 0;
    }
    if (hasTopCard(v, v.viewer, "F003")) total += effectiveHandCount(v, v.viewer);
    if (hasTopCard(v, v.viewer, "F014")) total += counts.castle ?? 0;
    if (hasTopCard(v, v.viewer, "F030")) total += visibleBoardCards(v, v.viewer);
    if (hasTopCard(v, v.viewer, "F039")) {
      for (const id of effectiveHandCards(v, v.viewer)) {
        total += c.cards?.[id]?.age ?? c.cards?.[id]?.value ?? 0;
      }
    }
    if (hasTopCard(v, v.viewer, "F049") && (counts.factory ?? 0) > 0) {
      total += (counts.factory ?? 0) * achievementCount(v, v.viewer, c);
    }
    if (hasTopCard(v, v.viewer, "F081")) {
      const clocks = counts.clock ?? 0;
      total += clocks * clocks;
    }
    if (hasTopCard(v, v.viewer, "F093")) {
      for (const age of eras) total += pile(v, "junk", undefined, String(age)).count * age;
    }
  }
  return Math.max(0, total);
}
export function supplyAges(v: View) {
  return v.store?.age0Introduced || pile(v, "figuresDeck", undefined, "0").count > 0
    ? [0, ...eras]
    : eras;
}
export function drawSupply(v: View, age: number) {
  if (age === 0) return pile(v, "figuresDeck", undefined, "0").count;
  return ["deck", "unseenDeck", "echoesDeck"].reduce(
    (sum, zone) => sum + pile(v, zone, undefined, String(age)).count,
    0,
  );
}
export function supply(v: View, age: number) {
  if (age === 0) return pile(v, "figuresDeck", undefined, "0").count;
  return (
    drawSupply(v, age) +
    pile(v, "citiesDeck", undefined, String(age)).count +
    pile(v, "artifactsDeck", undefined, String(age)).count +
    pile(v, "figuresDeck", undefined, String(age)).count
  );
}
export function drawnAge(before: View, after: View) {
  return supplyAges(after).find((age) => drawSupply(before, age) > drawSupply(after, age));
}
// Pending choices can belong to a different player from the active turn.
export function actingSeat(v: View): Seat {
  if (v.pending) return v.pending.seat;
  if (v.store.turn.phase === "setup") return v.seats.find((s) => !v.store.meldCommitted[s]) ?? v.viewer;
  return v.seats[v.store.turn.active];
}
export function opponents(v: View) {
  return v.seats.filter((s) => s !== v.viewer && !v.store.eliminated?.includes(s));
}
export function isDistant(v: View, a: Seat, b: Seat) {
  if (a === b) return false;
  const active = (v.seats ?? []).filter((s) => !v.store?.eliminated?.includes(s));
  if (active.length < 4) return false;
  const ia = active.indexOf(a);
  const ib = active.indexOf(b);
  if (ia < 0 || ib < 0) return false;
  const diff = Math.abs(ia - ib);
  return Math.min(diff, active.length - diff) > 1;
}
export function needsBot(g: Snapshot) {
  return !g.view.status.finished && g.legalActions.length === 0;
}
export function nameOf(g: Game, seat: Seat) {
  return g.players?.[seat]?.name ?? (seat === g.view.viewer ? "You" : playerName[seat]);
}
/** Whoever has this table open may advance a bot. A person's move must come from that person. */
export function botTurn(g: Game) {
  return needsBot(g) && (g.players?.[actingSeat(g.view)]?.kind ?? "bot") === "bot";
}
/** Other people sit at this table, so their moves must reach this browser. */
export function shared(g: Game) {
  return Object.entries(g.players ?? {}).some(([seat, p]) => seat !== g.view.viewer && p.kind !== "bot");
}
export function promptName(id: string) {
  return (id.split(".").at(-1) ?? id).replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
}
export function updatedSelection(choice: Prompt, selected: string[], id: string) {
  if (!choice.options.some((o) => o.id === id && o.enabled)) return selected;
  if (selected.includes(id)) return selected.filter((s) => s !== id);
  if (choice.max === 1) return [id];
  return selected.length < choice.max ? [...selected, id] : selected;
}

export function formatChoiceOption(
  id: string,
  allIds: readonly string[],
  catalog: Catalog,
): string | null {
  const poolMatch = id.match(/^(\d+)_(\d+)$/);
  if (poolMatch) {
    const age = poolMatch[1];
    const idx = Number(poolMatch[2]);
    const sameAge = allIds.filter((other) => other.startsWith(`${age}_`)).length;
    return sameAge > 1 ? `Age ${age} (#${idx + 1})` : `Age ${age}`;
  }
  const stdMatch = id.match(/^std:(\d+)$/);
  if (stdMatch) return `Age ${stdMatch[1]}`;
  const spMatch = id.match(/^sp:(.+)$/);
  if (spMatch) return catalog.special?.[spMatch[1]]?.name ?? promptName(spMatch[1]);
  return null;
}

export function dogmaPreview(
  effects: Card["effects"],
  ours: number,
  theirs: number,
  other = playerName.bot,
  multiple = false,
  distant = false,
) {
  if (ours > theirs) {
    if (effects.some((e) => e.kind === "demand")) {
      return distant ? `Demands apply (${other} may Parley)` : "Demands apply";
    }
    if (!effects.some((e) => e.kind === "non_demand" || e.kind === "echo")) return "No dogma effects";
    return multiple ? "No share" : "Only you";
  }
  const shares = effects.some((e) => e.kind === "non_demand" || e.kind === "echo");
  const shareText = distant ? `${other} may Parley to share` : `${other} shares`;
  if (effects.some((e) => e.kind === "compel"))
    return shares ? `${shareText} · Compel applies` : "Compel applies";
  return shares ? shareText : "No dogma effects";
}
