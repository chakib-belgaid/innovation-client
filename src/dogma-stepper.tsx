import { ChevronRight, FastForward, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { CardBack, Face, useCards } from "./cards";
import type { Seat } from "./model";
import { flyStageCardFromDeck, flyStageCardToDest } from "./motion";
import {
  type DogmaStagePlan,
  type StageCardItem,
  dogmaAutoStepEnabled,
  setDogmaAutoStepEnabled,
} from "./motion-plan";
import { cue } from "./sound";

const DRAW_AUTO_DELAY_MS = 340;
const DISCARD_AUTO_DELAY_MS = 300;
const PHASE_GAP_MS = 200;

export type ActiveDogmaStage = DogmaStagePlan & {
  key: number;
};

/**
 * Interactive multi-step Dogma player for multi-draw / draw-then-discard dogmas (such as Alchemy).
 * Defaults to manual step-by-step control so the user advances each step and decides when to close,
 * with an accessible toggle switch to enable automatic stepping and 500ms post-completion auto-close.
 */
export function DogmaStepper({
  stage,
  viewer,
  onClose,
}: {
  stage: ActiveDogmaStage;
  viewer: Seat;
  onClose: () => void;
}) {
  const catalog = useCards();
  const switchId = useId();
  const steps = useMemo<StageCardItem[]>(
    () => [...stage.draws, ...stage.discards],
    [stage.draws, stage.discards],
  );
  const totalSteps = steps.length;
  const drawCount = stage.draws.length;

  const [revealedCount, setRevealedCount] = useState(1);
  const [autoMode, setAutoMode] = useState(() => dogmaAutoStepEnabled());
  const [sweptIndices, setSweptIndices] = useState<Set<number>>(() => new Set());
  const slotRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const animatedUpTo = useRef(0);
  const stageRef = useRef<HTMLElement>(null);

  // Center over the playfield cleanly.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const playfieldRect = document.querySelector(".playfield")?.getBoundingClientRect();
    if (playfieldRect && playfieldRect.width > 0) {
      el.style.left = `${Math.round(playfieldRect.left + playfieldRect.width / 2)}px`;
      el.style.top = `${Math.round(playfieldRect.top + playfieldRect.height * 0.45)}px`;
    }
  }, []);

  // Launch flying card animations for newly revealed step(s).
  useEffect(() => {
    const prev = animatedUpTo.current;
    if (revealedCount <= prev) return;
    animatedUpTo.current = revealedCount;

    const sweepTimers: number[] = [];
    for (let idx = prev; idx < revealedCount; idx++) {
      const step = steps[idx];
      if (!step) continue;
      const slotEl = slotRefs.current.get(idx);
      const cardEl = slotEl?.querySelector<HTMLElement>(".face, .card-back-face") ?? slotEl;
      if (step.phase === "draw") {
        if (cardEl) flyStageCardFromDeck(cardEl, step.sourceAge ?? step.age, step.set);
        cue("draw");
      } else {
        const timer = window.setTimeout(() => {
          setSweptIndices((current) => {
            const next = new Set(current);
            next.add(idx);
            return next;
          });
          if (cardEl) flyStageCardToDest(cardEl, step.dest, viewer);
        }, 160);
        sweepTimers.push(timer);
      }
    }
    return () => {
      for (const id of sweepTimers) window.clearTimeout(id);
    };
  }, [revealedCount, steps, viewer]);

  const allRevealed = revealedCount >= totalSteps;

  // Automatic stepping & 500ms hold-then-dismiss when Auto mode is toggled on.
  useEffect(() => {
    if (!autoMode) return;
    if (allRevealed) {
      const closeTimer = window.setTimeout(onClose, stage.holdMs);
      return () => window.clearTimeout(closeTimer);
    }
    const nextStep = steps[revealedCount];
    const switchingPhase = revealedCount === drawCount && drawCount > 0;
    const baseStepMs = nextStep?.phase === "draw" ? DRAW_AUTO_DELAY_MS : DISCARD_AUTO_DELAY_MS;
    const delay = baseStepMs + (switchingPhase ? PHASE_GAP_MS : 0);
    const stepTimer = window.setTimeout(() => {
      setRevealedCount((n) => Math.min(totalSteps, n + 1));
    }, delay);
    return () => window.clearTimeout(stepTimer);
  }, [autoMode, allRevealed, revealedCount, drawCount, totalSteps, stage.holdMs, onClose, steps]);

  const advance = useCallback(() => {
    if (revealedCount < totalSteps) {
      setRevealedCount((n) => Math.min(totalSteps, n + 1));
    } else {
      onClose();
    }
  }, [revealedCount, totalSteps, onClose]);

  const revealAll = useCallback(() => {
    setRevealedCount(totalSteps);
  }, [totalSteps]);

  const toggleAutoMode = useCallback((next: boolean) => {
    setAutoMode(next);
    setDogmaAutoStepEnabled(next);
  }, []);

  // Keyboard shortcuts while the stepper is open and no modal dialog is active.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (document.querySelector("dialog[open]")) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "ArrowRight" || event.key === "Enter" || event.key === " ") {
        if (target?.closest("button") && event.key !== "ArrowRight") return;
        event.preventDefault();
        advance();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [advance, onClose]);

  const currentPhase: "draw" | "discard" | "hold" = allRevealed
    ? "hold"
    : revealedCount <= drawCount && drawCount > 0
      ? "draw"
      : "discard";
  const phaseLabel =
    currentPhase === "hold"
      ? "Complete"
      : currentPhase === "draw"
        ? "Drawing cards"
        : "Discarding / Returning";
  const nextStep = steps[revealedCount];
  const nextButtonLabel = allRevealed
    ? "Done"
    : nextStep?.phase === "discard"
      ? "Next: Discard"
      : "Next step";

  const setSlotRef = (index: number) => (node: HTMLDivElement | null) => {
    if (node) slotRefs.current.set(index, node);
    else slotRefs.current.delete(index);
  };

  const renderSlot = (item: StageCardItem, flatIndex: number) => {
    const arrived = flatIndex < revealedCount;
    const swept = sweptIndices.has(flatIndex);
    const hasCard = Boolean(item.id && catalog.cards[item.id]);
    return (
      <div
        key={`${item.phase}-${flatIndex}-${item.id ?? item.age ?? "x"}`}
        ref={setSlotRef(flatIndex)}
        className="dogma-stage-slot"
        data-kind={item.phase}
        data-card={item.id}
        data-age={item.age}
        data-set={item.set}
        data-arrived={arrived ? "true" : "false"}
        data-swept={swept ? "true" : undefined}
      >
        <div className="dogma-stage-card">
          {arrived ? (
            hasCard && item.id ? (
              <Face id={item.id} />
            ) : (
              <CardBack age={item.age} set={item.set} />
            )
          ) : (
            <span className="dogma-stage-placeholder" aria-hidden="true">
              {flatIndex + 1}
            </span>
          )}
        </div>
        <span className="dogma-stage-pill" data-kind={item.phase}>
          {arrived ? item.actionLabel : item.phase === "draw" ? "Next draw" : "Pending"}
        </span>
      </div>
    );
  };

  return (
    <section
      ref={stageRef}
      className="dogma-stage"
      aria-label="Dogma steps"
      data-phase={currentPhase}
      data-mode={autoMode ? "auto" : "manual"}
      data-hold-ms={stage.holdMs}
    >
      <div className="dogma-stage-head">
        {stage.cardId && catalog.cards[stage.cardId] && <img src={`/art/${stage.cardId}.webp`} alt="" />}
        <div className="dogma-stage-title">
          <strong>{stage.headline}</strong>
          <span className="dogma-stage-phase">{phaseLabel}</span>
          <span className="dogma-stage-step-count">
            Step <b>{Math.min(revealedCount, totalSteps)}</b>/{totalSteps}
          </span>
        </div>
        <div className="dogma-stage-controls">
          <label className="dogma-stage-auto-switch" htmlFor={switchId}>
            <input
              id={switchId}
              type="checkbox"
              role="switch"
              aria-checked={autoMode}
              {...({ switch: "" } as Record<string, string>)}
              checked={autoMode}
              onChange={(e) => toggleAutoMode(e.currentTarget.checked)}
            />
            <span>Auto</span>
          </label>
          <button
            type="button"
            className="circle dogma-stage-close"
            aria-label="Close dogma steps"
            title="Close (Esc)"
            onClick={onClose}
          >
            <X />
          </button>
        </div>
      </div>

      {stage.draws.length > 0 && (
        <div className="dogma-stage-section" data-kind="draw">
          <div className="dogma-stage-section-label">
            Drawn ({Math.min(revealedCount, stage.draws.length)}/{stage.draws.length})
          </div>
          <div className="dogma-stage-row">{stage.draws.map((item, i) => renderSlot(item, i))}</div>
        </div>
      )}

      {stage.discards.length > 0 && (
        <div
          className="dogma-stage-section"
          data-kind="discard"
          data-pending={revealedCount <= drawCount && drawCount > 0 ? "true" : undefined}
        >
          <div className="dogma-stage-section-label">
            Discarded / Returned ({Math.max(0, revealedCount - drawCount)}/{stage.discards.length})
          </div>
          <div className="dogma-stage-row">
            {stage.discards.map((item, j) => renderSlot(item, drawCount + j))}
          </div>
        </div>
      )}

      <div className="dogma-stage-footer">
        <span className="dogma-stage-hint">
          {autoMode
            ? allRevealed
              ? "Closing automatically…"
              : "Auto-stepping…"
            : allRevealed
              ? "Review the cards, then close when ready."
              : "Press Next step (or Space / Enter) to continue."}
        </span>
        <div className="dogma-stage-actions">
          {!allRevealed && (
            <button
              type="button"
              className="dogma-stage-skip"
              onClick={revealAll}
              title="Reveal all remaining steps"
            >
              <FastForward />
              Reveal all
            </button>
          )}
          <button type="button" className="gold dogma-stage-next" onClick={advance}>
            {nextButtonLabel}
            {!allRevealed && <ChevronRight />}
          </button>
        </div>
      </div>
    </section>
  );
}
