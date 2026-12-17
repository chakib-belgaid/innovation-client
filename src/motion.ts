import { useCallback, useLayoutEffect, useRef } from "react";
import { classifyOutcome } from "./endgame-report";
import type { Entry } from "./log";
import {
  type Catalog,
  type Game,
  type Seat,
  type SetId,
  achievementCount,
  drawnAge,
  pile,
} from "./model";
import {
  type DepartDestination,
  type DogmaStagePlan,
  buildDogmaSequence,
  buildMovePlan,
  resolveDepartedDestination,
  splayCalloutLabel,
} from "./motion-plan";
import { cue } from "./sound";
import "./motion.css";

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const visibleFaces = ".player .layer[data-card], .hand-cards [data-card], .opener[data-card]";
const baseDuration = 440;
const dogmaDuration = 620;

type Origin = {
  box: DOMRect;
  zone: string;
  face?: HTMLElement;
  edge?: string;
};
type Frame = { game: Game; cards: Map<string, Origin> };

function zone(el: HTMLElement) {
  if (el.matches(".under")) return "covered";
  const seat = el.closest<HTMLElement>(".player")?.dataset.player;
  if (seat) return seat;
  return el.matches(".opener") ? "setup" : "hand";
}

function remember(game: Game): Frame {
  const cards = new Map<string, Origin>();
  if (!reduced()) {
    for (const el of document.querySelectorAll<HTMLElement>(visibleFaces)) {
      const id = el.dataset.card ?? "";
      if (!id) continue;
      const faceEl = el.querySelector<HTMLElement>(".face");
      cards.set(id, {
        box: el.getBoundingClientRect(),
        zone: zone(el),
        face: faceEl ? (faceEl.cloneNode(true) as HTMLElement) : undefined,
        edge: faceEl ? getComputedStyle(faceEl).getPropertyValue("--edge") : undefined,
      });
    }
  }
  return { game, cards };
}

function temporary(el: HTMLElement, frames: Keyframe[], options: number | KeyframeAnimationOptions) {
  el.setAttribute("aria-hidden", "true");
  el.inert = true;
  document.body.append(el);
  const timing: KeyframeAnimationOptions =
    typeof options === "number"
      ? { duration: options, easing: "cubic-bezier(.22,.68,.26,1)" }
      : { easing: "cubic-bezier(.22,.68,.26,1)", ...options };
  const animation = el.animate(frames, timing);
  animation.onfinish = animation.oncancel = () => el.remove();
  return animation;
}

const setShortNames: Record<SetId, string> = {
  base: "Base",
  unseen: "Uns",
  echoes: "Ech",
  cities: "Cit",
  artifacts: "Art",
  figures: "Fig",
};

/** Builds a face-down card back element displaying both its public age and expansion set. */
function createBackElement(age?: number, set: SetId = "base"): HTMLElement {
  const el = document.createElement("span");
  el.className = "card-back";
  el.dataset.set = set;
  if (age !== undefined) el.dataset.age = String(age);
  const art = document.createElement("span");
  art.className = "card-back-art";
  const num = document.createElement("b");
  num.className = "card-back-age";
  num.textContent = age !== undefined ? String(age) : "?";
  art.append(num);
  el.append(art);
  const tag = document.createElement("span");
  tag.className = "card-back-tag";
  tag.textContent = setShortNames[set];
  el.append(tag);
  return el;
}

// Fly a non-interactive copy above scroll containers so the real target never moves out of reach.
function fly(
  from: DOMRect,
  to: HTMLElement,
  options: { back?: boolean; age?: number; set?: SetId; duration?: number; delay?: number } = {},
) {
  const { back = false, age, set = "base", duration = baseDuration, delay = 0 } = options;
  const end = to.getBoundingClientRect();
  const face = to.querySelector<HTMLElement>(".face");
  const ghost = back ? createBackElement(age, set) : (face?.cloneNode(true) as HTMLElement | undefined);
  if (!ghost || !end.width || !end.height) return;
  const x = from.left + from.width / 2 - end.left - end.width / 2;
  const y = from.top + from.height / 2 - end.top - end.height / 2;
  ghost.classList.add("flying");
  Object.assign(ghost.style, {
    left: `${end.x}px`,
    top: `${end.y}px`,
    width: `${end.width}px`,
    height: `${end.height}px`,
  });
  if (face) ghost.style.setProperty("--edge", getComputedStyle(face).getPropertyValue("--edge"));
  const small = from.width < 55;
  const startOpacity = delay > 0 ? 0 : 0.45;
  const frames: Keyframe[] =
    delay > 0
      ? [
          {
            transform: `translate(${x}px,${y}px) scale(${small ? 0.25 : 0.88}) rotate(-6deg)`,
            opacity: startOpacity,
          },
          {
            transform: `translate(${x * 0.68}px,${y * 0.68 - 22}px) scale(${back ? 1.55 : 0.96}) rotate(-2deg)`,
            opacity: 1,
            offset: 0.2,
          },
          {
            transform: `translate(${x * 0.42}px,${y * 0.42 - 34}px) scale(${back ? 1.65 : 0.98}) rotate(3deg)`,
            opacity: 1,
            offset: 0.56,
          },
          { transform: "translate(0,0) scale(1)", opacity: back ? 0 : 1 },
        ]
      : [
          {
            transform: `translate(${x}px,${y}px) scale(${small ? 0.23 : 0.87}) rotate(-7deg)`,
            opacity: 0.45,
          },
          {
            transform: `translate(${x * 0.47}px,${y * 0.47 - 30}px) scale(${back ? 1.7 : 0.91}) rotate(4deg)`,
            opacity: 1,
            offset: 0.46,
          },
          { transform: "translate(0,0) scale(1)", opacity: back ? 0 : 1 },
        ];
  temporary(ghost, frames, { duration, delay, fill: delay > 0 ? "backwards" : "none" });
  if (!back) {
    to.animate([{ opacity: 0 }, { opacity: 0, offset: 0.8 }, { opacity: 1 }], {
      duration,
      delay,
      fill: delay > 0 ? "backwards" : "none",
    });
  }
}

/** Flies a card that vanished from hand/board (returned, scored, tucked, transferred, or junked). */
function flyDeparted(
  origin: Origin,
  dest: DOMRect | null,
  options: { duration?: number; delay?: number } = {},
) {
  const { duration = dogmaDuration, delay = 0 } = options;
  const { box } = origin;
  if (!box.width || !box.height) return;
  const ghost = origin.face ? (origin.face.cloneNode(true) as HTMLElement) : createBackElement();
  ghost.classList.add("flying");
  Object.assign(ghost.style, {
    left: `${box.x}px`,
    top: `${box.y}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
  });
  if (origin.edge) ghost.style.setProperty("--edge", origin.edge);

  if (!dest) {
    temporary(
      ghost,
      [
        { transform: "translate(0,0) scale(1) rotate(0deg)", opacity: 1 },
        { transform: "translate(0,-24px) scale(1.03) rotate(-3deg)", opacity: 0.96, offset: 0.35 },
        { transform: "translate(0,-58px) scale(0.72) rotate(6deg)", opacity: 0 },
      ],
      { duration, delay, fill: "backwards" },
    );
    return;
  }

  const dx = dest.left + dest.width / 2 - (box.left + box.width / 2);
  const dy = dest.top + dest.height / 2 - (box.top + box.height / 2);
  const endScale = dest.width < 60 ? 0.24 : Math.min(0.85, Math.max(0.32, dest.width / box.width));
  temporary(
    ghost,
    [
      { transform: "translate(0,0) scale(1) rotate(0deg)", opacity: 1 },
      {
        transform: `translate(${dx * 0.26}px,${dy * 0.26 - 26}px) scale(0.95) rotate(-4deg)`,
        opacity: 1,
        offset: 0.32,
      },
      {
        transform: `translate(${dx * 0.72}px,${dy * 0.72 - 18}px) scale(${Math.max(endScale, 0.52)}) rotate(3deg)`,
        opacity: 0.92,
        offset: 0.72,
      },
      {
        transform: `translate(${dx}px,${dy}px) scale(${endScale}) rotate(6deg)`,
        opacity: 0,
      },
    ],
    { duration, delay, fill: "backwards" },
  );
}

/** Flies a face-down card back directly between two anchors (e.g., deck → score, hand → deck). */
function flyBackBetween(
  from: DOMRect,
  to: DOMRect,
  options: { age?: number; set?: SetId; duration?: number; delay?: number } = {},
) {
  const { age, set = "base", duration = dogmaDuration, delay = 0 } = options;
  if (!from.width || !from.height || !to.width || !to.height) return;
  const ghost = createBackElement(age, set);
  ghost.classList.add("flying");
  const w = 48;
  const h = 64;
  const startX = from.left + from.width / 2 - w / 2;
  const startY = from.top + from.height / 2 - h / 2;
  const dx = to.left + to.width / 2 - (from.left + from.width / 2);
  const dy = to.top + to.height / 2 - (from.top + from.height / 2);
  Object.assign(ghost.style, {
    left: `${startX}px`,
    top: `${startY}px`,
    width: `${w}px`,
    height: `${h}px`,
  });
  temporary(
    ghost,
    [
      { transform: "translate(0,0) scale(0.55) rotate(-8deg)", opacity: 0 },
      {
        transform: `translate(${dx * 0.38}px,${dy * 0.38 - 30}px) scale(1.06) rotate(4deg)`,
        opacity: 1,
        offset: 0.38,
      },
      {
        transform: `translate(${dx * 0.8}px,${dy * 0.8 - 10}px) scale(0.86) rotate(2deg)`,
        opacity: 0.95,
        offset: 0.78,
      },
      { transform: `translate(${dx}px,${dy}px) scale(0.42) rotate(0deg)`, opacity: 0 },
    ],
    { duration, delay, fill: "backwards" },
  );
}

function glint(node: Element | null, delay = 0) {
  node?.animate(
    [
      { filter: "brightness(1)", transform: "scale(1)" },
      {
        filter: "brightness(1.38) drop-shadow(0 0 7px #ffcf77)",
        transform: "scale(1.045)",
        offset: 0.34,
      },
      { filter: "brightness(1)", transform: "scale(1)" },
    ],
    { duration: 630, delay },
  );
}

function callout(anchor: DOMRect | null, text: string, delay = 0) {
  if (!anchor?.width || !anchor.height) return;
  const pill = document.createElement("span");
  pill.className = "zone-callout";
  pill.textContent = text;
  const x = Math.min(window.innerWidth - 76, Math.max(76, anchor.left + anchor.width / 2));
  const y = Math.max(58, anchor.top + anchor.height * 0.25);
  pill.style.left = `${x}px`;
  pill.style.top = `${y}px`;
  temporary(
    pill,
    [
      { opacity: 0, transform: "translate(-50%, 6px) scale(0.88)" },
      { opacity: 1, transform: "translate(-50%, -6px) scale(1)", offset: 0.18 },
      { opacity: 1, transform: "translate(-50%, -14px) scale(1)", offset: 0.76 },
      { opacity: 0, transform: "translate(-50%, -26px) scale(0.96)" },
    ],
    { duration: 1380, delay, fill: "backwards", easing: "ease-out" },
  );
}

function showDogmaBanner(entry: Entry, catalog: Catalog) {
  for (const stale of document.querySelectorAll(".dogma-banner")) stale.remove();
  const banner = document.createElement("div");
  banner.className = "dogma-banner";
  const toolbarBottom = document.querySelector(".toolbar")?.getBoundingClientRect().bottom ?? 58;
  const playfieldRect = document.querySelector(".playfield")?.getBoundingClientRect();
  banner.style.top = `${Math.round(toolbarBottom + 8)}px`;
  if (playfieldRect && playfieldRect.width > 0) {
    banner.style.left = `${Math.round(playfieldRect.left + playfieldRect.width / 2)}px`;
  }

  if (entry.card && catalog.cards[entry.card]) {
    const img = document.createElement("img");
    img.src = `/art/${entry.card}.webp`;
    img.alt = "";
    banner.append(img);
  }
  const copy = document.createElement("div");
  copy.className = "dogma-banner-copy";
  const head = document.createElement("strong");
  head.textContent = entry.text;
  copy.append(head);
  if (entry.details.length > 0) {
    const chips = document.createElement("div");
    chips.className = "dogma-banner-details";
    for (const detail of entry.details.slice(0, 3)) {
      const chip = document.createElement("span");
      chip.textContent = detail;
      chips.append(chip);
    }
    copy.append(chips);
  }
  banner.append(copy);

  const holdTime = entry.details.length > 1 ? 2900 : 2300;
  temporary(
    banner,
    [
      { opacity: 0, transform: "translate(-50%, -10px) scale(0.96)" },
      { opacity: 1, transform: "translate(-50%, 0) scale(1)", offset: 0.11 },
      { opacity: 1, transform: "translate(-50%, 0) scale(1)", offset: 0.84 },
      { opacity: 0, transform: "translate(-50%, -8px) scale(0.98)" },
    ],
    { duration: holdTime, easing: "cubic-bezier(.22,.68,.26,1)" },
  );
}

function sealBurst(node: Element, size = 160, time = 780) {
  const box = node.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const seal = document.createElement("span");
  seal.className = "dogma-seal";
  seal.style.left = `${box.x + box.width / 2 - size / 2}px`;
  seal.style.top = `${box.y + box.height / 2 - size / 2}px`;
  seal.style.width = `${size}px`;
  seal.style.height = `${size}px`;
  temporary(
    seal,
    [
      { opacity: 0, transform: "scale(0.32) rotate(-28deg)" },
      { opacity: 0.92, transform: "scale(0.95) rotate(8deg)", offset: 0.34 },
      { opacity: 0, transform: "scale(1.38) rotate(42deg)" },
    ],
    time,
  );
}

function celebrate(node: Element, delay = 0) {
  const box = node.getBoundingClientRect();
  sealBurst(node, 118, 720);
  for (let i = 0; i < 14; i++) {
    const spark = document.createElement("i");
    spark.className = "gold-spark";
    spark.style.left = `${box.x + box.width / 2}px`;
    spark.style.top = `${box.y + box.height / 2}px`;
    const angle = (i * Math.PI) / 7,
      r = 32 + (i % 3) * 16;
    temporary(
      spark,
      [
        { opacity: 0, transform: "scale(0)" },
        {
          opacity: 1,
          transform: `translate(${Math.cos(angle) * r * 0.55}px,${Math.sin(angle) * r * 0.55 - 9}px) rotate(45deg)`,
          offset: 0.3,
        },
        {
          opacity: 0,
          transform: `translate(${Math.cos(angle) * r}px,${Math.sin(angle) * r + 17}px) rotate(135deg) scale(.3)`,
        },
      ],
      { duration: 760 + i * 13, delay, fill: delay > 0 ? "backwards" : "none" },
    );
  }
}

function seatSelector(seat: Seat, viewer: Seat, focused?: string) {
  return seat === viewer || seat === focused
    ? `.player[data-player="${seat}"]`
    : `.opponent-tabs [data-player="${seat}"]`;
}

function findDeckAnchor(age?: number, set?: SetId): Element | null {
  if (age === undefined) return null;
  if (set) {
    const exact = document.querySelector(`[data-deck-set="${set}"][data-deck-age="${age}"] strong`);
    if (exact) return exact;
  }
  return document.querySelector(`[data-deck="${age}"] strong`);
}

function destinationElement(dest: DepartDestination, viewer: Seat, focused?: string): Element | null {
  switch (dest.kind) {
    case "deck":
      return findDeckAnchor(dest.age);
    case "score": {
      const row = seatSelector(dest.seat, viewer, focused);
      return document.querySelector(`${row} [data-stat="score"]`) ?? document.querySelector(row);
    }
    case "hand": {
      if (dest.seat === viewer) return document.querySelector(".hand-cards");
      const row = seatSelector(dest.seat, viewer, focused);
      return (
        document.querySelector(`${row} [data-stat="hand"]`) ??
        document.querySelector(`${row} svg`) ??
        document.querySelector(row)
      );
    }
    case "board": {
      const row = seatSelector(dest.seat, viewer, focused);
      return (
        document.querySelector(`${row} .stack[data-color="${dest.color}"]`) ??
        document.querySelector(row)
      );
    }
    case "trophy": {
      const row = seatSelector(dest.seat, viewer, focused);
      return document.querySelector(`${row} [data-stat="trophy"]`) ?? document.querySelector(row);
    }
    case "zone": {
      const row = seatSelector(dest.seat, viewer, focused);
      return document.querySelector(`${row} .extensions-row`) ?? document.querySelector(row);
    }
    case "junk":
    case "discard":
      return null;
  }
}

/** Flies a newly revealed dogma-stepper card in from its matching supply deck. */
export function flyStageCardFromDeck(targetEl: HTMLElement, sourceAge?: number, set: SetId = "base") {
  if (reduced() || document.hidden) return;
  const deckEl = findDeckAnchor(sourceAge, set);
  const slotRect = targetEl.getBoundingClientRect();
  if (!deckEl || !slotRect.width || !slotRect.height) return;
  glint(deckEl);
  const from = deckEl.getBoundingClientRect();
  const ghost = targetEl.cloneNode(true) as HTMLElement;
  ghost.classList.add("flying");
  const dx = from.left + from.width / 2 - (slotRect.left + slotRect.width / 2);
  const dy = from.top + from.height / 2 - (slotRect.top + slotRect.height / 2);
  Object.assign(ghost.style, {
    left: `${slotRect.left}px`,
    top: `${slotRect.top}px`,
    width: `${slotRect.width}px`,
    height: `${slotRect.height}px`,
  });
  if (targetEl.classList.contains("face")) {
    ghost.style.setProperty("--edge", getComputedStyle(targetEl).getPropertyValue("--edge"));
  }
  temporary(
    ghost,
    [
      { transform: `translate(${dx}px,${dy}px) scale(0.32) rotate(-8deg)`, opacity: 0.55 },
      {
        transform: `translate(${dx * 0.42}px,${dy * 0.42 - 24}px) scale(0.95) rotate(3deg)`,
        opacity: 1,
        offset: 0.55,
      },
      { transform: "translate(0,0) scale(1) rotate(0deg)", opacity: 1 },
    ],
    { duration: 360, easing: "cubic-bezier(.22,.68,.26,1)" },
  );
}

/** Flies a discarded or returned dogma-stepper card from the stage toward its destination. */
export function flyStageCardToDest(
  sourceEl: HTMLElement,
  dest: DepartDestination | undefined,
  viewer: Seat,
) {
  if (reduced() || document.hidden) return;
  const slotRect = sourceEl.getBoundingClientRect();
  if (!slotRect.width || !slotRect.height) return;
  const focused = document.querySelector<HTMLElement>(".opponent")?.dataset.player;
  const destEl = dest ? destinationElement(dest, viewer, focused) : null;
  const destRect = destEl?.getBoundingClientRect() ?? null;
  const ghost = sourceEl.cloneNode(true) as HTMLElement;
  ghost.classList.add("flying");
  Object.assign(ghost.style, {
    left: `${slotRect.left}px`,
    top: `${slotRect.top}px`,
    width: `${slotRect.width}px`,
    height: `${slotRect.height}px`,
  });
  if (sourceEl.classList.contains("face")) {
    ghost.style.setProperty("--edge", getComputedStyle(sourceEl).getPropertyValue("--edge"));
  }
  const duration = 420;
  if (destRect) {
    const dx = destRect.left + destRect.width / 2 - (slotRect.left + slotRect.width / 2);
    const dy = destRect.top + destRect.height / 2 - (slotRect.top + slotRect.height / 2);
    temporary(
      ghost,
      [
        { transform: "translate(0,0) scale(1)", opacity: 0.95 },
        { transform: `translate(${dx}px,${dy}px) scale(0.32) rotate(7deg)`, opacity: 0 },
      ],
      { duration, easing: "cubic-bezier(.22,.68,.26,1)" },
    );
    if (destEl) glint(destEl, Math.round(duration * 0.65));
  } else {
    temporary(
      ghost,
      [
        { transform: "translate(0,0) scale(1)", opacity: 0.95 },
        { transform: "translate(0,-42px) scale(0.75) rotate(6deg)", opacity: 0 },
      ],
      { duration, easing: "ease-out" },
    );
  }
}

function showMove(
  previous: Frame,
  next: Game,
  entry: Entry,
  catalog: Catalog,
  onStage?: (stage: DogmaStagePlan | null) => void,
) {
  const start = previous.game.view,
    end = next.view;
  const actor = entry.seat;
  const claimed = end.seats.filter(
    (s) => achievementCount(end, s, catalog) > achievementCount(start, s, catalog),
  );
  const draw = drawnAge(start, end);
  const newTurn = start.store.turn.turnNumber !== end.store.turn.turnNumber;
  const plan = buildMovePlan(start, end, entry);
  const { dogma, meld, choreographed } = plan;

  if (end.status.finished) {
    const { kind } = classifyOutcome(end);
    cue(kind === "win" ? "win" : kind === "loss" ? "loss" : "tie");
  } else if (claimed.length) cue("claim");
  else if (dogma) cue("dogma");
  else if (meld) cue("meld");
  else if (draw !== undefined) cue("draw");
  else if (newTurn) cue("turn");

  const log = document.querySelector(".recent");
  if (log) log.scrollTop = 0;
  if (reduced() || document.hidden) return;

  const focused = document.querySelector<HTMLElement>(".opponent")?.dataset.player;
  const stage = onStage ? buildDogmaSequence(start, end, entry, catalog, plan) : null;
  if (stage) {
    for (const stale of document.querySelectorAll(".dogma-banner")) stale.remove();
    onStage?.(stage);
  } else {
    onStage?.(null);
    if (choreographed) {
      showDogmaBanner(entry, catalog);
    }
  }

  const flightDuration = choreographed ? dogmaDuration : baseDuration;
  const stepDelay = choreographed ? 165 : 0;
  let step = 0;
  const nextDelay = () => (choreographed ? 200 + step++ * stepDelay : 0);

  // Highlight every age deck that lost or gained cards.
  const drawnPool: number[] = [];
  for (const item of plan.drawnAges) {
    const deckEl = findDeckAnchor(item.age);
    if (deckEl) glint(deckEl);
    for (let i = 0; i < Math.min(item.count, 4); i++) drawnPool.push(item.age);
  }
  const deckForAge = (age?: number, set?: SetId) => findDeckAnchor(age, set);
  const primaryDeck = deckForAge(draw);
  const takeDrawnAge = () => drawnPool.shift() ?? draw;

  const botHand = document.querySelector<HTMLElement>(".opponent [data-stat=hand]");

  // Track currently visible cards in the new DOM so we can detect departed cards cleanly.
  const currentVisible = new Set<string>();
  for (const target of document.querySelectorAll<HTMLElement>(visibleFaces)) {
    const id = target.dataset.card ?? "";
    if (id) currentVisible.add(id);
  }

  const stagedDrawIds = new Set(stage?.draws.map((d) => d.id).filter(Boolean) ?? []);
  const stagedDiscardIds = new Set(stage?.discards.map((d) => d.id).filter(Boolean) ?? []);

  // 1. Animate departed cards (skip duplicates already choreographed by the main-screen Dogma Stage).
  const scoredFlowsBySeat = new Map<Seat, number>();
  const transferredToSeat = new Map<Seat, number>();
  const returnedToDeck = new Map<number, number>();

  for (const [id, origin] of previous.cards.entries()) {
    if (origin.zone === "setup" || origin.zone === "covered") continue;
    if (currentVisible.has(id)) continue;
    // Ignore cards that simply went off-screen because the opponent tab switched.
    if (origin.zone !== "hand" && origin.zone !== end.viewer && origin.zone !== focused) {
      continue;
    }
    const dest = resolveDepartedDestination(id, origin.zone, start, end, catalog);
    if (!stagedDiscardIds.has(id)) {
      const delay = nextDelay();
      const targetEl = destinationElement(dest, end.viewer, focused);
      const targetRect = targetEl?.getBoundingClientRect() ?? null;
      flyDeparted(origin, targetRect, { duration: flightDuration, delay });
      if (targetEl) glint(targetEl, delay + flightDuration * 0.65);
      callout(targetRect ?? origin.box, dest.label, delay + (targetRect ? flightDuration * 0.6 : 120));
    }

    if (dest.kind === "score") {
      scoredFlowsBySeat.set(dest.seat, (scoredFlowsBySeat.get(dest.seat) ?? 0) + 1);
    } else if (dest.kind === "hand") {
      transferredToSeat.set(dest.seat, (transferredToSeat.get(dest.seat) ?? 0) + 1);
    } else if (dest.kind === "deck") {
      returnedToDeck.set(dest.age, (returnedToDeck.get(dest.age) ?? 0) + 1);
    }
  }

  // 2. Animate opponent draws from supply decks (when not already choreographed on the Dogma Stage).
  if (primaryDeck && !stage) {
    for (const seat of end.seats) {
      if (seat === end.viewer) continue;
      const gained =
        pile(end, "hand", seat).count -
        pile(start, "hand", seat).count -
        (transferredToSeat.get(seat) ?? 0);
      if (gained <= 0) continue;
      const dest =
        seat === focused
          ? botHand
          : document.querySelector<HTMLElement>(`.opponent-tabs [data-player="${seat}"] svg`);
      if (!dest) continue;
      const flights = Math.min(gained, 4);
      const backs = pile(end, "hand", seat).backs ?? [];
      for (let i = 0; i < flights; i++) {
        const ageForFlight = takeDrawnAge();
        const matchedBack = backs.find((b) => b.age === ageForFlight);
        const deckEl = deckForAge(ageForFlight, matchedBack?.set) ?? primaryDeck;
        const delay = nextDelay();
        fly(deckEl.getBoundingClientRect(), dest, {
          back: true,
          age: ageForFlight,
          set: matchedBack?.set ?? "base",
          duration: flightDuration,
          delay,
        });
      }
      if (choreographed) {
        callout(
          dest.getBoundingClientRect(),
          gained === 1 ? "+1 card" : `+${gained} cards`,
          Math.max(0, (step - 1) * stepDelay + 240),
        );
      }
    }
  }

  // 3. Animate arriving visible cards (drawn to your hand, melded to any board, splayed layers).
  for (const target of document.querySelectorAll<HTMLElement>(visibleFaces)) {
    const id = target.dataset.card ?? "";
    const old = previous.cards.get(id);
    const area = zone(target);
    if (area === "setup") continue;
    // Switching opponent boards must not replay old melds.
    if (
      !old &&
      focused &&
      target.closest(".opponent") &&
      start.piles.some((p) => p.seat === focused && p.zone === "board" && p.cards?.includes(id))
    )
      continue;
    if (area === "covered") {
      const box = target.getBoundingClientRect();
      const origin =
        old?.box ?? target.closest(".stack")?.querySelector(".top")?.getBoundingClientRect();
      if (origin)
        target.animate(
          [{ translate: `${origin.left - box.left}px ${origin.top - box.top}px` }, { translate: "0 0" }],
          { duration: choreographed ? 520 : 360, easing: "ease-out" },
        );
      continue;
    }
    if (old?.zone !== area) {
      if (area === "hand")
        target.parentElement?.scrollTo({ left: target.parentElement.scrollWidth, behavior: "instant" });
      if (stagedDrawIds.has(id)) {
        glint(target, 280);
        continue;
      }
      const cardMeta = catalog.cards[id];
      const cardAge = cardMeta?.age ?? cardMeta?.value;
      const matchingDeck =
        area === "hand"
          ? (deckForAge(cardAge, cardMeta?.set) ?? deckForAge(takeDrawnAge()) ?? primaryDeck)
          : (deckForAge(takeDrawnAge()) ?? primaryDeck);
      const source =
        old?.box ?? (area === focused && meld ? botHand : matchingDeck)?.getBoundingClientRect();
      const delay = nextDelay();
      if (source) {
        fly(source, target, { duration: flightDuration, delay });
        if (choreographed && area === "hand") {
          callout(target.getBoundingClientRect(), "Drawn", delay + flightDuration * 0.65);
        } else if (choreographed && area !== "hand" && !meld) {
          callout(target.getBoundingClientRect(), "Melded", delay + flightDuration * 0.65);
        }
      } else {
        glint(target, delay);
      }
    } else if (dogma && entry.card === id && area === actor) {
      glint(target);
      sealBurst(target, Math.max(150, target.getBoundingClientRect().width * 1.15), 900);
    }
  }

  // 4. Animate unseen opponent hand/deck-to-score and opponent hand-to-deck returns during dogmas.
  if (choreographed && !stage) {
    for (const seat of end.seats) {
      const row = seatSelector(seat, end.viewer, focused);
      const scoreEl = document.querySelector(`${row} [data-stat=score]`);
      const scoreDelta =
        pile(end, "score", seat).count -
        pile(start, "score", seat).count -
        (scoredFlowsBySeat.get(seat) ?? 0);
      if (scoreDelta > 0 && scoreEl) {
        const handShrank = pile(start, "hand", seat).count > pile(end, "hand", seat).count;
        const sourceAge = takeDrawnAge();
        const sourceEl =
          handShrank && seat !== end.viewer
            ? (document.querySelector(`${row} [data-stat=hand]`) ?? deckForAge(sourceAge) ?? primaryDeck)
            : (deckForAge(sourceAge) ??
              primaryDeck ??
              document.querySelector(`${row} [data-stat=hand]`));
        const flights = Math.min(scoreDelta, 3);
        const destRect = scoreEl.getBoundingClientRect();
        const scoreBacks = pile(end, "score", seat).backs ?? [];
        for (let i = 0; i < flights; i++) {
          const delay = nextDelay();
          const back = scoreBacks[scoreBacks.length - 1 - i];
          if (sourceEl) {
            flyBackBetween(sourceEl.getBoundingClientRect(), destRect, {
              age: back?.age ?? sourceAge,
              set: back?.set ?? "base",
              duration: flightDuration,
              delay,
            });
          }
          glint(scoreEl, delay + flightDuration * 0.65);
        }
        callout(
          destRect,
          scoreDelta === 1 ? "+1 Scored" : `+${scoreDelta} Scored`,
          Math.max(240, (step - 1) * stepDelay + 360),
        );
      }

      // Opponent returned cards from hand directly to an age deck.
      if (seat !== end.viewer && pile(start, "hand", seat).count > pile(end, "hand", seat).count) {
        const handEl = document.querySelector(`${row} [data-stat=hand]`) ?? document.querySelector(row);
        if (handEl) {
          for (const item of plan.returnedAges) {
            const remaining = item.count - (returnedToDeck.get(item.age) ?? 0);
            if (remaining <= 0) continue;
            const deckEl = deckForAge(item.age);
            if (!deckEl) continue;
            const flights = Math.min(remaining, 3);
            for (let i = 0; i < flights; i++) {
              const delay = nextDelay();
              flyBackBetween(handEl.getBoundingClientRect(), deckEl.getBoundingClientRect(), {
                age: item.age,
                duration: flightDuration,
                delay,
              });
              glint(deckEl, delay + flightDuration * 0.65);
            }
            returnedToDeck.set(item.age, (returnedToDeck.get(item.age) ?? 0) + flights);
            callout(
              deckEl.getBoundingClientRect(),
              "Returned",
              Math.max(240, (step - 1) * stepDelay + 360),
            );
          }
        }
      }
    }
  }

  // 5. Call out splay changes right on the splayed stacks.
  if (choreographed) {
    for (const splay of plan.splayChanges) {
      const row = seatSelector(splay.seat, end.viewer, focused);
      const stackEl = document.querySelector(`${row} .stack[data-color="${splay.color}"]`);
      if (stackEl) {
        const delay = nextDelay();
        glint(stackEl, delay);
        callout(stackEl.getBoundingClientRect(), splayCalloutLabel(splay.direction), delay + 140);
      }
    }
  }

  for (const seat of end.seats) {
    const row = seatSelector(seat, end.viewer, focused);
    if (pile(start, "score", seat).count !== pile(end, "score", seat).count) {
      glint(document.querySelector(`${row} [data-stat=score]`));
    }
    if (claimed.includes(seat)) {
      const trophy = document.querySelector(`${row} [data-stat=trophy]`);
      if (trophy) {
        glint(trophy);
        celebrate(trophy);
      }
    }
  }
  if (newTurn) glint(document.querySelector(".turn small"));
}

export function useMoveEffects(
  game: Game | null,
  entries: Entry[],
  catalog: Catalog | null,
  onStage?: (stage: DogmaStagePlan | null) => void,
) {
  const frame = useRef<Frame | null>(null);
  const stageHandler = useRef(onStage);
  stageHandler.current = onStage;
  useLayoutEffect(() => {
    const prior = frame.current;
    frame.current = null;
    if (
      prior &&
      game &&
      catalog &&
      game.view.matchId === prior.game.view.matchId &&
      entries[0] &&
      document.querySelector(".table")
    ) {
      showMove(prior, game, entries[0], catalog, stageHandler.current);
    }
  }, [game, entries, catalog]);
  return useCallback((before: Game) => {
    frame.current = remember(before);
  }, []);
}
