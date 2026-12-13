import { ChevronRight, ScrollText } from "lucide-react";
import type { Entry } from "./log";
import { Emblem } from "./players";
import type { Seat, View } from "./model";
import "./journal.css";

export function Entries({ entries }: { entries: Entry[] }) {
  return (
    <ol className="entries">
      {entries.map((e) => (
        <li key={e.id} className={e.seat} data-player={e.seat}>
          <span className="actor" aria-hidden="true">
            <Emblem seat={e.seat} />
          </span>
          <div>
            {e.turn !== undefined && <small>{e.turn === 0 ? "Opening" : `Turn ${e.turn}`}</small>}
            <p>{e.text}</p>
            {e.details.map((detail) => (
              <span className="consequence" key={detail}>
                {detail}
              </span>
            ))}
          </div>
          {e.card && <img alt="" src={`/art/${e.card}.webp`} />}
        </li>
      ))}
    </ol>
  );
}
export function Journal({
  entries,
  pending,
  open,
  name,
}: {
  entries: Entry[];
  pending: View["pending"];
  open: () => void;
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
        <Entries entries={recent} />
      </div>
    </aside>
  );
}
