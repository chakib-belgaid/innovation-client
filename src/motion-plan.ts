import type { Entry } from "./log";
import {
  type Catalog,
  type Color,
  type Seat,
  type SetId,
  type View,
  board,
  colors,
  drawSupply,
  icons,
  pile,
  supply,
  supplyAges,
} from "./model";

export type DepartDestination =
  | { kind: "score"; seat: Seat; label: string }
  | { kind: "board"; seat: Seat; color: Color; label: string }
  | { kind: "deck"; age: number; label: string }
  | { kind: "hand"; seat: Seat; label: string }
  | { kind: "zone"; seat: Seat; zone: "forecast" | "safe" | "museum" | "display"; label: string }
  | { kind: "trophy"; seat: Seat; label: string }
  | { kind: "junk"; label: string }
  | { kind: "discard"; label: string };

export type SplayChange = {
  seat: Seat;
  color: Color;
  direction: string;
};

export type MovePlan = {
  choreographed: boolean;
  dogma: boolean;
  meld: boolean;
  drawnAges: { age: number; count: number }[];
  returnedAges: { age: number; count: number }[];
  splayChanges: SplayChange[];
};

export type StageCardItem = {
  id?: string;
  age?: number;
  set: SetId;
  phase: "draw" | "discard";
  actionLabel: string;
  sourceAge?: number;
  dest?: DepartDestination;
};

export type DogmaStagePlan = {
  cardId?: string;
  headline: string;
  draws: StageCardItem[];
  discards: StageCardItem[];
  holdMs: number;
};

export const STAGE_HOLD_MS = 500;
const MAX_STAGE_ITEMS_PER_PHASE = 10;

const splayArrows: Record<string, string> = {
  left: "←",
  right: "→",
  up: "↑",
  aslant: "↗",
};

export function splayCalloutLabel(direction: string): string {
  return direction === "none" ? "Unsplayed" : `Splayed ${splayArrows[direction] ?? direction}`;
}

/** Summarizes deck deltas, splay changes, and whether a move needs choreographed dogma pacing. */
export function buildMovePlan(start: View, end: View, entry: Entry): MovePlan {
  const dogma =
    entry.text.includes(" activated ") ||
    entry.text.includes(" showcased ") ||
    entry.text.includes(" Decree.");
  const meld = entry.text.includes(" melded ") || start.store.turn.phase !== end.store.turn.phase;
  const resolution =
    entry.text.includes(" responded to ") ||
    entry.text.includes(" resolved ") ||
    entry.text.includes(" continued.");
  const drawnAges: { age: number; count: number }[] = [];
  const returnedAges: { age: number; count: number }[] = [];
  for (const age of supplyAges(end)) {
    const delta = drawSupply(start, age) - drawSupply(end, age);
    if (delta > 0) drawnAges.push({ age, count: delta });
    else if (delta < 0) returnedAges.push({ age, count: -delta });
  }
  const splayChanges: SplayChange[] = [];
  for (const seat of end.seats) {
    for (const color of colors) {
      const before = board(start, seat, color).attrs.splay ?? "none";
      const after = board(end, seat, color).attrs.splay ?? "none";
      const afterCount = board(end, seat, color).count;
      if (afterCount > 0 && before !== after) {
        splayChanges.push({ seat, color, direction: after });
      }
    }
  }
  const totalDrawn = drawnAges.reduce((sum, item) => sum + item.count, 0);
  const choreographed =
    dogma || resolution || entry.details.length > 0 || totalDrawn > 1 || returnedAges.length > 0;
  return { choreographed, dogma, meld, drawnAges, returnedAges, splayChanges };
}

/**
 * Infers where a previously visible card went after leaving its old hand or board slot.
 * Only inspects the current viewer's public/owned projection so no hidden information is ever needed.
 */
export function resolveDepartedDestination(
  cardId: string,
  fromZone: string,
  start: View,
  end: View,
  catalog: Catalog,
): DepartDestination {
  const card = catalog.cards[cardId];
  const cardAge = card?.age ?? card?.value;
  const originSeat = (fromZone === "hand" ? end.viewer : fromZone) as Seat;

  // 1. Check if the card is now in the viewer's own score pile.
  if (pile(end, "score", end.viewer).cards?.includes(cardId)) {
    return { kind: "score", seat: end.viewer, label: "Scored" };
  }

  // 2. Check if the card was tucked under a board stack of any seat.
  for (const seat of end.seats) {
    for (const color of colors) {
      const ids = board(end, seat, color).cards ?? [];
      if (ids.includes(cardId) && ids.at(-1) !== cardId) {
        return { kind: "board", seat, color, label: "Tucked" };
      }
    }
  }

  // 3. Check extension zones for the viewer (forecast, museum, display) or safe count increase.
  for (const zone of ["forecast", "museum", "display"] as const) {
    if (pile(end, zone, end.viewer).cards?.includes(cardId)) {
      const label = zone === "forecast" ? "Foreshadowed" : zone === "museum" ? "Museum" : "Display";
      return { kind: "zone", seat: end.viewer, zone, label };
    }
  }
  if (
    end.seats.includes(originSeat) &&
    pile(end, "safe", originSeat).count > pile(start, "safe", originSeat).count
  ) {
    return { kind: "zone", seat: originSeat, zone: "safe", label: "Safeguarded" };
  }

  // 4. Check if it was scored into another seat's score pile (or spectator score pile).
  for (const seat of end.seats) {
    if (seat === end.viewer && pile(end, "score", seat).cards) continue;
    if (pile(end, "score", seat).count > pile(start, "score", seat).count) {
      const backs = pile(end, "score", seat).backs;
      if (!backs || cardAge === undefined || backs.some((b) => b.age === cardAge)) {
        return { kind: "score", seat, label: "Scored" };
      }
    }
  }

  // 5. Check if it was returned to its age supply deck.
  if (cardAge !== undefined && supply(end, cardAge) > supply(start, cardAge)) {
    return { kind: "deck", age: cardAge, label: "Returned" };
  }

  // 6. Check if it was transferred to another player's hand.
  for (const seat of end.seats) {
    if (seat === originSeat) continue;
    if (pile(end, "hand", seat).count > pile(start, "hand", seat).count) {
      return { kind: "hand", seat, label: "Transferred" };
    }
  }

  // 7. Check if it was claimed as an achievement.
  if (cardAge !== undefined) {
    for (const seat of end.seats) {
      if (
        pile(end, "achievements", seat, String(cardAge)).count >
        pile(start, "achievements", seat, String(cardAge)).count
      ) {
        return { kind: "trophy", seat, label: "Claimed" };
      }
    }
    if (
      pile(end, "junk", undefined, String(cardAge)).count >
      pile(start, "junk", undefined, String(cardAge)).count
    ) {
      return { kind: "junk", label: "Junked" };
    }
  }

  return { kind: "discard", label: "Removed" };
}

function knownVisibleIds(view: View): Set<string> {
  const ids = new Set<string>();
  for (const id of pile(view, "hand", view.viewer).cards ?? []) ids.add(id);
  for (const zone of ["score", "forecast", "museum", "display"] as const) {
    for (const id of pile(view, zone, view.viewer).cards ?? []) ids.add(id);
  }
  for (const seat of view.seats) {
    for (const color of colors) {
      for (const id of board(view, seat, color).cards ?? []) ids.add(id);
    }
  }
  return ids;
}

/** Collects expansion sets of newly added face-down card backs per age across hidden piles. */
function addedBackSetsByAge(start: View, end: View): Map<number, SetId[]> {
  const added = new Map<number, SetId[]>();
  const zones = ["hand", "score", "forecast", "safe"] as const;
  for (const seat of end.seats) {
    for (const zone of zones) {
      const afterPile = pile(end, zone, seat);
      if (afterPile.cards?.length || !afterPile.backs?.length) continue;
      const beforePile = pile(start, zone, seat);
      const beforeCounts = new Map<string, number>();
      for (const b of beforePile.backs ?? []) {
        const k = `${b.age}|${b.set}`;
        beforeCounts.set(k, (beforeCounts.get(k) ?? 0) + 1);
      }
      for (const b of afterPile.backs) {
        const k = `${b.age}|${b.set}`;
        const prev = beforeCounts.get(k) ?? 0;
        if (prev > 0) {
          beforeCounts.set(k, prev - 1);
        } else {
          const list = added.get(b.age) ?? [];
          list.push(b.set);
          added.set(b.age, list);
        }
      }
    }
  }
  return added;
}

/**
 * Builds a sequential Draw -> Discard/Return stage plan for multi-draw and draw-and-discard dogmas
 * (such as Alchemy), where cards arrive on the main screen one after another and then wait 500ms
 * after the dogma completes before dismissing.
 */
export function buildDogmaSequence(
  start: View,
  end: View,
  entry: Entry,
  catalog: Catalog,
  plan = buildMovePlan(start, end, entry),
): DogmaStagePlan | null {
  if (!plan.choreographed || start.store.turn.phase === "setup") return null;

  const beforeKnown = knownVisibleIds(start);
  const startHand = pile(start, "hand", end.viewer).cards ?? [];
  const endHand = pile(end, "hand", end.viewer).cards ?? [];
  const endHandSet = new Set(endHand);
  const draws: StageCardItem[] = [];
  const discards: StageCardItem[] = [];
  const accountedDrawByAge = new Map<number, number>();
  const accountedReturnByAge = new Map<number, number>();
  const seenDrawIds = new Set<string>();

  const noteDrawAge = (age?: number) => {
    if (age !== undefined) accountedDrawByAge.set(age, (accountedDrawByAge.get(age) ?? 0) + 1);
  };

  // 1. Cards drawn visibly into the viewer's hand.
  for (const id of endHand) {
    if (beforeKnown.has(id) || seenDrawIds.has(id)) continue;
    const card = catalog.cards[id];
    const age = card?.age ?? card?.value;
    seenDrawIds.add(id);
    noteDrawAge(age);
    draws.push({
      id,
      age,
      set: card?.set ?? "base",
      phase: "draw",
      actionLabel: "Drawn",
      sourceAge: age,
    });
  }

  // 2. Cards drawn directly onto any player's board during a dogma (draw & meld / draw & tuck).
  if (!plan.meld) {
    for (const seat of end.seats) {
      for (const color of colors) {
        const ids = board(end, seat, color).cards ?? [];
        const top = ids.at(-1);
        for (const id of ids) {
          if (beforeKnown.has(id) || seenDrawIds.has(id)) continue;
          const card = catalog.cards[id];
          const age = card?.age ?? card?.value;
          seenDrawIds.add(id);
          noteDrawAge(age);
          draws.push({
            id,
            age,
            set: card?.set ?? "base",
            phase: "draw",
            actionLabel: id === top ? "Drawn & Melded" : "Drawn & Tucked",
            sourceAge: age,
          });
        }
      }
    }
  }

  // 3. Cards drawn directly into viewer's own score/forecast/museum/display zones.
  for (const zone of ["score", "forecast", "museum", "display"] as const) {
    for (const id of pile(end, zone, end.viewer).cards ?? []) {
      if (beforeKnown.has(id) || seenDrawIds.has(id)) continue;
      const card = catalog.cards[id];
      const age = card?.age ?? card?.value;
      seenDrawIds.add(id);
      noteDrawAge(age);
      draws.push({
        id,
        age,
        set: card?.set ?? "base",
        phase: "draw",
        actionLabel:
          zone === "score" ? "Drawn & Scored" : zone === "forecast" ? "Foreshadowed" : "Drawn",
        sourceAge: age,
      });
    }
  }

  // 4. Remaining unseen face-down draws inferred from supply deck deltas + hidden pile backs.
  const newBackSets = addedBackSetsByAge(start, end);
  const deckDeltaAges = new Set(plan.drawnAges.map((item) => item.age));
  let unmatchedVisibleDraws = 0;
  for (const [age, count] of accountedDrawByAge) {
    if (!deckDeltaAges.has(age)) unmatchedVisibleDraws += count;
  }
  for (const item of plan.drawnAges) {
    let remaining = item.count - (accountedDrawByAge.get(item.age) ?? 0);
    if (remaining > 0 && unmatchedVisibleDraws > 0) {
      const overlap = Math.min(remaining, unmatchedVisibleDraws);
      remaining -= overlap;
      unmatchedVisibleDraws -= overlap;
    }
    if (remaining <= 0) continue;
    const setPool = newBackSets.get(item.age) ?? [];
    for (let i = 0; i < remaining; i++) {
      draws.push({
        age: item.age,
        set: setPool.shift() ?? "base",
        phase: "draw",
        actionLabel: "Drawn",
        sourceAge: item.age,
      });
    }
  }

  // 5. Cards that left the viewer's hand (returned, scored, tucked, transferred, junked, etc.).
  const endBoardIds = new Set<string>();
  for (const seat of end.seats) {
    for (const color of colors) {
      for (const id of board(end, seat, color).cards ?? []) endBoardIds.add(id);
    }
  }
  for (const id of startHand) {
    if (endHandSet.has(id)) continue;
    // Skip a normal meld action's single card moving from hand to board.
    if (plan.meld && endBoardIds.has(id)) continue;
    const card = catalog.cards[id];
    const age = card?.age ?? card?.value;
    const dest = resolveDepartedDestination(id, "hand", start, end, catalog);
    if (dest.kind === "deck") {
      accountedReturnByAge.set(dest.age, (accountedReturnByAge.get(dest.age) ?? 0) + 1);
    }
    discards.push({
      id,
      age,
      set: card?.set ?? "base",
      phase: "discard",
      actionLabel: dest.label,
      dest,
    });
  }

  // 6. Remaining unseen returned cards inferred from supply deck increases (avoiding double-counting viewer departures).
  let unaccountedViewerDepartures =
    discards.length - [...accountedReturnByAge.values()].reduce((a, b) => a + b, 0);
  for (const item of plan.returnedAges) {
    let remaining = item.count - (accountedReturnByAge.get(item.age) ?? 0);
    if (remaining > 0 && unaccountedViewerDepartures > 0) {
      const overlap = Math.min(remaining, unaccountedViewerDepartures);
      remaining -= overlap;
      unaccountedViewerDepartures -= overlap;
    }
    if (remaining <= 0) continue;
    for (let i = 0; i < remaining; i++) {
      discards.push({
        age: item.age,
        set: "base",
        phase: "discard",
        actionLabel: "Returned",
        dest: { kind: "deck", age: item.age, label: "Returned" },
      });
    }
  }

  // 7. Alchemy bust case: drew Age 4 cards and hit red, returning all drawn cards + entire hand so net Age 4 delta is 0.
  if (
    plan.dogma &&
    entry.card === "alchemy" &&
    draws.length === 0 &&
    discards.some((d) => d.dest?.kind === "deck")
  ) {
    const castleDraws = Math.floor((icons(start, entry.seat, catalog).castle ?? 0) / 3);
    for (let i = 0; i < Math.min(castleDraws, MAX_STAGE_ITEMS_PER_PHASE); i++) {
      draws.push({
        age: 4,
        set: "base",
        phase: "draw",
        actionLabel: "Drawn · Returned",
        sourceAge: 4,
      });
    }
  }

  const shouldStage = draws.length >= 2 || (plan.dogma && discards.length >= 2);
  if (!shouldStage) return null;

  return {
    cardId: entry.card,
    headline: entry.text,
    draws: draws.slice(0, MAX_STAGE_ITEMS_PER_PHASE),
    discards: discards.slice(0, MAX_STAGE_ITEMS_PER_PHASE),
    holdMs: STAGE_HOLD_MS,
  };
}

const AUTO_STEP_STORAGE_KEY = "innovation.dogmaAutoStep";

/** Whether the user enabled automatic stepping & auto-close for multi-step dogmas (defaults to manual). */
export function dogmaAutoStepEnabled(): boolean {
  try {
    return localStorage.getItem(AUTO_STEP_STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

/** Persists the user's manual vs automatic preference for multi-step dogma stepping. */
export function setDogmaAutoStepEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_STEP_STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    /* Ignore storage failures in private browsing modes. */
  }
}
