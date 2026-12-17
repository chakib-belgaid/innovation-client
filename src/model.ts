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
/** Rules a host can change when dealing a new game. Unset keys keep the ruleset's defaults. */
export type GameRules = {
  /** Achievements a player needs to win. */
  achievements?: number;
  /** The highest age in play. Drawing above it ends the game. */
  maxAge?: number;
};
/** The ruleset's own values, which New Game shows until the host changes them. */
export type RuleDefaults = {
  achievementsByPlayers: Record<string, number>;
  /** Achievements each expansion adds to the base target. */
  targetDelta: Partial<Record<Extension, number>>;
  maxAge: number;
};
/** The ruleset's achievement target for this table, before the host changes it. */
export function defaultTarget(defaults: RuleDefaults, players: number, enabled: readonly Extension[]) {
  return enabled.reduce(
    (sum, id) => sum + (defaults.targetDelta[id] ?? 0),
    defaults.achievementsByPlayers[players] ?? 0,
  );
}
/** Bounds the base ruleset accepts for each setting. */
export const ruleLimits = {
  achievements: { min: 1, max: 12 },
  maxAge: { min: 1, max: 11 },
} as const;
export type Catalog = {
  maxPlayers?: number;
  rules?: RuleDefaults;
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
/** Public metadata about the immediately preceding choice (never includes card or option IDs). */
export type ChoiceOutcome = {
  moves: number;
  seat: Seat;
  prompt: string;
  skipped: boolean;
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
  /** Whether the latest move was a skipped or confirmed choice. */
  lastChoice?: ChoiceOutcome;
  /** Rules the host changed for this table. */
  rules?: GameRules;
  /**
   * The viewer watches without a seat. The view holds only public cards, and `view.viewer` is
   * the host's seat, which the table is laid out from.
   */
  spectator?: true;
  /** The link that lets anyone watch this table, sent only to the host. */
  watchLink?: string;
  /**
   * Seen from the admin dashboard, which watches like a spectator. In a bots-only game it shows
   * every hand. A closed table was left before it ended.
   */
  admin?: { allHands: boolean; closed?: true };
};
/** One table in the admin dashboard. */
export type AdminTable = {
  matchId: string;
  /** Closed tables were left before the game ended. */
  status: "live" | "finished" | "closed";
  players: ({ seat: Seat } & Player)[];
  extensions: Extension[];
  rules?: GameRules;
  moves: number;
  startedAt: number;
  lastMoveAt: number | null;
  finishedAt: number | null;
  winners?: Seat[];
  reason?: string | null;
  botsOnly: boolean;
  watchers: number;
};
export type Play = { matchId: string; seq: number; index: number; selected?: string[] };
/** A finished game to watch back: the opening, then the position after each action. */
export type Replay = { frames: { view: View; line?: string }[] };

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

export type ActiveStackEcho = {
  id: string;
  name: string;
  top: boolean;
  effects: Card["effects"];
};

/** Cards in a stack (bottom to top) with a visible Echo symbol that will execute before dogma. */
export function activeStackEchoes(
  catalog: Catalog,
  stack: readonly string[],
  splay = "none",
): ActiveStackEcho[] {
  return stack.flatMap((id, i) => {
    const card = catalog.cards?.[id];
    if (!card) return [];
    const effects = card.effects.filter((e) => e.kind === "echo");
    if (!effects.length) return [];
    const top = i === stack.length - 1;
    const visible = exposedSlots(catalog, id, splay, top);
    if (!visible.some((slot) => slot.icon === "echo")) return [];
    return [{ id, name: card.name, top, effects }];
  });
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
export function scorePilePoints(v: View, seat: Seat, c: Catalog): number | null {
  const score = pile(v, "score", seat);
  if (seat === v.viewer) {
    return (score.cards ?? []).reduce(
      (sum, id) => sum + (c.cards?.[id]?.age ?? c.cards?.[id]?.value ?? 0),
      0,
    );
  }
  if (score.count === 0) return 0;
  if (score.backs && score.backs.length === score.count) {
    return score.backs.reduce((sum, back) => sum + back.age, 0);
  }
  return null;
}
export function scorePoints(v: View, seat: Seat, c: Catalog): number | null {
  const base = scorePilePoints(v, seat, c);
  if (base === null) return null;
  let total = base + bonusPoints(v, seat, c);
  if (c.sets?.figures?.available && !v.store?.eliminated?.includes(seat)) {
    const counts = icons(v, seat, c);
    for (const opp of activeOpponentsOf(v, seat)) {
      if (hasTopCard(v, opp, "F002")) total -= counts.castle ?? 0;
    }
    if (hasTopCard(v, seat, "F003")) total += effectiveHandCount(v, seat);
    if (hasTopCard(v, seat, "F014")) total += counts.castle ?? 0;
    if (hasTopCard(v, seat, "F030")) total += visibleBoardCards(v, seat);
    if (hasTopCard(v, seat, "F039")) {
      if (seat !== v.viewer && effectiveHandCards(v, seat).length < effectiveHandCount(v, seat)) {
        return null;
      }
      for (const id of effectiveHandCards(v, seat)) {
        total += c.cards?.[id]?.age ?? c.cards?.[id]?.value ?? 0;
      }
    }
    if (hasTopCard(v, seat, "F049") && (counts.factory ?? 0) > 0) {
      total += (counts.factory ?? 0) * achievementCount(v, seat, c);
    }
    if (hasTopCard(v, seat, "F081")) {
      const clocks = counts.clock ?? 0;
      total += clocks * clocks;
    }
    if (hasTopCard(v, seat, "F093")) {
      for (const age of eras) total += pile(v, "junk", undefined, String(age)).count * age;
    }
  }
  return Math.max(0, total);
}
export function yourPoints(v: View, c: Catalog) {
  return scorePoints(v, v.viewer, c) ?? 0;
}
export const deckZoneBySet: Record<SetId, string> = {
  base: "deck",
  unseen: "unseenDeck",
  echoes: "echoesDeck",
  cities: "citiesDeck",
  artifacts: "artifactsDeck",
  figures: "figuresDeck",
};
const drawDeckSets: readonly SetId[] = ["base", "unseen", "echoes"];
export function setSupply(v: View, set: SetId, age: number): number {
  return pile(v, deckZoneBySet[set], undefined, String(age)).count;
}
/** Returns the ordered deck sets present on this table (Base first, followed by enabled/populated extensions). */
export function activeDeckSets(v: View, enabled: readonly Extension[] = []): SetId[] {
  const sets: SetId[] = ["base"];
  for (const ext of extensions) {
    const zone = deckZoneBySet[ext];
    if (enabled.includes(ext) || v.piles.some((p) => p.zone === zone && p.count > 0)) {
      sets.push(ext);
    }
  }
  return sets;
}
/** Whether a standard Draw action at `age` can draw from `set`'s deck. */
export function isDrawDeckSet(set: SetId, age: number): boolean {
  if (age === 0) return set === "figures";
  return drawDeckSets.includes(set);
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
export function parsePrompt(prompt: string): { base: string; cardId?: string } {
  const colon = prompt.indexOf(":");
  if (colon < 0) return { base: prompt };
  const base = prompt.slice(0, colon);
  const cardId = prompt.slice(colon + 1) || undefined;
  return { base, cardId };
}

const promptWordMap: Record<string, string> = {
  yb: "yellow or blue",
  rg: "red or green",
  rb: "red or blue",
  rp: "red or purple",
  ry: "red or yellow",
  gb: "green or blue",
  gp: "green or purple",
  gy: "green or yellow",
  bp: "blue or purple",
  yp: "yellow or purple",
  std: "standard",
  ach: "achievement",
  val: "value",
};
export function promptName(id: string) {
  const base = parsePrompt(id).base;
  const tail = base.split(".").at(-1) ?? base;
  const expanded = tail
    .split("_")
    .map((word) => promptWordMap[word] ?? word)
    .join(" ");
  return expanded.replace(/^./, (c) => c.toUpperCase());
}
export function updatedSelection(choice: Prompt, selected: string[], id: string) {
  if (!choice.options.some((o) => o.id === id && o.enabled)) return selected;
  if (selected.includes(id)) return selected.filter((s) => s !== id);
  if (choice.max === 1) return [id];
  return selected.length < choice.max ? [...selected, id] : selected;
}

const choiceOptionLabels: Record<string, string> = {
  junk3: "Junk Age 3 deck",
  score8_return: "Score an 8 and return cards",
  draw_higher: "Draw a higher card",
  draw_3: "Draw an Age 3 card",
  draw_4: "Draw an Age 4 card",
  draw_11: "Draw an Age 11 card",
  draw_two_10: "Draw two Age 10 cards",
  foreshadow_4: "Foreshadow an Age 4 card",
  draw_foreshadow: "Draw and foreshadow",
  tuck_forecast: "Tuck from Forecast",
  draw_meld_2: "Draw and meld an Age 2 card",
  draw_foreshadow_3: "Draw and foreshadow an Age 3 card",
  junk_safeguard_tops: "Junk and safeguard top cards",
  score_two_secrets: "Score two secrets",
  draw_junk_two_7: "Draw and junk two Age 7 cards",
  exchange_score_junk: "Exchange score pile and junk",
  safeguard_all_pool: "Safeguard all available achievements",
  secrets_to_hand: "Move secrets to hand",
  hand_to_pool: "Move hand to achievements",
  bottoms_to_hand: "Return bottom cards to hand",
  tuck_all_score: "Tuck all score cards",
  score_hand_value: "Score by hand value",
  score_two_8: "Score two Age 8 cards",
  safeguard_two_pool: "Safeguard two achievements",
  safeguard_pool: "Safeguard an achievement",
  draw_safeguard_4: "Draw and safeguard an Age 4 card",
  draw_reveal_higher: "Draw and reveal a higher card",
  achieve_secrets: "Claim secrets as achievements",
  splay_left_exec: "Splay left and execute",
  meld_splay_right: "Meld and splay right",
  splay_up_draw_9: "Splay up and draw an Age 9 card",
  yellow_right_purple_none: "Splay yellow right, unsplay purple",
  purple_right_yellow_none: "Splay purple right, unsplay yellow",
};

export function formatChoiceOption(
  id: string,
  allIds: readonly string[],
  catalog: Catalog,
): string | null {
  const mapped = choiceOptionLabels[id];
  if (mapped) return mapped;
  const poolMatch = id.match(/^(\d+)_(\d+)$/);
  if (poolMatch) {
    const age = poolMatch[1];
    const idx = Number(poolMatch[2]);
    const sameAge = allIds.filter((other) => other.startsWith(`${age}_`)).length;
    return sameAge > 1 ? `Age ${age} (#${idx + 1})` : `Age ${age}`;
  }
  const backMatch = id.match(/^(\d+)_(base|unseen|echoes|cities|artifacts|figures)_(\d+)$/);
  if (backMatch) {
    const idx = Number(backMatch[1]);
    const set = promptName(backMatch[2]);
    const age = backMatch[3];
    const same = allIds.filter((other) => other.endsWith(`_${backMatch[2]}_${age}`)).length;
    return same > 1 ? `Age ${age} (${set} #${idx + 1})` : `Age ${age} (${set})`;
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

export type BoardDogmaLine = {
  seat: Seat;
  name: string;
  count: number;
  summary: string;
};

export type BoardDogmaSummary = {
  cardId: string;
  cardName: string;
  owner: Seat;
  ownerName: string;
  icon: string;
  ownerCount: number;
  echoCount: number;
  lines: BoardDogmaLine[];
};

/** Computes a compact dogma share/demand preview for a stack's top card (from that stack owner's perspective). */
export function summarizeBoardDogma(
  v: View,
  seat: Seat,
  color: Color,
  c: Catalog,
  nameOfSeat: (s: Seat) => string,
): BoardDogmaSummary | null {
  const stack = board(v, seat, color);
  const ids = stack.cards ?? [];
  const topId = ids.at(-1);
  if (!topId) return null;
  const card = c.cards[topId];
  if (!card?.featured) return null;
  const hasDogma = card.effects.some(
    (e) => e.kind === "non_demand" || e.kind === "demand" || e.kind === "compel" || e.kind === "echo",
  );
  if (!hasDogma) return null;
  const icon = card.featured;
  const ownerCount = icons(v, seat, c)[icon] ?? 0;
  const others = (v.seats ?? []).filter((s) => s !== seat && !v.store?.eliminated?.includes(s));
  const echoCount = activeStackEchoes(c, ids, stack.attrs.splay ?? "none").length;
  const lines: BoardDogmaLine[] = others.map((other) => {
    const theirs = icons(v, other, c)[icon] ?? 0;
    const otherName = nameOfSeat(other);
    return {
      seat: other,
      name: otherName,
      count: theirs,
      summary: dogmaPreview(
        card.effects,
        ownerCount,
        theirs,
        otherName,
        others.length > 1,
        isDistant(v, seat, other),
      ),
    };
  });
  return {
    cardId: topId,
    cardName: card.name,
    owner: seat,
    ownerName: nameOfSeat(seat),
    icon,
    ownerCount,
    echoCount,
    lines,
  };
}

export type SpecialProgress = {
  current: number;
  target: number;
  label: string;
  detail?: string;
  /** True when every condition (including compound Age + constraint rules) is satisfied. */
  met?: boolean;
};

const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
};

function parseCountToken(raw: string): number | null {
  const lower = raw.toLowerCase();
  if (lower in WORD_NUMBERS) return WORD_NUMBERS[lower];
  const n = Number(lower);
  return Number.isInteger(n) && n > 0 ? n : null;
}

const ICON_WORDS: Record<string, { key: string; plural: string }> = {
  castle: { key: "castle", plural: "castles" },
  castles: { key: "castle", plural: "castles" },
  crown: { key: "crown", plural: "crowns" },
  crowns: { key: "crown", plural: "crowns" },
  leaf: { key: "leaf", plural: "leaves" },
  leaves: { key: "leaf", plural: "leaves" },
  bulb: { key: "bulb", plural: "bulbs" },
  bulbs: { key: "bulb", plural: "bulbs" },
  factory: { key: "factory", plural: "factories" },
  factories: { key: "factory", plural: "factories" },
  clock: { key: "clock", plural: "clocks" },
  clocks: { key: "clock", plural: "clocks" },
  hex: { key: "hex", plural: "hexes" },
  hexes: { key: "hex", plural: "hexes" },
  echo: { key: "echo", plural: "echoes" },
  echoes: { key: "echo", plural: "echoes" },
  person: { key: "person", plural: "persons" },
  persons: { key: "person", plural: "persons" },
  flag: { key: "flag", plural: "flags" },
  flags: { key: "flag", plural: "flags" },
  fountain: { key: "fountain", plural: "fountains" },
  fountains: { key: "fountain", plural: "fountains" },
};

const SINGLE_TURN_RE = /\b(?:in a single turn|in one turn|on your turn|during a single)\b/i;

function topCardsOf(v: View, seat: Seat, catalog: Catalog): Card[] {
  return colors.flatMap((color) => {
    const top = board(v, seat, color).cards?.at(-1);
    const card = top ? catalog.cards[top] : undefined;
    return card ? [card] : [];
  });
}

function highestTopAge(v: View, seat: Seat, catalog: Catalog): number {
  return topCardsOf(v, seat, catalog).reduce((max, card) => Math.max(max, card.value), 0);
}

function colorVisibleSlots(v: View, seat: Seat, color: Color, catalog: Catalog) {
  const p = board(v, seat, color);
  return (
    p.cards?.flatMap((id, i, ids) =>
      exposedSlots(catalog, id, p.attrs.splay ?? "none", i === ids.length - 1),
    ) ?? []
  );
}

/** Computes live progress toward a board-state special achievement for a seat, or null if not board-trackable. */
export function specialProgress(
  v: View,
  seat: Seat,
  id: string,
  catalog: Catalog,
): SpecialProgress | null {
  const counts = icons(v, seat, catalog);
  const tops = topCardsOf(v, seat, catalog);
  const topAge = highestTopAge(v, seat, catalog);

  // Base set (5)
  if (id === "world") {
    const current = counts.clock ?? 0;
    return { current, target: 12, label: `${current}/12 clocks`, met: current >= 12 };
  }
  if (id === "empire") {
    const missing: string[] = [];
    let met = 0;
    for (const icon of standardIcons) {
      const n = counts[icon] ?? 0;
      if (n >= 3) met += 1;
      else missing.push(`${icon} ${n}/3`);
    }
    return {
      current: met,
      target: standardIcons.length,
      label: `${met}/${standardIcons.length} icons ≥3`,
      detail: missing.length ? missing.join(" · ") : "All icons ≥3",
      met: met >= standardIcons.length,
    };
  }
  if (id === "wonder") {
    const splayed = colors.filter((color) => {
      const dir = board(v, seat, color).attrs.splay ?? "none";
      return dir === "right" || dir === "up" || dir === "aslant";
    }).length;
    return { current: splayed, target: 5, label: `${splayed}/5 colors splayed`, met: splayed >= 5 };
  }
  if (id === "universe") {
    const high = tops.filter((card) => card.value >= 8).length;
    return { current: high, target: 5, label: `${high}/5 top cards ≥8`, met: high >= 5 };
  }
  if (id === "monument") {
    const demands = tops.filter((card) => card.effects.some((e) => e.kind === "demand")).length;
    return { current: demands, target: 4, label: `${demands}/4 demand tops`, met: demands >= 4 };
  }

  // Echoes of the Past (5)
  if (id === "echoes-supremacy") {
    let bestCount = 0;
    let bestIcon = "";
    for (const icon of standardIcons) {
      const qualifying = colors.filter(
        (color) => colorVisibleSlots(v, seat, color, catalog).filter((s) => s.icon === icon).length >= 3,
      ).length;
      if (qualifying > bestCount) {
        bestCount = qualifying;
        bestIcon = icon;
      }
    }
    return {
      current: bestCount,
      target: 4,
      label: `${bestCount}/4 colors ≥3`,
      detail: bestCount > 0 ? `best: ${bestIcon}` : "3+ same icon per color",
      met: bestCount >= 4,
    };
  }
  if (id === "echoes-destiny") {
    const current = pile(v, "forecast", seat).count;
    return { current, target: 5, label: `${current}/5 in Forecast`, met: current >= 5 };
  }
  if (id === "echoes-wealth") {
    const current = visibleSlots(v, seat, catalog).filter((s) => s.icon === "bonus").length;
    return { current, target: 8, label: `${current}/8 bonuses`, met: current >= 8 };
  }
  if (id === "echoes-heritage") {
    let bestCount = 0;
    let bestColor = "";
    for (const color of colors) {
      const hexes = colorVisibleSlots(v, seat, color, catalog).filter((s) => s.icon === "hex").length;
      if (hexes > bestCount) {
        bestCount = hexes;
        bestColor = color;
      }
    }
    return {
      current: bestCount,
      target: 8,
      label: `${bestCount}/8 hexes in 1 color`,
      detail: bestCount > 0 ? `${bestColor} ${bestCount}/8` : undefined,
      met: bestCount >= 8,
    };
  }
  if (id === "echoes-history") {
    let bestCount = 0;
    let bestColor = "";
    for (const color of colors) {
      const p = board(v, seat, color);
      const count = activeStackEchoes(catalog, p.cards ?? [], p.attrs.splay ?? "none").reduce(
        (sum, item) => sum + item.effects.length,
        0,
      );
      if (count > bestCount) {
        bestCount = count;
        bestColor = color;
      }
    }
    return {
      current: bestCount,
      target: 4,
      label: `${bestCount}/4 echoes in 1 color`,
      detail: bestCount > 0 ? `${bestColor} ${bestCount}/4` : undefined,
      met: bestCount >= 4,
    };
  }

  // The Unseen (5)
  if (id === "unseen-confidence") {
    const secrets = pile(v, "safe", seat).count;
    return {
      current: secrets,
      target: 4,
      label: `${secrets}/4 secrets`,
      detail: topAge >= 5 ? "Age 5+ top ✓" : `top Age ${topAge}/5`,
      met: secrets >= 4 && topAge >= 5,
    };
  }
  if (id === "unseen-zen") {
    const oddTops = tops.filter((card) => card.value % 2 === 1).length;
    return {
      current: Math.min(topAge, 6),
      target: 6,
      label: `Age ${topAge}/6 top`,
      detail:
        oddTops === 0 && tops.length > 0
          ? "No odd tops ✓"
          : `${oddTops} odd top${oddTops === 1 ? "" : "s"}`,
      met: topAge >= 6 && tops.length > 0 && oddTops === 0,
    };
  }
  if (id === "unseen-anonymity") {
    const stdCount = achievements(v, seat).reduce((n, p) => n + p.count, 0);
    return {
      current: Math.min(topAge, 7),
      target: 7,
      label: `Age ${topAge}/7 top`,
      detail:
        stdCount === 0
          ? "0 std. achievements ✓"
          : `${stdCount} std. achievement${stdCount === 1 ? "" : "s"}`,
      met: topAge >= 7 && stdCount === 0,
    };
  }
  if (id === "unseen-mystery") {
    const colorCount = colors.filter((color) => board(v, seat, color).count > 0).length;
    return {
      current: Math.min(topAge, 9),
      target: 9,
      label: `Age ${topAge}/9 top`,
      detail: colorCount < 5 ? `${colorCount}/4 colors ✓` : "5 colors (need <5)",
      met: topAge >= 9 && colorCount < 5,
    };
  }

  // Remaining expansion specials (e.g. 5th Unseen special, Cities specials): derive only unambiguous
  // persistent board/zone thresholds from catalog descriptions.
  const desc = catalog.special?.[id]?.description;
  if (!desc || SINGLE_TURN_RE.test(desc)) return null;
  const primary = desc.split(", or claim via")[0] ?? desc;

  // Unseen-style compound rule: "Age N+" top card + "no X" constraint (e.g. no hand / no score / no splay).
  const ageGateMatch = primary.match(/\b(?:age|value)\s*(\d+)\b/i);
  if (ageGateMatch && /\bno\b|\bzero\b|\bempty\b/i.test(primary)) {
    const targetAge = Number(ageGateMatch[1]);
    if (Number.isInteger(targetAge) && targetAge > 0) {
      if (/\bhand\b/i.test(primary)) {
        const handCount = pile(v, "hand", seat).count;
        return {
          current: Math.min(topAge, targetAge),
          target: targetAge,
          label: `Age ${topAge}/${targetAge} top`,
          detail: handCount === 0 ? "Empty hand ✓" : `${handCount} in hand`,
          met: topAge >= targetAge && handCount === 0,
        };
      }
      if (/\bscore\b|\bpoints?\b/i.test(primary)) {
        const scoreCount = pile(v, "score", seat).count;
        return {
          current: Math.min(topAge, targetAge),
          target: targetAge,
          label: `Age ${topAge}/${targetAge} top`,
          detail: scoreCount === 0 ? "0 scored cards ✓" : `${scoreCount} in score pile`,
          met: topAge >= targetAge && scoreCount === 0,
        };
      }
      if (/\bsplay(?:ed)?\b/i.test(primary)) {
        const splayed = colors.filter(
          (color) => (board(v, seat, color).attrs.splay ?? "none") !== "none",
        ).length;
        return {
          current: Math.min(topAge, targetAge),
          target: targetAge,
          label: `Age ${topAge}/${targetAge} top`,
          detail: splayed === 0 ? "No splays ✓" : `${splayed} splayed`,
          met: topAge >= targetAge && splayed === 0,
        };
      }
    }
  }

  const forecastMatch = primary.match(
    /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:or more\s+)?cards?\s+in\s+(?:your\s+)?forecast\b/i,
  );
  if (forecastMatch) {
    const target = parseCountToken(forecastMatch[1]);
    if (target) {
      const current = pile(v, "forecast", seat).count;
      return { current, target, label: `${current}/${target} in Forecast`, met: current >= target };
    }
  }

  const safeMatch = primary.match(
    /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:or more\s+)?(?:cards?|secrets?)\s+in\s+(?:your\s+)?safe\b/i,
  );
  if (safeMatch) {
    const target = parseCountToken(safeMatch[1]);
    if (target) {
      const current = pile(v, "safe", seat).count;
      return { current, target, label: `${current}/${target} in Safe`, met: current >= target };
    }
  }

  const bonusPtsMatch = primary.match(
    /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen)\s+(?:or more\s+)?bonus\s+points?\b/i,
  );
  if (bonusPtsMatch) {
    const target = parseCountToken(bonusPtsMatch[1]);
    if (target) {
      const current = bonusPoints(v, seat, catalog);
      return { current, target, label: `${current}/${target} bonus pts`, met: current >= target };
    }
  }

  const bonusCountMatch = primary.match(
    /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:or more\s+)?(?:visible\s+)?bonuses?\b/i,
  );
  if (bonusCountMatch) {
    const target = parseCountToken(bonusCountMatch[1]);
    if (target) {
      const current = visibleSlots(v, seat, catalog).filter((s) => s.icon === "bonus").length;
      return { current, target, label: `${current}/${target} bonuses`, met: current >= target };
    }
  }

  const citiesMatch = primary.match(
    /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:or more\s+)?(?:top\s+)?cit(?:y|ies)\b/i,
  );
  if (citiesMatch) {
    const target = parseCountToken(citiesMatch[1]);
    if (target) {
      const current = tops.filter((card) => card.set === "cities").length;
      return { current, target, label: `${current}/${target} top cities`, met: current >= target };
    }
  }

  const iconMatch = primary.match(
    /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen)\s+(?:or more\s+)?(?:visible\s+)?(castles?|crowns?|leaves|leaf|bulbs?|factor(?:y|ies)|clocks?|hex(?:es)?|echo(?:es)?|persons?|flags?|fountains?)\b/i,
  );
  if (iconMatch) {
    const target = parseCountToken(iconMatch[1]);
    const mapped = ICON_WORDS[iconMatch[2].toLowerCase()];
    if (target && mapped) {
      const current =
        mapped.key === "hex"
          ? visibleSlots(v, seat, catalog).filter((s) => s.icon === "hex").length
          : (counts[mapped.key] ?? 0);
      return { current, target, label: `${current}/${target} ${mapped.plural}`, met: current >= target };
    }
  }

  return null;
}
