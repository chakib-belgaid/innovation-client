import { ChevronRight, ScrollText } from "lucide-react";
import { useCards } from "./cards";
import { type Entry, type Segment, detailSegments, entryTextSegments } from "./log";
import { Emblem } from "./players";
import type { Seat, View } from "./model";
import "./journal.css";

function LinkedText({ segments, inspect }: { segments: Segment[]; inspect?: (cardId: string) => void }) {
  const { cards } = useCards();
  return (
    <>
      {segments.map((segment) => {
        const cardId = segment.card;
        const card = cardId ? cards[cardId] : undefined;
        return cardId && card && inspect ? (
          <button
            key={`${segment.offset}-${cardId}`}
            type="button"
            className="log-card-link"
            data-set={card.set}
            aria-label={`Read ${segment.text}`}
            onClick={() => inspect(cardId)}
          >
            {segment.text}
          </button>
        ) : (
          <span key={segment.offset}>{segment.text}</span>
        );
      })}
    </>
  );
}

export function Entries({ entries, inspect }: { entries: Entry[]; inspect?: (cardId: string) => void }) {
  const catalog = useCards();
  return (
    <ol className="entries">
      {entries.map((e) => {
        const card = e.card ? catalog.cards[e.card] : undefined;
        return (
          <li key={e.id} className={e.seat} data-player={e.seat}>
            <span className="actor" aria-hidden="true">
              <Emblem seat={e.seat} />
            </span>
            <div>
              {e.turn !== undefined && <small>{e.turn === 0 ? "Opening" : `Turn ${e.turn}`}</small>}
              <p>
                <LinkedText segments={entryTextSegments(e, catalog)} inspect={inspect} />
              </p>
              {e.details.map((detail) => (
                <span className="consequence" key={detail}>
                  <LinkedText segments={detailSegments(detail, catalog)} inspect={inspect} />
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
                  onClick={() => inspect(card.id)}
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
export function Journal({
  entries,
  pending,
  open,
  inspect,
  name,
}: {
  entries: Entry[];
  pending: View["pending"];
  open: () => void;
  inspect: (cardId: string) => void;
  name: (seat: Seat) => string;
}) {
  // A prompt belongs only to the current position. Never save it as an outcome.
  const recent = entries.slice(0, 9);
  if (pending && recent[0]) {
    const hint = pending.own ? "Choose how to respond." : `Waiting for ${name(pending.seat)}.`;
    recent[0] = { ...recent[0], details: [...recent[0].details, hint] };
  }
  return (
    <aside className="journal" aria-label="Game log">
      <button type="button" className="journal-heading" onClick={open} aria-label="Open full game log">
        <ScrollText />
        <span>Game log</span>
        <ChevronRight />
      </button>
      <div
        className="recent"
        role="log"
        aria-live="polite"
        aria-label="Recent moves"
        aria-relevant="additions"
      >
        <Entries entries={recent} inspect={inspect} />
      </div>
    </aside>
  );
}
