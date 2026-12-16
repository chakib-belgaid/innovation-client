import type { Entry } from "./log";
import {
  type Catalog,
  type Color,
  type Seat,
  type View,
  board,
  colors,
  drawSupply,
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
