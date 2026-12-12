import { Search } from "lucide-react";
import { createContext, use, useState } from "react";
import { type Catalog, colors, eras } from "./model";
import { Modal } from "./ui";

export const Cards = createContext<Catalog | null>(null);
export function useCards() {
  const c = use(Cards);
  if (!c) throw new Error("Missing card catalog");
  return c;
}
export function SymbolIcon({ name, motif }: { name: string; motif?: string }) {
  const c = useCards();
  const glyph = motif ? c.motifs[motif] : c.glyphs[name];
  return (
    <span className={`symbol ${name}`} title={motif ?? name}>
      <svg viewBox="0 0 24 24" role="img" aria-label={motif ?? name}>
        <title>{motif ?? name}</title>
        <path d={glyph?.silhouette} fill="currentColor" />
        {glyph?.detail && (
          <path
            d={glyph.detail}
            className="details"
            fill="none"
            strokeWidth="1.45"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </svg>
    </span>
  );
}
export function Face({
  id,
  full = false,
  lazy = false,
  exposed,
}: {
  id: string;
  full?: boolean;
  lazy?: boolean;
  exposed?: string[];
}) {
  const card = useCards().cards[id];
  return (
    <span className={`face ${card.color} ${full ? "full" : ""}`}>
      <span className="art">
        <img src={`/art/${id}.webp`} loading={lazy ? "lazy" : "eager"} alt="" />
        <b className="age">{card.value}</b>
        <span className="card-title">{card.name}</span>
      </span>
      <span className="symbols">
        {card.slots.map(({ slot, icon, motif }) => (
          <span key={slot} className={exposed && !exposed.includes(slot) ? "covered" : ""}>
            <SymbolIcon name={icon} motif={motif} />
          </span>
        ))}
      </span>
      {full && (
        <span className="effects">
          {card.effects.map((effect) => (
            <span key={effect.text}>
              <SymbolIcon name={card.featured} />
              <span>
                {effect.kind === "demand" ? (
                  <>
                    <b>I demand</b>
                    {effect.text.replace(/^I demand/i, "")}
                  </>
                ) : (
                  effect.text
                )}
              </span>
            </span>
          ))}
        </span>
      )}
    </span>
  );
}
export function Library({ close }: { close: () => void }) {
  const catalog = useCards();
  const [query, filter] = useState("");
  const [suit, setSuit] = useState("");
  const [age, setAge] = useState("");
  const [focus, setFocus] = useState("");
  const cards = Object.values(catalog.cards).filter(
    (card) =>
      (!age || String(card.value) === age) &&
      (!suit || card.color === suit) &&
      [card.name, ...card.effects.map((e) => e.text), ...card.slots.map((s) => s.icon)]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  return (
    <Modal title="Card Library" wide close={close}>
      <div className="filters">
        <label>
          <Search size={18} />
          <input
            aria-label="Search cards"
            placeholder="Search cards or effects"
            type="search"
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
        </label>
        <select aria-label="Age" value={age} onChange={(e) => setAge(e.target.value)}>
          <option value="">All ages</option>
          {eras.map((a) => (
            <option key={a} value={a}>
              Age {a}
            </option>
          ))}
        </select>
        <select aria-label="Color" value={suit} onChange={(e) => setSuit(e.target.value)}>
          <option value="">All colors</option>
          {colors.map((color) => (
            <option key={color} value={color}>
              {color}
            </option>
          ))}
        </select>
        <small>
          {cards.length} {cards.length === 1 ? "card" : "cards"}
        </small>
      </div>
      {cards.length === 0 && <p>No cards match these filters.</p>}
      <div className="gallery">
        {cards.map((card) => (
          <button type="button" key={card.id} aria-label={card.name} onClick={() => setFocus(card.id)}>
            <Face id={card.id} lazy />
          </button>
        ))}
      </div>
      {focus && (
        <Modal title="Card details" close={() => setFocus("")}>
          <Face id={focus} full />
        </Modal>
      )}
    </Modal>
  );
}
