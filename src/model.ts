export const extensions = ["unseen", "echoes"] as const;
export type Extension = (typeof extensions)[number];
export type SetId = "base" | Extension;
export type Seat = "you" | "bot";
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
  featured: string;
  slots: { slot: string; icon: string; motif?: string; bonus_points?: number | null }[];
  effects: { kind: string; text: string }[];
};
export type Glyph = { silhouette: string; detail?: string };
export type Catalog = {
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
  | { type: "dogma"; color: Color; card: string }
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
    specials: Record<Seat, string[]>;
    specialPool: string[];
    meldCommitted: Record<Seat, boolean>;
  };
};
export type Snapshot = {
  view: View;
  legalActions: Action[];
  version: number;
  streamSeq: number;
  resolution: { resolutionId: string; choiceIndex: number } | null;
};
export type Game = Snapshot & { history: string[]; extensions?: Extension[] };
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
export function achievementCount(v: View, seat: Seat) {
  return achievements(v, seat).reduce((n, p) => n + p.count, 0) + (v.store.specials[seat]?.length ?? 0);
}
/** Cards are bottom to top. Drawing and counting use exactly the same slot mask. */
export function exposedSlots(catalog: Catalog, id: string, splay: string, top: boolean) {
  const slots = catalog.cards[id].slots;
  return top ? slots : slots.filter(({ slot }) => catalog.visible[splay]?.includes(slot));
}

export function icons(v: View, seat: Seat, catalog: Catalog) {
  const result: Record<string, number> = {};
  for (const color of colors) {
    const p = board(v, seat, color);
    p.cards?.forEach((id, i, ids) => {
      for (const { icon } of exposedSlots(catalog, id, p.attrs.splay ?? "none", i === ids.length - 1)) {
        if (icon && icon !== "hex") result[icon] = (result[icon] ?? 0) + 1;
      }
    });
  }
  return result;
}
export function needsBot(g: Snapshot) {
  return !g.view.status.finished && g.legalActions.length === 0;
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

export function dogmaPreview(effects: Card["effects"], ours: number, theirs: number) {
  if (ours > theirs) {
    return effects.some((e) => e.kind === "demand") ? "Demands apply" : "Only you";
  }
  return effects.some((e) => e.kind === "non_demand") ? "Atlas shares" : "No dogma effects";
}
