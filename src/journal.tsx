import { ChevronLeft, ChevronRight, ScrollText, Search, X } from "lucide-react";
import { type CSSProperties, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Face, useCards } from "./cards";
import {
  type Entry,
  type LogFilterCategory,
  type Segment,
  detailSegments,
  entryTextSegments,
  filterEntries,
  peelCardSuffix,
} from "./log";
import type { Seat, View } from "./model";
import { Emblem } from "./players";
import "./journal.css";

const SIDEBAR_LIMIT = 25;
const HOVER_OPEN_DELAY_MS = 200;
const HOVER_CLOSE_DELAY_MS = 120;
const HOVERCARD_WIDTH = 316;
const HOVERCARD_EST_HEIGHT = 360;

type HoverPreview = {
  cardId: string;
  left: number;
  top: number;
};

type HoverHandlers = {
  previewId: string;
  activeCardId: string | null;
  onEnter: (cardId: string, anchor: HTMLElement, pointerType?: string) => void;
  onLeave: () => void;
  onDismiss: () => void;
};

function computeHoverPosition(rect: DOMRect): { left: number; top: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const gap = 12;
  const pad = 12;
  const preferLeft = rect.left > vw * 0.55 || rect.right + gap + HOVERCARD_WIDTH > vw - pad;
  let left = preferLeft ? rect.left - HOVERCARD_WIDTH - gap : rect.right + gap;
  if (left < pad) left = Math.min(vw - HOVERCARD_WIDTH - pad, rect.right + gap);
  left = Math.max(pad, Math.min(left, vw - HOVERCARD_WIDTH - pad));
  const centeredTop = rect.top + rect.height / 2 - HOVERCARD_EST_HEIGHT / 2;
  const top = Math.max(pad, Math.min(centeredTop, vh - HOVERCARD_EST_HEIGHT - pad));
  return { left: Math.round(left), top: Math.round(top) };
}

function useCardHoverPreview() {
  const previewId = useId();
  const [preview, setPreview] = useState<HoverPreview | null>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const activeRef = useRef(false);

  const clearTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const dismiss = useCallback(() => {
    clearTimers();
    activeRef.current = false;
    setPreview(null);
  }, [clearTimers]);

  const scheduleShow = useCallback(
    (cardId: string, anchor: HTMLElement, pointerType?: string) => {
      if (pointerType === "touch") return;
      if (window.matchMedia?.("(hover: none)").matches) return;
      clearTimers();
      const showNow = () => {
        const { left, top } = computeHoverPosition(anchor.getBoundingClientRect());
        activeRef.current = true;
        setPreview({ cardId, left, top });
      };
      if (activeRef.current) {
        showNow();
      } else {
        openTimerRef.current = window.setTimeout(() => {
          openTimerRef.current = null;
          showNow();
        }, HOVER_OPEN_DELAY_MS);
      }
    },
    [clearTimers],
  );

  const scheduleHide = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      activeRef.current = false;
      setPreview(null);
    }, HOVER_CLOSE_DELAY_MS);
  }, []);

  const keepOpen = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  // Sync top-layer native popover state without moving focus (WCAG 1.4.13).
  useEffect(() => {
    const el = popRef.current;
    if (!el || typeof el.showPopover !== "function") return;
    if (preview) {
      try {
        if (!el.matches(":popover-open")) el.showPopover();
      } catch {
        // Ignore if element is detached or already open.
      }
    } else {
      try {
        if (el.matches(":popover-open")) el.hidePopover();
      } catch {
        // Ignore if already hidden.
      }
    }
  }, [preview]);

  // Dismiss hovercard on Escape without closing an underlying modal.
  useEffect(() => {
    if (!preview) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      dismiss();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [preview, dismiss]);

  // Keep hovercard hoverable (WCAG 1.4.13) via DOM pointer listeners on the popover ref.
  useEffect(() => {
    const el = popRef.current;
    if (!el) return;
    el.addEventListener("pointerenter", keepOpen);
    el.addEventListener("pointerleave", scheduleHide);
    return () => {
      el.removeEventListener("pointerenter", keepOpen);
      el.removeEventListener("pointerleave", scheduleHide);
    };
  }, [keepOpen, scheduleHide]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  const handlers: HoverHandlers = useMemo(
    () => ({
      previewId,
      activeCardId: preview?.cardId ?? null,
      onEnter: scheduleShow,
      onLeave: scheduleHide,
      onDismiss: dismiss,
    }),
    [previewId, preview?.cardId, scheduleShow, scheduleHide, dismiss],
  );

  return { preview, previewId, popRef, handlers };
}

function LogHovercard({
  preview,
  previewId,
  popRef,
}: {
  preview: HoverPreview | null;
  previewId: string;
  popRef: React.RefObject<HTMLDivElement | null>;
}) {
  const { cards } = useCards();
  const valid = Boolean(preview && cards[preview.cardId]);
  return (
    <div
      ref={popRef}
      id={previewId}
      popover="manual"
      role="tooltip"
      className="log-hovercard"
      data-visible={valid || undefined}
      style={
        preview
          ? ({ "--hc-left": `${preview.left}px`, "--hc-top": `${preview.top}px` } as CSSProperties)
          : undefined
      }
    >
      {preview && cards[preview.cardId] && <Face id={preview.cardId} full />}
    </div>
  );
}

function LinkedText({
  segments,
  inspect,
  hover,
}: {
  segments: Segment[];
  inspect?: (cardId: string) => void;
  hover?: HoverHandlers;
}) {
  const { cards } = useCards();
  const nodes: React.ReactNode[] = [];
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    const cardId = segment.card;
    const card = cardId ? cards[cardId] : undefined;
    if (cardId && card && inspect) {
      const next = segments[i + 1];
      let suffix = "";
      let nextRemainder: Segment | null = null;
      if (next && !next.card) {
        const peeled = peelCardSuffix(next.text);
        if (peeled.suffix) {
          suffix = peeled.suffix;
          if (peeled.rest) {
            nextRemainder = { offset: next.offset + peeled.suffix.length, text: peeled.rest };
          }
          i += 1;
        }
      }
      const button = (
        <button
          key={`${segment.offset}-${cardId}`}
          type="button"
          className="log-card-link"
          data-set={card.set}
          aria-label={`Read ${segment.text}`}
          aria-describedby={hover?.activeCardId === cardId ? hover.previewId : undefined}
          onPointerEnter={(e) => hover?.onEnter(cardId, e.currentTarget, e.pointerType)}
          onPointerLeave={() => hover?.onLeave()}
          onFocus={(e) => {
            if (e.currentTarget.matches(":focus-visible")) hover?.onEnter(cardId, e.currentTarget);
          }}
          onBlur={() => hover?.onLeave()}
          onClick={() => {
            hover?.onDismiss();
            inspect(cardId);
          }}
        >
          {segment.text}
        </button>
      );
      if (suffix) {
        nodes.push(
          <span key={`cluster-${segment.offset}-${cardId}`} className="log-card-cluster">
            {button}
            <span className="log-card-suffix">{suffix}</span>
          </span>,
        );
      } else {
        nodes.push(button);
      }
      if (nextRemainder) {
        nodes.push(<span key={nextRemainder.offset}>{nextRemainder.text}</span>);
      }
    } else {
      nodes.push(<span key={segment.offset}>{segment.text}</span>);
    }
  }
  return <>{nodes}</>;
}

const MILESTONE_RE = /\b(?:claimed|won|victory)\b/i;

export function Entries({
  entries,
  inspect,
  hover,
}: {
  entries: Entry[];
  inspect?: (cardId: string) => void;
  hover?: HoverHandlers;
}) {
  const catalog = useCards();
  return (
    <ol className="entries">
      {entries.map((e, i) => {
        const card = e.card ? catalog.cards[e.card] : undefined;
        const prevTurn = i > 0 ? entries[i - 1].turn : undefined;
        const showTurn = e.turn !== undefined && e.turn !== prevTurn;
        const turnBoundary = i > 0 && showTurn;
        const milestone = MILESTONE_RE.test(e.text);
        return (
          <li
            key={e.id}
            className={e.seat}
            data-player={e.seat}
            data-turn-start={turnBoundary || undefined}
            data-same-turn={!showTurn && e.turn !== undefined ? "true" : undefined}
            data-milestone={milestone || undefined}
          >
            <span className="actor" aria-hidden="true">
              <Emblem seat={e.seat} />
            </span>
            <div className="entry-body">
              {showTurn && (
                <small className="turn-label">{e.turn === 0 ? "Opening" : `Turn ${e.turn}`}</small>
              )}
              <p>
                <LinkedText segments={entryTextSegments(e, catalog)} inspect={inspect} hover={hover} />
              </p>
              {e.details.map((detail) => (
                <span className="consequence" key={detail}>
                  <LinkedText
                    segments={detailSegments(detail, catalog)}
                    inspect={inspect}
                    hover={hover}
                  />
                </span>
              ))}
            </div>
            {e.card &&
              (inspect && card ? (
                <button
                  type="button"
                  className="log-card-thumb"
                  data-set={card.set}
                  aria-label={`View ${card.name} card`}
                  aria-describedby={hover?.activeCardId === card.id ? hover.previewId : undefined}
                  onPointerEnter={(e) => hover?.onEnter(card.id, e.currentTarget, e.pointerType)}
                  onPointerLeave={() => hover?.onLeave()}
                  onFocus={(e) => {
                    if (e.currentTarget.matches(":focus-visible"))
                      hover?.onEnter(card.id, e.currentTarget);
                  }}
                  onBlur={() => hover?.onLeave()}
                  onClick={() => {
                    hover?.onDismiss();
                    inspect(card.id);
                  }}
                >
                  <img alt="" src={`/art/${e.card}.webp`} />
                </button>
              ) : (
                <img alt="" src={`/art/${e.card}.webp`} />
              ))}
          </li>
        );
      })}
    </ol>
  );
}

export function HistoryPanel({
  entries,
  seats,
  name,
  inspect,
}: {
  entries: Entry[];
  seats: Seat[];
  name: (seat: Seat) => string;
  inspect: (cardId: string) => void;
}) {
  const catalog = useCards();
  const [query, setQuery] = useState("");
  const [seat, setSeat] = useState<Seat | "all">("all");
  const [category, setCategory] = useState<LogFilterCategory>("all");
  const { preview, previewId, popRef, handlers } = useCardHoverPreview();

  const filtered = useMemo(
    () => filterEntries(entries, { query, seat, category }, catalog),
    [entries, query, seat, category, catalog],
  );
  const isFiltered = query.trim().length > 0 || seat !== "all" || category !== "all";
  const reset = () => {
    setQuery("");
    setSeat("all");
    setCategory("all");
  };

  if (entries.length === 0) {
    return <p>Choose an opening card to begin.</p>;
  }

  return (
    <div className="history-panel">
      <div className="history-controls">
        <div className="history-search-wrap">
          <Search className="history-search-icon" aria-hidden="true" />
          <input
            type="search"
            className="history-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search cards, moves, or turns…"
            aria-label="Search match history"
          />
          {query && (
            <button
              type="button"
              className="history-search-clear"
              aria-label="Clear search"
              onClick={() => setQuery("")}
            >
              <X aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="history-filters">
          <fieldset className="history-filter-group" aria-label="Filter by player">
            <button
              type="button"
              className="history-pill"
              aria-pressed={seat === "all"}
              onClick={() => setSeat("all")}
            >
              All players
            </button>
            {seats.map((s) => (
              <button
                key={s}
                type="button"
                className="history-pill"
                data-player={s}
                aria-pressed={seat === s}
                onClick={() => setSeat(s)}
              >
                <Emblem seat={s} />
                {name(s)}
              </button>
            ))}
          </fieldset>
          <fieldset className="history-filter-group" aria-label="Filter by event type">
            {(
              [
                ["all", "All moves"],
                ["dogma", "Dogmas & Echoes"],
                ["achievement", "Achievements"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className="history-pill"
                aria-pressed={category === value}
                onClick={() => setCategory(value)}
              >
                {label}
              </button>
            ))}
          </fieldset>
        </div>
        {isFiltered && (
          <div className="history-status">
            <span>
              Showing {filtered.length} of {entries.length} moves
            </span>
            <button type="button" className="history-reset" onClick={reset}>
              Reset filters
            </button>
          </div>
        )}
      </div>
      {filtered.length === 0 ? (
        <div className="history-empty">
          <p>No moves match your current filters.</p>
          <button type="button" className="history-reset" onClick={reset}>
            Show all moves
          </button>
        </div>
      ) : (
        <Entries entries={filtered} inspect={inspect} hover={handlers} />
      )}
      <LogHovercard preview={preview} previewId={previewId} popRef={popRef} />
    </div>
  );
}

export function Journal({
  entries,
  pending,
  open,
  inspect,
  name,
  collapsed = false,
  unread = 0,
  onToggleCollapse,
}: {
  entries: Entry[];
  pending: View["pending"];
  open: () => void;
  inspect: (cardId: string) => void;
  name: (seat: Seat) => string;
  collapsed?: boolean;
  unread?: number;
  onToggleCollapse?: () => void;
}) {
  const { preview, previewId, popRef, handlers } = useCardHoverPreview();
  // A prompt belongs only to the current position. Never save it as an outcome.
  const recent = entries.slice(0, SIDEBAR_LIMIT);
  if (pending && recent[0]) {
    const hint = pending.own ? "Choose how to respond." : `Waiting for ${name(pending.seat)}.`;
    recent[0] = { ...recent[0], details: [...recent[0].details, hint] };
  }
  const hasMore = entries.length > SIDEBAR_LIMIT;
  const unreadLabel = unread > 99 ? "99+" : String(unread);
  const unreadSuffix = unread > 0 ? ` (${unread} new move${unread === 1 ? "" : "s"})` : "";

  return (
    <aside className="journal" aria-label="Game log" data-collapsed={collapsed || undefined}>
      {collapsed ? (
        <div className="journal-collapsed-bar">
          <button
            type="button"
            className="journal-expand"
            aria-expanded="false"
            aria-label={`Expand game log${unreadSuffix}`}
            title="Expand game log (L)"
            onClick={onToggleCollapse}
          >
            <ChevronLeft aria-hidden="true" />
            <ScrollText className="journal-expand-icon" aria-hidden="true" />
            <span className="journal-expand-label">Game log</span>
            {unread > 0 && (
              <span className="journal-unread" aria-hidden="true">
                {unreadLabel}
              </span>
            )}
          </button>
          <button
            type="button"
            className="journal-heading-compact"
            onClick={open}
            aria-label={`Open full game log${unreadSuffix}`}
            title="Open full match history (H)"
          >
            <ScrollText aria-hidden="true" />
            <span>Game log</span>
            {unread > 0 && (
              <span className="journal-unread" aria-hidden="true">
                {unreadLabel}
              </span>
            )}
          </button>
        </div>
      ) : (
        <>
          <div className="journal-bar">
            <button
              type="button"
              className="journal-heading"
              onClick={open}
              aria-label="Open full game log"
              title="Open full match history (H)"
            >
              <ScrollText aria-hidden="true" />
              <span>Game log</span>
            </button>
            {onToggleCollapse && (
              <button
                type="button"
                className="journal-toggle"
                onClick={() => {
                  handlers.onDismiss();
                  onToggleCollapse();
                }}
                aria-expanded="true"
                aria-label="Collapse game log"
                title="Collapse game log (L)"
              >
                <ChevronRight aria-hidden="true" />
              </button>
            )}
          </div>
          <div
            className="recent"
            role="log"
            aria-live="polite"
            aria-label="Recent moves"
            aria-relevant="additions"
          >
            <Entries entries={recent} inspect={inspect} hover={handlers} />
            {hasMore && (
              <button type="button" className="journal-more" onClick={open}>
                View all {entries.length} moves
              </button>
            )}
          </div>
          <LogHovercard preview={preview} previewId={previewId} popRef={popRef} />
        </>
      )}
    </aside>
  );
}
