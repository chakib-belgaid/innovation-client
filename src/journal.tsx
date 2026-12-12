import { ChevronRight, Crown, Landmark, ScrollText } from "lucide-react";
import type { Entry } from "./log";
import "./journal.css";

export function Entries({ entries }: { entries: Entry[] }) {
  return (
    <ol className="entries">
      {entries.map((e) => (
        <li key={e.id} className={e.seat}>
          <span className="actor" aria-hidden="true">
            {e.seat === "you" ? <Crown /> : <Landmark />}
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
export function Journal({ entries, open }: { entries: Entry[]; open: () => void }) {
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
        <Entries entries={entries.slice(0, 9)} />
      </div>
    </aside>
  );
}
