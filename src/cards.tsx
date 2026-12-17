import { Building2, Compass, EyeOff, Gem, Search, UserRound, Waves } from "lucide-react";
import { type CSSProperties, createContext, use, useEffect, useRef, useState } from "react";
import {
  type Card,
  type Catalog,
  type SetId,
  exposedSlots,
  colors,
  eras,
  extensions,
  promptName,
} from "./model";
import { Modal } from "./ui";

const setIcons: Record<SetId, typeof Compass> = {
  base: Compass,
  unseen: EyeOff,
  echoes: Waves,
  cities: Building2,
  artifacts: Gem,
  figures: UserRound,
};

export function SetBadge({
  set = "base",
  pill = false,
  iconOnly = false,
}: {
  set?: SetId;
  pill?: boolean;
  iconOnly?: boolean;
}) {
  const family: SetId = set in setIcons ? set : "base";
  const Icon = setIcons[family];
  return (
    <span
      className={`set-badge${pill ? " pill" : ""}${iconOnly ? " icon-only" : ""}`}
      data-set={family}
      aria-hidden={iconOnly || undefined}
    >
      <Icon aria-hidden="true" />
      {!iconOnly && <span>{promptName(family)}</span>}
    </span>
  );
}

export const Cards = createContext<Catalog | null>(null);
export function useCards() {
  const c = use(Cards);
  if (!c) throw new Error("Missing card catalog");
  return c;
}
export function SymbolIcon({
  name,
  motif,
  value,
}: {
  name: string;
  motif?: string;
  value?: number | null;
}) {
  const c = useCards();
  if (name === "bonus")
    return (
      <span
        className="symbol bonus"
        role="img"
        aria-label={value == null ? "Bonus" : `Bonus ${value}`}
        title="Bonus"
        data-digits={value != null && value >= 10 ? 2 : undefined}
      >
        {value == null ? (
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M12 5.5v13M5.5 12h13"
              fill="none"
              stroke="currentColor"
              strokeWidth="3.3"
              strokeLinecap="round"
            />
          </svg>
        ) : (
          <span className="bonus-value">{value}</span>
        )}
      </span>
    );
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
function PrintedSlots({ slots, exposed }: { slots: Card["slots"]; exposed?: string[] }) {
  return (
    <span className="symbols">
      {slots
        .filter(({ icon }) => icon !== null)
        .map(({ slot, icon, motif, bonus_points, search_icon }) => (
          <span
            data-slot={slot}
            data-search={search_icon || undefined}
            key={slot}
            className={exposed && !exposed.includes(slot) ? "covered" : ""}
          >
            {icon && <SymbolIcon name={icon} motif={motif} value={bonus_points} />}
            {search_icon && (
              <Search className="search-mark" role="img" aria-label={`Search for ${search_icon}`} />
            )}
          </span>
        ))}
    </span>
  );
}

const arrows: Record<string, string> = { left: "←", right: "→", up: "↑", aslant: "↗" };
export function Stack({
  ids,
  splay = "none",
  compact = false,
  selectedId,
  activeEchoIds,
  onSelect,
}: {
  ids: string[];
  splay?: string;
  compact?: boolean;
  selectedId?: string;
  activeEchoIds?: ReadonlySet<string>;
  onSelect?: (id: string) => void;
}) {
  const c = useCards();
  const n = ids.length - 1;
  const top = ids[n];
  const spread = n > 0 && splay !== "none" && !compact;
  const direction = spread ? splay : "none";
  const interactive = Boolean(onSelect && spread);
  const [peekIndex, setPeekIndex] = useState<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const spreadRef = useRef<HTMLDivElement>(null);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };
  useEffect(() => {
    const el = spreadRef.current;
    const reset = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      setPeekIndex(null);
    };
    el?.addEventListener("pointerleave", reset);
    return () => {
      el?.removeEventListener("pointerleave", reset);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const stackSignature = `${splay}:${ids.join(",")}`;
  const prevSignature = useRef(stackSignature);
  if (prevSignature.current !== stackSignature) {
    prevSignature.current = stackSignature;
    if (peekIndex !== null) setPeekIndex(null);
  }

  const schedulePeek = (index: number) => {
    clearTimer();
    if (peekIndex === index) return;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setPeekIndex(index);
    }, 200);
  };
  const clearPeek = () => {
    clearTimer();
    setPeekIndex(null);
  };

  if (interactive && onSelect) {
    const selectedIndex = selectedId ? ids.indexOf(selectedId) : -1;
    return (
      <div
        ref={spreadRef}
        className={`spread interactive ${direction}`}
        style={{ "--layers": n } as CSSProperties}
      >
        {ids.map((cardId, i) => {
          const isTop = i === n;
          const isSelected = cardId === selectedId;
          const isGhost = peekIndex !== null && i > peekIndex;
          const isPeeked = peekIndex === i;
          const isFront = peekIndex === null && isSelected && selectedIndex >= 0 && selectedIndex < n;
          const hasActiveEcho = Boolean(activeEchoIds?.has(cardId));
          const card = c.cards[cardId];
          return (
            <button
              type="button"
              key={cardId}
              className={`layer interactive-layer ${isTop ? "top" : "under"} ${card.color}`}
              style={{ "--level": i } as CSSProperties}
              data-card={cardId}
              data-set={card.set ?? "base"}
              data-ghosted={isGhost || undefined}
              data-peeked={isPeeked || undefined}
              data-selected={isSelected || undefined}
              data-front={isFront || undefined}
              data-active-echo={hasActiveEcho || undefined}
              aria-label={`Inspect ${card.name}${isTop ? " (Top)" : ""}${hasActiveEcho ? " · Echo active" : ""}`}
              aria-pressed={isSelected}
              onPointerEnter={(e) => {
                if (e.pointerType === "touch") return;
                schedulePeek(i);
              }}
              onPointerLeave={(e) => {
                clearTimer();
                if (peekIndex === i) {
                  const next =
                    e.relatedTarget instanceof Element ? e.relatedTarget.closest(".layer") : null;
                  if (!next) setPeekIndex(null);
                }
              }}
              onClick={() => {
                clearPeek();
                onSelect(cardId);
              }}
            >
              <Face
                id={cardId}
                compact={compact}
                highlightEcho={hasActiveEcho}
                exposed={!isTop && !isPeeked && !isFront ? c.visible[splay] : undefined}
              />
              {isTop && n > 0 && (
                <span className="depth" title={`${ids.length} cards · ${splay}`}>
                  {arrows[splay] ?? "▤"} {ids.length}
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <span className={`spread ${direction}`} style={{ "--layers": spread ? n : 0 } as CSSProperties}>
      {spread &&
        ids.slice(0, -1).map((id, i) => (
          <span
            className={`layer under ${c.cards[id].color}`}
            key={id}
            style={{ "--level": i } as CSSProperties}
            data-card={id}
            data-set={c.cards[id].set ?? "base"}
          >
            <PrintedSlots slots={exposedSlots(c, id, splay, false)} />
          </span>
        ))}
      <span className="layer top" data-card={top} style={{ "--level": spread ? n : 0 } as CSSProperties}>
        <Face id={top} compact={compact} />
        {n > 0 && (
          <span className="depth" title={`${ids.length} cards · ${splay}`}>
            {arrows[splay] ?? "▤"} {ids.length}
          </span>
        )}
      </span>
    </span>
  );
}

export function Face({
  id,
  full = false,
  lazy = false,
  compact = false,
  exposed,
  highlightEcho = false,
}: {
  id: string;
  full?: boolean;
  lazy?: boolean;
  compact?: boolean;
  exposed?: string[];
  highlightEcho?: boolean;
}) {
  const card = useCards().cards[id];
  const family = card.set ?? "base";
  return (
    <span
      className={`face ${card.color} ${full ? "full" : ""}`}
      data-set={family}
      data-echo-highlight={highlightEcho || undefined}
    >
      <span className="art">
        <img src={`/art/${id}.webp`} loading={lazy ? "lazy" : "eager"} alt="" />
        <b className="age">{card.value}</b>
        <span className="card-title">{card.name}</span>
      </span>
      <SetBadge set={family} />
      {!compact && <PrintedSlots slots={card.slots} exposed={exposed} />}
      {full && (card.effects.length > 0 || (card.age !== undefined && card.age !== card.value)) && (
        <span className="effects">
          {card.age !== undefined && card.age !== card.value && (
            <span>
              Age {card.age} face down · Value {card.value} face up
            </span>
          )}
          {card.effects.map((effect) => (
            <span
              key={effect.text}
              className={effect.kind === "echo" && highlightEcho ? "effect-echo-active" : undefined}
              data-echo-active={effect.kind === "echo" && highlightEcho ? "true" : undefined}
            >
              {effect.kind === "echo" ? (
                <SymbolIcon name="echo" />
              ) : effect.kind === "karma" ? (
                <SymbolIcon name="person" />
              ) : (
                card.featured && <SymbolIcon name={card.featured} />
              )}
              <span>
                {effect.kind === "echo" && <b>Echo · </b>}
                {effect.kind === "karma" && <b>Karma · </b>}
                {effect.kind === "demand" ? (
                  <>
                    <b>I demand</b>
                    {effect.text.replace(/^I demand/i, "")}
                  </>
                ) : effect.kind === "compel" ? (
                  <>
                    <b>I compel</b>
                    {effect.text.replace(/^I compel/i, "")}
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

const shortSetLabels: Record<SetId, string> = {
  base: "Base",
  unseen: "Uns",
  echoes: "Ech",
  cities: "Cit",
  artifacts: "Art",
  figures: "Fig",
};

/** Face-down card showing its public back (age and expansion set) without revealing the card face. */
export function CardBack({ age, set, mini = false }: { age?: number; set?: SetId; mini?: boolean }) {
  const family: SetId | undefined =
    set && set in setIcons ? set : age !== undefined ? "base" : undefined;
  const Icon = family ? setIcons[family] : undefined;
  const label =
    age !== undefined && family
      ? `Face-down Age ${age} ${promptName(family)} card`
      : age !== undefined
        ? `Face-down Age ${age} card`
        : "Face-down card";
  return (
    <span
      className={mini ? "card-back-mini" : "card-back-face"}
      data-set={family}
      data-age={age}
      role="img"
      aria-label={label}
      title={label}
    >
      <span className="card-back-art">
        <b className="card-back-age">{age ?? "?"}</b>
      </span>
      {mini ? (
        family && Icon ? (
          <span className="card-back-mini-set" aria-hidden="true">
            <Icon />
            <span>{shortSetLabels[family]}</span>
          </span>
        ) : (
          <span className="card-back-mini-set card-back-mini-unknown" aria-hidden="true">
            ?
          </span>
        )
      ) : (
        family && <SetBadge set={family} />
      )}
    </span>
  );
}
export function Library({ close }: { close: () => void }) {
  const catalog = useCards();
  const [query, filter] = useState("");
  const [set, setPack] = useState("base");
  const [suit, setSuit] = useState("");
  const [age, setAge] = useState("");
  const [focus, setFocus] = useState("");
  const hasAge0 = Object.values(catalog.cards).some((card) => (card.age ?? card.value) === 0);
  const ages = hasAge0 ? [0, ...eras] : eras;
  const cards = Object.values(catalog.cards).filter(
    (card) =>
      (!set || (card.set ?? "base") === set) &&
      (!age || String(card.age ?? card.value) === age) &&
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
          <Search size={20} />
          <input
            aria-label="Search cards"
            placeholder="Search cards or effects"
            type="search"
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
        </label>
        {catalog.sets && (
          <select aria-label="Card set" value={set} onChange={(e) => setPack(e.target.value)}>
            <option value="">All sets</option>
            <option value="base">Base</option>
            {extensions
              .filter((id) => catalog.sets[id]?.available)
              .map((id) => (
                <option key={id} value={id}>
                  {promptName(id)}
                </option>
              ))}
          </select>
        )}
        <select aria-label="Age" value={age} onChange={(e) => setAge(e.target.value)}>
          <option value="">All ages</option>
          {ages.map((a) => (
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
