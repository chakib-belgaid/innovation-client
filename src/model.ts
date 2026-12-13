export const extensions = ["unseen", "echoes", "cities", "artifacts"] as const;
export type Extension = (typeof extensions)[number];
export type SetId = "base" | Extension;
export const seatOrder = ["you", "bot", "bot2", "bot3"] as const;
export type Seat = (typeof seatOrder)[number];
export const playerName: Record<Seat, string> = { you: "You", bot: "Atlas", bot2: "Sage", bot3: "Iris" };
type PerPlayer<T> = Record<"you" | "bot", T> & Partial<Record<Seat, T>>;
export const colors = ["red", "yellow", "green", "blue", "purple"] as const;
export type Color = (typeof colors)[number];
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
  | { type: "dogma"; color: Color; card: string; endorseCityColor?: Color; endorseJunkCard?: string }
  | { type: "showcase"; dogma: boolean }
  | { type: "achieve"; age: number; fromSafeIndex?: number; required: number }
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
  };
};
export type Snapshot = {
  view: View;
  legalActions: Action[];
  version: number;
  streamSeq: number;
  resolution: { resolutionId: string; choiceIndex: number } | null;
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
export function achievementCount(v: View, seat: Seat, catalog?: Catalog) {
  return (
    achievements(v, seat).reduce((n, p) => n + p.count, 0) +
    (v.store.specials[seat]?.length ?? 0) +
    (v.store.claimedMuseums?.[seat]?.length ?? 0) +
    (catalog ? cityAchievements(v, seat, catalog) : 0)
  );
}
/** Cards are bottom to top. Drawing and counting use exactly the same slot mask. */
export function exposedSlots(catalog: Catalog, id: string, splay: string, top: boolean) {
  const slots = catalog.cards[id].slots;
  return top ? slots : slots.filter(({ slot }) => catalog.visible[splay]?.includes(slot));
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
export function icons(v: View, seat: Seat, catalog: Catalog) {
  const result: Record<string, number> = {};
  for (const { icon } of visibleSlots(v, seat, catalog)) {
    if (icon && icon !== "hex") result[icon] = (result[icon] ?? 0) + 1;
  }
  return result;
}
export function cityAchievements(v: View, seat: Seat, catalog: Catalog) {
  if (!catalog.sets?.cities?.available) return 0;
  const visibleCount = (p: Pile) =>
    !p.attrs.splay || p.attrs.splay === "none" ? Math.min(1, p.count) : p.count;
  const activeOpponents = v.seats.filter(
    (other) => other !== seat && !v.store.eliminated?.includes(other),
  );
  return colors.reduce((total, color) => {
    const stack = board(v, seat, color);
    const cards = stack.cards ?? [];
    if (!cards.some((id) => catalog.cards[id].set === "cities")) return total;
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
// The Echoes score modifier counts the highest visible bonus and one per other bonus.
export function bonusPoints(v: View, seat: Seat, catalog: Catalog) {
  const values = visibleSlots(v, seat, catalog).flatMap((s) =>
    s.icon === "bonus" && s.bonus_points != null ? [s.bonus_points] : [],
  );
  return values.length ? Math.max(...values) + values.length - 1 : 0;
}
export function yourPoints(v: View, c: Catalog) {
  return (pile(v, "score", v.viewer).cards ?? []).reduce(
    (sum, id) => sum + (c.cards[id].age ?? c.cards[id].value),
    bonusPoints(v, v.viewer, c),
  );
}
export function drawSupply(v: View, age: number) {
  return ["deck", "unseenDeck", "echoesDeck"].reduce(
    (sum, zone) => sum + pile(v, zone, undefined, String(age)).count,
    0,
  );
}
export function supply(v: View, age: number) {
  return (
    drawSupply(v, age) +
    pile(v, "citiesDeck", undefined, String(age)).count +
    pile(v, "artifactsDeck", undefined, String(age)).count
  );
}
export function drawnAge(before: View, after: View) {
  return eras.find((age) => drawSupply(before, age) > drawSupply(after, age));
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

export function dogmaPreview(
  effects: Card["effects"],
  ours: number,
  theirs: number,
  other = playerName.bot,
  multiple = false,
) {
  if (ours > theirs) {
    return effects.some((e) => e.kind === "demand")
      ? "Demands apply"
      : multiple
        ? "No share"
        : "Only you";
  }
  const shares = effects.some((e) => e.kind === "non_demand" || e.kind === "echo");
  if (effects.some((e) => e.kind === "compel"))
    return shares ? `${other} shares · Compel applies` : "Compel applies";
  return shares ? `${other} shares` : "No dogma effects";
}
