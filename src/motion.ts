import { useCallback, useLayoutEffect, useRef } from "react";
import { classifyOutcome } from "./endgame-report";
import type { Entry } from "./log";
import { type Catalog, type Game, achievementCount, drawnAge, pile } from "./model";
import { cue } from "./sound";
import "./motion.css";

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const visibleFaces = ".player .layer[data-card], .hand-cards [data-card], .opener[data-card]";
const duration = 440;
type Origin = { box: DOMRect; zone: string };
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
      cards.set(el.dataset.card ?? "", { box: el.getBoundingClientRect(), zone: zone(el) });
    }
  }
  return { game, cards };
}

function temporary(el: HTMLElement, frames: Keyframe[], time: number) {
  el.setAttribute("aria-hidden", "true");
  el.inert = true;
  document.body.append(el);
  const animation = el.animate(frames, { duration: time, easing: "cubic-bezier(.22,.68,.26,1)" });
  animation.onfinish = animation.oncancel = () => el.remove();
}

// Fly a non-interactive copy above scroll containers so the real target never moves out of reach.
function fly(from: DOMRect, to: HTMLElement, back = false) {
  const end = to.getBoundingClientRect();
  const face = to.querySelector<HTMLElement>(".face");
  const ghost = back
    ? document.createElement("span")
    : (face?.cloneNode(true) as HTMLElement | undefined);
  if (!ghost || !end.width || !end.height) return;
  const x = from.left + from.width / 2 - end.left - end.width / 2;
  const y = from.top + from.height / 2 - end.top - end.height / 2;
  ghost.classList.add("flying");
  if (back) ghost.classList.add("card-back");
  Object.assign(ghost.style, {
    left: `${end.x}px`,
    top: `${end.y}px`,
    width: `${end.width}px`,
    height: `${end.height}px`,
  });
  if (face) ghost.style.setProperty("--edge", getComputedStyle(face).getPropertyValue("--edge"));
  const small = from.width < 55;
  temporary(
    ghost,
    [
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
    ],
    duration,
  );
  if (!back) to.animate([{ opacity: 0 }, { opacity: 0, offset: 0.8 }, { opacity: 1 }], { duration });
}
function glint(node: Element | null) {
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
    { duration: 630 },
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
function celebrate(node: Element) {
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
      760 + i * 13,
    );
  }
}

function showMove(previous: Frame, next: Game, entry: Entry, catalog: Catalog) {
  const start = previous.game.view,
    end = next.view;
  const actor = entry.seat;
  const claimed = end.seats.filter(
    (s) => achievementCount(end, s, catalog) > achievementCount(start, s, catalog),
  );
  const draw = drawnAge(start, end);
  const newTurn = start.store.turn.turnNumber !== end.store.turn.turnNumber;
  const dogma = entry.text.includes(" activated ");
  const meld = entry.text.includes(" melded ") || start.store.turn.phase !== end.store.turn.phase;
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
  const deck = draw !== undefined ? document.querySelector(`[data-deck="${draw}"] strong`) : null;
  if (deck) glint(deck);
  const focused = document.querySelector<HTMLElement>(".opponent")?.dataset.player;
  const botHand = document.querySelector<HTMLElement>(".opponent [data-stat=hand]");
  if (deck)
    for (const seat of end.seats) {
      if (seat === end.viewer || pile(end, "hand", seat).count <= pile(start, "hand", seat).count)
        continue;
      const dest =
        seat === focused
          ? botHand
          : document.querySelector<HTMLElement>(`.opponent-tabs [data-player="${seat}"] svg`);
      if (dest) fly(deck.getBoundingClientRect(), dest, true);
    }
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
          { duration: 360, easing: "ease-out" },
        );
      continue;
    }
    if (old?.zone !== area) {
      if (area === "hand")
        target.parentElement?.scrollTo({ left: target.parentElement.scrollWidth, behavior: "instant" });
      const source = old?.box ?? (area === focused && meld ? botHand : deck)?.getBoundingClientRect();
      if (source) fly(source, target);
      else glint(target);
    } else if (dogma && entry.card === id && area === actor) {
      glint(target);
      sealBurst(target, Math.max(150, target.getBoundingClientRect().width * 1.15), 820);
    }
  }
  for (const seat of end.seats) {
    const row =
      seat === end.viewer || seat === focused
        ? `.player[data-player="${seat}"]`
        : `.opponent-tabs [data-player="${seat}"]`;
    if (pile(start, "score", seat).count !== pile(end, "score", seat).count)
      glint(document.querySelector(`${row} [data-stat=score]`));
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

export function useMoveEffects(game: Game | null, entries: Entry[], catalog: Catalog | null) {
  const frame = useRef<Frame | null>(null);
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
      showMove(prior, game, entries[0], catalog);
    }
  }, [game, entries, catalog]);
  return useCallback((before: Game) => {
    frame.current = remember(before);
  }, []);
}
