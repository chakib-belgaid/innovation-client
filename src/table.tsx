import {
  BookOpen,
  FastForward,
  Pause,
  Play,
  Vault,
  Telescope,
  GalleryVerticalEnd,
  House,
  ScrollText,
  PanelsTopLeft,
  Trophy,
  Layers,
  Star,
  Plus,
  ChevronLeft,
  ChevronRight,
  Eye,
  UserPlus,
  Landmark,
  Gem,
  Scale,
  SkipBack,
  StepBack,
  StepForward,
  X,
} from "lucide-react";
import { type CSSProperties, useCallback, useEffect, useId, useRef, useState } from "react";
import { CardBack, Face, SetBadge, Stack, SymbolIcon, useCards } from "./cards";
import {
  type Action,
  type BoardDogmaSummary,
  type Color,
  type DecreeId,
  decreeIds,
  nameOf,
  botTurn,
  actingSeat,
  opponents,
  seatOrder,
  type Game,
  type Seat,
  type Prompt,
  type Special,
  type View,
  type Extension,
  type SetId,
  activeDeckSets,
  isDrawDeckSet,
  setSupply,
  supplyAges,
  drawSupply,
  bonusPoints,
  scorePilePoints,
  scorePoints,
  yourPoints,
  parsePrompt,
  colors,
  board,
  icons,
  isDistant,
  formatChoiceOption,
  dogmaPreview,
  summarizeBoardDogma,
  pile,
  achievements,
  achievementCount,
  activeStackEchoes,
  cityAchievements,
  figureAchievements,
  heldDecrees,
  specials,
  specialProgress,
  promptName,
  needsBot,
  updatedSelection,
  eras,
} from "./model";
import { Emblem } from "./players";
import { Endgame } from "./endgame";
import { HistoryPanel, Journal } from "./journal";
import { Invites, WatchLink } from "./invite";
import type { Entry } from "./log";
import { Modal, Tools } from "./ui";
import { Particles, ThemeToggle } from "./theme";
import { TurnAlertToggle, TurnToast, useTurnNotifications } from "./notify-ui";

type Send = (index: number, selected?: string[]) => void;
type TableProps = {
  entries: Entry[];
  game: Game;
  busy: boolean;
  send: Send;
  fill: (seat: Seat) => void;
  menu: () => void;
  library: () => void;
  guide: () => void;
  start: () => void;
  /** Present when bots play every seat: the host watches and can pause or speed them up. */
  autopilot?: Autopilot;
  /** Present while a finished game is watched back: `game` is the position after action `at`. */
  replay?: ReplayControls;
  /** Starts watching a finished game back. */
  watchBack?: () => void;
};
export type Autopilot = { paused: boolean; pause: () => void; fast: boolean; speed: () => void };
export type ReplayControls = {
  at: number;
  total: number;
  playing: boolean;
  fast: boolean;
  first: () => void;
  previous: () => void;
  play: () => void;
  next: () => void;
  speed: () => void;
  seek: (at: number) => void;
  exit: () => void;
};

/** Steps through a finished game like a video: action by action, or played at a steady pace. */
function ReplayBar({ replay }: { replay: ReplayControls }) {
  const { at, total, playing } = replay;
  return (
    <fieldset className="replay" aria-label="Replay">
      <div className="replay-buttons">
        <button
          type="button"
          className="circle"
          aria-label="Back to the start"
          title="Back to the start"
          disabled={at === 0}
          onClick={replay.first}
        >
          <SkipBack />
        </button>
        <button
          type="button"
          className="circle"
          aria-label="Previous action"
          title="Previous action"
          disabled={at === 0}
          onClick={replay.previous}
        >
          <StepBack />
        </button>
        <button
          type="button"
          className="circle"
          aria-label={playing ? "Pause replay" : "Play replay"}
          title={playing ? "Pause" : "Play"}
          onClick={replay.play}
        >
          {playing ? <Pause /> : <Play />}
        </button>
        <button
          type="button"
          className="circle"
          aria-label="Next action"
          title="Next action"
          disabled={at === total}
          onClick={replay.next}
        >
          <StepForward />
        </button>
        <button
          type="button"
          className="circle"
          aria-label="Fast replay"
          title={replay.fast ? "Full speed" : "Normal speed"}
          aria-pressed={replay.fast}
          onClick={replay.speed}
        >
          <FastForward />
        </button>
      </div>
      <input
        type="range"
        min={0}
        max={total}
        value={at}
        aria-label="Action"
        aria-valuetext={`Action ${at} of ${total}`}
        onChange={(e) => replay.seek(Number(e.currentTarget.value))}
      />
      <small>{at === 0 ? `Start · ${total} actions` : `Action ${at} of ${total}`}</small>
    </fieldset>
  );
}
type Inspect = { kind: "inspect"; id: string; stack?: string[]; splay?: string; owner?: Seat };
type Panel =
  | Inspect
  | { kind: "museum"; seat: Seat }
  | { kind: "hand"; seat: Seat }
  | { kind: "score"; seat: Seat }
  | { kind: "forecast"; seat: Seat }
  | { kind: "safe"; seat: Seat }
  | "history"
  | "achievements"
  | "decrees"
  | "invites"
  | "watch"
  | null;
const decreeInfo: Record<DecreeId, { name: string; color: Color; text: string }> = {
  "figures-war": {
    name: "War",
    color: "red",
    text: "Choose a value. Return all opponent top cards of that value.",
  },
  "figures-trade": {
    name: "Trade",
    color: "green",
    text: "Draw three cards of your highest top card’s age.",
  },
  "figures-expansion": {
    name: "Expansion",
    color: "yellow",
    text: "Splay one color on your board up.",
  },
  "figures-rivalry": {
    name: "Rivalry",
    color: "purple",
    text: "Return up to three cards from an opponent’s score pile and all their top Figures.",
  },
  "figures-advancement": {
    name: "Advancement",
    color: "blue",
    text: "Draw a card two ages above your highest top card.",
  },
};
const goals: Record<Special, string> = {
  empire: "Show at least three each of castles, crowns, leaves, bulbs, factories and clocks.",
  monument: "Have a demand effect on at least four top cards.",
  world: "Show twelve clocks.",
  wonder: "Splay all five colors right, up or aslant.",
  universe: "Have all five top cards at Age 8 or higher.",
};
function AchievementList({ game, send, busy }: { game: Game; send: Send; busy: boolean }) {
  const v = game.view;
  const catalog = useCards();
  const secrets = (pile(v, "safe", v.viewer).backs ?? []).map((back, fromSafeIndex) => ({
    ...back,
    fromSafeIndex,
  }));
  const enabled = [
    ...specials,
    ...Object.entries(catalog.special ?? {})
      .filter(([, item]) => item.set !== "base" && game.extensions?.includes(item.set))
      .map(([id]) => id),
  ];
  return (
    <>
      <p>
        Reach {v.store.target} achievements to win. Each age requires a top card of that age or higher
        and the listed score.
      </p>
      {game.rules?.maxAge !== undefined && (
        <p>This table stops at Age {game.rules.maxAge}: drawing above it ends the game.</p>
      )}
      {game.extensions?.includes("cities") && (
        <p>
          Flags and fountains count for {cityAchievements(v, v.viewer, catalog)} of your achievements.
        </p>
      )}
      {game.extensions?.includes("artifacts") && (
        <p>
          Museum checks have secured {v.store.claimedMuseums?.[v.viewer]?.length ?? 0} achievements for
          you.
        </p>
      )}
      {game.extensions?.includes("figures") && (
        <p>
          Decrees count for {heldDecrees(v, v.viewer)}
          {figureAchievements(v, v.viewer, catalog) > 0
            ? ` and active Figures add ${figureAchievements(v, v.viewer, catalog)}`
            : ""}{" "}
          of your achievements.
        </p>
      )}
      <div className="claims">
        {eras.slice(0, 10).map((age) => {
          const index = game.legalActions.findIndex(
            (a) =>
              a.type === "achieve" &&
              a.age === age &&
              a.fromSafeIndex === undefined &&
              a.fromBoardColor === undefined,
          );
          const yours = pile(v, "achievements", v.viewer, String(age)).count;
          const available = pile(v, "achievementPool", undefined, String(age)).count;
          const owners = v.seats.flatMap((seat) => {
            const count = pile(v, "achievements", seat, String(age)).count;
            return count ? [{ seat, count }] : [];
          });
          const soleOwner = available === 0 && owners.length === 1 ? owners[0].seat : undefined;
          const renderOwners = () => (
            <span className="claim-owners">
              {owners.map(({ seat, count }) => (
                <span className="claim-owner" data-player={seat} key={seat}>
                  <Emblem seat={seat} />
                  <span>
                    {nameOf(game, seat)}
                    {count > 1 ? ` ×${count}` : ""}
                  </span>
                </span>
              ))}
            </span>
          );
          return (
            <button
              type="button"
              className={index >= 0 ? "can-claim" : ""}
              data-age={age}
              data-player={index < 0 ? soleOwner : undefined}
              disabled={busy || index < 0}
              key={age}
              onClick={() => send(index)}
            >
              <b>Age {age}</b>
              {index >= 0 ? (
                <small>Claim</small>
              ) : available > 0 ? (
                <small>{age * 5 * (yours + 1)} points</small>
              ) : owners.length > 0 ? (
                renderOwners()
              ) : (
                <small>Removed</small>
              )}
              {available > 0 && owners.length > 0 && renderOwners()}
            </button>
          );
        })}
      </div>
      {game.legalActions.some((a) => a.type === "achieve" && a.fromBoardColor) && (
        <>
          <h3>Achieve from board</h3>
          <div className="choices board-claims">
            {game.legalActions.flatMap((a, index) => {
              if (a.type !== "achieve" || !a.fromBoardColor) return [];
              const top = board(v, v.viewer, a.fromBoardColor).cards?.at(-1);
              return [
                <button
                  type="button"
                  className="can-claim"
                  key={`board-${a.fromBoardColor}`}
                  disabled={busy}
                  onClick={() => send(index)}
                >
                  <span>
                    {top ? catalog.cards[top].name : promptName(a.fromBoardColor)} ·{" "}
                    {promptName(a.fromBoardColor)} · Age {a.age}
                  </span>
                  <span>Claim</span>
                </button>,
              ];
            })}
          </div>
        </>
      )}
      {game.extensions?.includes("unseen") && (
        <>
          <h3>Your Safe</h3>
          {!secrets.length && <p>No secrets yet.</p>}
          <div className="choices secret-options">
            {secrets.map((back) => {
              const index = game.legalActions.findIndex(
                (a) => a.type === "achieve" && a.fromSafeIndex === back.fromSafeIndex,
              );
              return (
                <button
                  type="button"
                  className={index >= 0 ? "can-claim" : ""}
                  key={back.fromSafeIndex}
                  disabled={busy || index < 0}
                  onClick={() => send(index)}
                >
                  <span>
                    Secret {back.fromSafeIndex + 1} · {promptName(back.set)} · Age {back.age}
                  </span>
                  <span>{index >= 0 ? "Claim" : "Locked"}</span>
                </button>
              );
            })}
          </div>
        </>
      )}
      <h3>Special achievements</h3>
      <div className="special-list">
        {enabled.map((id) => {
          const owner = v.seats.find((seat) => v.store.specials[seat]?.includes(id));
          const available = !owner && v.store.specialPool.includes(id);
          const progress = available ? specialProgress(v, v.viewer, id, catalog) : null;
          const pct = progress
            ? Math.min(100, Math.round((progress.current / progress.target) * 100))
            : 0;
          return (
            <div key={id} className="special" data-player={owner} data-special={id}>
              <img src={`/art/${id}.webp`} alt="" />
              <div>
                <div className="special-name">
                  <b>{catalog.special?.[id]?.name ?? promptName(id)}</b>
                  <span className="special-state" data-claimed={owner ? true : undefined}>
                    {owner ? (
                      <>
                        <Emblem seat={owner} />
                        {nameOf(game, owner)}
                      </>
                    ) : available ? (
                      "Available"
                    ) : (
                      "Removed"
                    )}
                  </span>
                </div>
                <p>
                  {goals[id as Special] ??
                    catalog.special[id].description.split(", or claim via")[0].replace(/\.?$/, ".")}
                </p>
                {progress &&
                  (() => {
                    const ready = Boolean(progress.met ?? progress.current >= progress.target);
                    const band = ready
                      ? "ready"
                      : pct >= 65
                        ? "close"
                        : progress.current > 0
                          ? "mid"
                          : "zero";
                    const ratioMatch = /^(\d+)\/(\d+)(.*)$/.exec(progress.label);
                    return (
                      <div className="special-progress" data-ready={ready || undefined} data-band={band}>
                        <div className="special-progress-row">
                          <span className="special-progress-value">
                            {ratioMatch ? (
                              <>
                                <strong className="num-current">{ratioMatch[1]}</strong>
                                <span className="num-sep">/</span>
                                <strong className="num-target">{ratioMatch[2]}</strong>
                                {ratioMatch[3]}
                              </>
                            ) : (
                              progress.label
                            )}
                          </span>
                          {progress.detail && (
                            <span className="special-progress-detail">{progress.detail}</span>
                          )}
                        </div>
                        <div
                          className="special-progress-track"
                          role="progressbar"
                          aria-label={`${catalog.special?.[id]?.name ?? promptName(id)} progress`}
                          aria-valuenow={Math.min(progress.current, progress.target)}
                          aria-valuemin={0}
                          aria-valuemax={progress.target}
                        >
                          <span className="special-progress-fill" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })()}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
function DecreeList({ game, send, busy }: { game: Game; send: Send; busy: boolean }) {
  const v = game.view;
  const catalog = useCards();
  return (
    <>
      <p>
        Junk your hand to issue an eligible Decree (three Figures of different ages including one of the
        Decree’s color, or via a Figure’s Karma). Issuing an opponent’s Decree returns it to the supply
        instead.
      </p>
      <div className="decree-list">
        {decreeIds.map((id) => {
          const info = decreeInfo[id];
          const label = catalog.decrees?.[id]?.name ?? info.name;
          const color = catalog.decrees?.[id]?.color ?? info.color;
          const owner = v.store.decrees?.[id] ?? null;
          const index = game.legalActions.findIndex((a) => a.type === "decree" && a.decreeId === id);
          return (
            <div
              key={id}
              className={`decree ${color}`}
              data-decree={id}
              data-player={owner ?? undefined}
            >
              <div className="decree-head">
                <b>{label}</b>
                <span className="special-state" data-claimed={owner ? true : undefined}>
                  {owner ? (
                    <>
                      <Emblem seat={owner} />
                      {nameOf(game, owner)}
                    </>
                  ) : (
                    "Available"
                  )}
                </span>
              </div>
              <p>{info.text}</p>
              {index >= 0 && (
                <button type="button" className="gold" disabled={busy} onClick={() => send(index)}>
                  {owner && owner !== v.viewer ? `Return ${label} Decree` : `Issue ${label} Decree`}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
const promptCopy: Record<string, { title: string; heading: string; note: string }> = {
  "echoes.promote": {
    title: "Foresee a card",
    heading: "Promote from Forecast",
    note: "Choose a card from your Forecast to meld and activate as foreseen.",
  },
  "echoes.foreseen_dogma": {
    title: "Foreseen dogma",
    heading: "Activate foreseen dogma?",
    note: "Choose whether to activate the dogma of the card you just promoted from your Forecast.",
  },
  "E043.choose_achievements_exchange": {
    title: "Telescope",
    heading: "Choose available achievements",
    note: "Select available standard achievements to exchange with your Forecast.",
  },
  "base.parley_share": {
    title: "Parley to share",
    heading: "Return a hand card to share?",
    note: "You are seated across from the active player. Return a card from your hand to share this dogma, or skip to decline.",
  },
  "base.parley_avoid_demand": {
    title: "Parley against demand",
    heading: "Return a hand card to avoid demand?",
    note: "You are seated across from the active player. Return a card from your hand to ignore this demand, or skip to execute it.",
  },
  "base.parley_dogma": {
    title: "Parley distant dogma",
    heading: "Return a hand card to Parley",
    note: "Choose a card from your hand to return in order to activate this distant player’s top card.",
  },
};
function Choice({
  q,
  send,
  busy,
  hide,
  game,
}: {
  q: Prompt;
  send: Send;
  busy: boolean;
  hide: () => void;
  game: Game;
}) {
  const catalog = useCards();
  const { cards } = catalog;
  const [chosen, pick] = useState<string[]>([]);
  const { base: promptBase, cardId: promptCardId } = parsePrompt(q.prompt);
  const card = cards[promptBase.split(".")[0]];
  const contextCard = promptCardId ? cards[promptCardId] : undefined;
  const copy = promptCopy[promptBase];
  const modalTitle = card
    ? card.name
    : copy && contextCard
      ? `${copy.title} · ${contextCard.name}`
      : (copy?.title ?? "Choose");
  const heading =
    contextCard && promptBase === "echoes.foreseen_dogma"
      ? `Activate ${contextCard.name}’s foreseen dogma?`
      : contextCard && promptBase === "base.parley_share"
        ? `Return a hand card to share ${contextCard.name}?`
        : contextCard && promptBase === "base.parley_avoid_demand"
          ? `Return a hand card to avoid ${contextCard.name}’s demand?`
          : contextCard && promptBase === "base.parley_dogma"
            ? `Return a hand card to activate ${contextCard.name}`
            : (copy?.heading ?? promptName(q.prompt));
  const count = q.min === q.max ? String(q.min) : `${q.min}–${q.max}`;
  const allOptionIds = q.options.map((o) => o.id);
  const items = q.options.map((o) => {
    const formatted = formatChoiceOption(o.id, allOptionIds, catalog);
    if (formatted !== null) {
      return {
        o,
        karmaMatch: null,
        suffix: undefined,
        seat: undefined,
        name: formatted,
        id: o.id,
        c: null,
        label: formatted,
      };
    }
    const karmaMatch = o.id.match(/^([A-Z]\d{3})\.\d+\.(\w+)$/);
    const [prefix, suffix] = o.id.split(":");
    const seat = seatOrder.find((s) => s === (karmaMatch ? karmaMatch[2] : prefix));
    const indexedScore = /^\d+$/.test(prefix) && suffix?.startsWith("age_");
    const name = seat
      ? nameOf(game, seat)
      : indexedScore
        ? `Card ${Number(prefix) + 1}`
        : promptName(prefix);
    const id = karmaMatch ? karmaMatch[1] : (suffix ?? prefix);
    const c = Object.hasOwn(cards, id) ? cards[id] : null;
    const label = c
      ? c.name
      : !suffix
        ? name
        : /^\d+$/.test(id)
          ? `Card ${Number(id) + 1}`
          : promptName(id);
    return { o, karmaMatch, suffix, seat, name, id, c, label };
  });
  const hasCardOptions = items.some((item) => item.c !== null);
  return (
    <Modal title={modalTitle} close={hide}>
      {card?.effects.map((e) => (
        <p key={e.text}>{e.text}</p>
      ))}
      <h3>{heading}</h3>
      {copy?.note && <p>{copy.note}</p>}
      {contextCard && (
        <div
          className={`choice-context ${contextCard.color}`}
          data-card={contextCard.id}
          data-set={contextCard.set}
        >
          <div className="choice-context-head">
            <img src={`/art/${contextCard.id}.webp`} alt="" />
            <div>
              <strong className="choice-context-title">
                {contextCard.name} · Age {contextCard.value}
              </strong>
              <SetBadge set={contextCard.set} pill />
            </div>
          </div>
          <div className="choice-context-effects">
            {contextCard.effects.map((e) => (
              <p key={e.text}>
                {e.kind === "echo" ? (
                  <SymbolIcon name="echo" />
                ) : contextCard.featured ? (
                  <SymbolIcon name={contextCard.featured} />
                ) : null}
                <span>
                  {e.kind === "demand" ? (
                    <>
                      <b>I demand</b> {e.text.replace(/^I demand\s*/i, "")}
                    </>
                  ) : e.kind === "echo" ? (
                    <>
                      <b>Echo</b> · {e.text}
                    </>
                  ) : (
                    e.text
                  )}
                </span>
              </p>
            ))}
          </div>
        </div>
      )}
      <p>
        Select {count}
        {q.ordered ? " in order" : ""}. {q.min === 0 && "You may skip."}
      </p>
      <div className={hasCardOptions ? "choices card-choices" : "choices"}>
        {items.map(({ o, karmaMatch, suffix, seat, name, id, c, label }) => {
          const pos = chosen.indexOf(o.id);
          if (c) {
            return (
              <button
                type="button"
                key={o.id}
                className="choice-card"
                data-player={seat}
                data-set={c.set}
                data-card={id}
                aria-pressed={pos >= 0}
                disabled={!o.enabled || busy}
                onClick={() => pick(updatedSelection(q, chosen, o.id))}
              >
                <span className="choice-card-bar">
                  {(suffix || karmaMatch) && (
                    <span className="choice-card-origin">
                      {seat && <Emblem seat={seat} />}
                      {name}
                    </span>
                  )}
                  {pos >= 0 ? (
                    <b className="choice-pick">{q.ordered || q.max > 1 ? `#${pos + 1}` : "Selected"}</b>
                  ) : (
                    <span className="choice-pick-idle">{o.enabled ? "Select" : "Unavailable"}</span>
                  )}
                </span>
                <Face id={id} full />
              </button>
            );
          }
          return (
            <button
              type="button"
              key={o.id}
              className={hasCardOptions ? "choice-row" : undefined}
              data-player={seat}
              aria-pressed={pos >= 0}
              disabled={!o.enabled || busy}
              onClick={() => pick(updatedSelection(q, chosen, o.id))}
            >
              {seat && !suffix && !karmaMatch && <Emblem seat={seat} />}
              <span>
                {(suffix || karmaMatch) && `${name} · `}
                {label}
              </span>
              {pos >= 0 && <b>{pos + 1}</b>}
            </button>
          );
        })}
      </div>
      <div className="choice-actions">
        <button
          type="button"
          className="gold"
          disabled={busy || chosen.length < q.min || chosen.length > q.max}
          onClick={() => send(0, chosen)}
        >
          {chosen.length === 0 && q.min === 0 ? "Skip" : "Confirm choice"}
        </button>
      </div>
    </Modal>
  );
}
function sortedCardBacks(targetPile: ReturnType<typeof pile>) {
  const raw = [
    ...(targetPile.backs ?? []),
    ...Array.from({ length: Math.max(0, targetPile.count - (targetPile.backs?.length ?? 0)) }, () => ({
      age: undefined as number | undefined,
      set: undefined as SetId | undefined,
    })),
  ].sort((a, b) => (a.age ?? 99) - (b.age ?? 99) || (a.set ?? "zzz").localeCompare(b.set ?? "zzz"));
  const counts = new Map<string, number>();
  return raw.map((back) => {
    const base = `${back.set ?? "unknown"}-${back.age ?? "x"}`;
    const n = (counts.get(base) ?? 0) + 1;
    counts.set(base, n);
    return { ...back, key: `${base}-${n}` };
  });
}

function FaceDownPileGallery({ targetPile }: { targetPile: ReturnType<typeof pile> }) {
  const sortedBacks = sortedCardBacks(targetPile);
  const hasBacksMetadata = Boolean(targetPile.backs?.length);
  return (
    <>
      <p className="score-backs-note">
        {hasBacksMetadata
          ? "Cards are face down — only their ages and sets are public."
          : "Cards are face down."}
      </p>
      <div className="gallery score-backs-gallery">
        {sortedBacks.map((back) => (
          <CardBack key={back.key} age={back.age} set={back.set} />
        ))}
      </div>
    </>
  );
}

function Player({
  v,
  enabled,
  seat,
  name,
  nameOfSeat,
  show,
  compact,
  active,
  allHands,
}: {
  name: string;
  nameOfSeat: (seat: Seat) => string;
  compact: boolean;
  /** The admin sees this hand because bots play every seat, not because it was shared. */
  allHands?: boolean;
  enabled?: Extension[];
  active?: boolean;
  v: View;
  seat: Seat;
  show: (panel: Panel) => void;
}) {
  const c = useCards();
  const counts = icons(v, seat, c);
  const score = pile(v, "score", seat);
  const mine = seat === v.viewer;
  const points = scorePoints(v, seat, c);
  const pilePts = scorePilePoints(v, seat, c);
  const bonus = bonusPoints(v, seat, c);
  const safe = pile(v, "safe", seat);
  const forecast = pile(v, "forecast", seat);
  const display = pile(v, "display", seat).cards?.[0];
  const museum = pile(v, "museum", seat);
  const revealedHand = !mine ? (pile(v, "hand", seat).cards ?? []) : [];
  const decrees = heldDecrees(v, seat);
  const stacksRef = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ start: false, end: false });
  const tipId = useId();
  const tipRef = useRef<HTMLDivElement>(null);
  const tipOpenTimer = useRef<number | null>(null);
  const tipCloseTimer = useRef<number | null>(null);
  const tipActiveRef = useRef(false);
  const [dogmaTip, setDogmaTip] = useState<{
    color: Color;
    summary: BoardDogmaSummary;
    left: number;
    top: number;
  } | null>(null);

  const clearTipTimers = useCallback(() => {
    if (tipOpenTimer.current !== null) {
      window.clearTimeout(tipOpenTimer.current);
      tipOpenTimer.current = null;
    }
    if (tipCloseTimer.current !== null) {
      window.clearTimeout(tipCloseTimer.current);
      tipCloseTimer.current = null;
    }
  }, []);

  const dismissTip = useCallback(() => {
    clearTipTimers();
    tipActiveRef.current = false;
    setDogmaTip(null);
  }, [clearTipTimers]);

  const scheduleTip = useCallback(
    (color: Color, anchor: HTMLElement, pointerType?: string) => {
      if (pointerType === "touch") return;
      if (window.matchMedia?.("(hover: none)").matches) return;
      const summary = summarizeBoardDogma(v, seat, color, c, nameOfSeat);
      if (!summary || summary.lines.length === 0) {
        dismissTip();
        return;
      }
      clearTipTimers();
      const showNow = () => {
        const rect = anchor.getBoundingClientRect();
        const tipWidth = Math.min(296, window.innerWidth - 24);
        const estHeight = 46 + summary.lines.length * 22;
        const left = Math.max(
          12,
          Math.min(rect.left + rect.width / 2 - tipWidth / 2, window.innerWidth - tipWidth - 12),
        );
        const above = rect.top - estHeight - 10;
        const top =
          above >= 12 ? above : Math.min(rect.bottom + 10, window.innerHeight - estHeight - 12);
        tipActiveRef.current = true;
        setDogmaTip({ color, summary, left: Math.round(left), top: Math.round(top) });
      };
      if (tipActiveRef.current) {
        showNow();
      } else {
        tipOpenTimer.current = window.setTimeout(() => {
          tipOpenTimer.current = null;
          showNow();
        }, 200);
      }
    },
    [v, seat, c, nameOfSeat, clearTipTimers, dismissTip],
  );

  const scheduleHideTip = useCallback(() => {
    if (tipOpenTimer.current !== null) {
      window.clearTimeout(tipOpenTimer.current);
      tipOpenTimer.current = null;
    }
    if (tipCloseTimer.current !== null) window.clearTimeout(tipCloseTimer.current);
    tipCloseTimer.current = window.setTimeout(() => {
      tipCloseTimer.current = null;
      tipActiveRef.current = false;
      setDogmaTip(null);
    }, 100);
  }, []);

  useEffect(() => {
    const el = tipRef.current;
    if (!el || typeof el.showPopover !== "function") return;
    if (dogmaTip) {
      try {
        if (!el.matches(":popover-open")) el.showPopover();
      } catch {
        // Ignore if detached or already open.
      }
    } else {
      try {
        if (el.matches(":popover-open")) el.hidePopover();
      } catch {
        // Ignore if already hidden.
      }
    }
  }, [dogmaTip]);

  useEffect(() => {
    const el = tipRef.current;
    if (!el) return;
    const keep = () => {
      if (tipCloseTimer.current !== null) {
        window.clearTimeout(tipCloseTimer.current);
        tipCloseTimer.current = null;
      }
    };
    el.addEventListener("pointerenter", keep);
    el.addEventListener("pointerleave", scheduleHideTip);
    return () => {
      el.removeEventListener("pointerenter", keep);
      el.removeEventListener("pointerleave", scheduleHideTip);
    };
  }, [scheduleHideTip]);

  useEffect(() => {
    if (!dogmaTip) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      dismissTip();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [dogmaTip, dismissTip]);

  useEffect(() => () => clearTipTimers(), [clearTipTimers]);

  const layoutKey = `${compact ? 1 : 0}:${colors
    .map((color) => {
      const p = board(v, seat, color);
      return `${p.count}:${p.attrs.splay ?? "none"}`;
    })
    .join("|")}`;
  useEffect(() => {
    const el = stacksRef.current;
    if (!el || !layoutKey) return;
    const sync = () => {
      const start = el.scrollLeft > 4;
      const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
      setMore((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
    };
    sync();
    el.addEventListener("scroll", sync, { passive: true });
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(sync) : null;
    if (resize) {
      resize.observe(el);
      for (const child of el.children) resize.observe(child);
    }
    const first = el.firstElementChild;
    const last = el.lastElementChild;
    const io =
      typeof IntersectionObserver === "function" && first && last
        ? new IntersectionObserver(sync, { root: el, threshold: 0.99, rootMargin: "1px" })
        : null;
    if (io && first && last) {
      io.observe(first);
      io.observe(last);
    }
    return () => {
      el.removeEventListener("scroll", sync);
      resize?.disconnect();
      io?.disconnect();
    };
  }, [layoutKey]);
  function scrollStacks(dir: -1 | 1) {
    const el = stacksRef.current;
    if (!el) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({
      left: dir * Math.max(180, el.clientWidth * 0.65),
      behavior: reduced ? "auto" : "smooth",
    });
  }
  return (
    <section
      data-player={seat}
      data-active={active || undefined}
      className={`player ${mine ? "mine" : "opponent"}`}
      aria-label={`${name} board`}
    >
      <div className="player-line">
        <h2>
          <Emblem seat={seat} />
          {name}
        </h2>
        <div className="totals" title="Visible symbols">
          {Object.entries(counts).map(([key, n]) => (
            <span key={key} data-icon={key}>
              <SymbolIcon name={key} />
              {n}
            </span>
          ))}
        </div>
        <div className="stats">
          {(() => {
            const handPile = pile(v, "hand", seat);
            const canOpenHand = !mine || (!handPile.cards?.length && handPile.count > 0);
            return canOpenHand ? (
              <button
                type="button"
                data-stat="hand"
                onClick={() => show({ kind: "hand", seat })}
                aria-label={`${name}’s hand: ${handPile.count} card${handPile.count === 1 ? "" : "s"}`}
                title={`${name}’s hand (${handPile.count} card${handPile.count === 1 ? "" : "s"}) · Click to inspect`}
              >
                <Layers aria-hidden="true" />
                <b className="stat-num stat-hand-num">{handPile.count}</b>
              </button>
            ) : (
              <span data-stat="hand" title="Hand size">
                <Layers aria-hidden="true" />
                <b className="stat-num stat-hand-num">{handPile.count}</b>
              </span>
            );
          })()}
          {mine ? (
            <button
              type="button"
              data-stat="score"
              onClick={() => show({ kind: "score", seat })}
              aria-label={`Score: ${points ?? 0}`}
            >
              <span className="score-badge" aria-hidden="true">
                <Star fill="currentColor" strokeWidth={1.75} />
              </span>
              <b className="stat-num stat-score-num">{points ?? 0}</b> <span>points</span>
            </button>
          ) : points !== null ? (
            <button
              type="button"
              data-stat="score"
              onClick={() => show({ kind: "score", seat })}
              aria-label={`${name}’s score pile: ${points} points (${score.count} face-down card${score.count === 1 ? "" : "s"})`}
              title={(() => {
                const karma = points - ((pilePts ?? 0) + bonus);
                const parts = [
                  `${pilePts ?? 0} from ${score.count} scored card${score.count === 1 ? "" : "s"}`,
                ];
                if (bonus > 0) parts.push(`+${bonus} visible bonus`);
                if (karma !== 0) parts.push(`${karma > 0 ? `+${karma}` : `−${-karma}`} karma`);
                return `${name}’s score: ${points} points (${parts.join(" ")}) · Click to inspect face-down cards`;
              })()}
            >
              <span className="score-badge" aria-hidden="true">
                <Star fill="currentColor" strokeWidth={1.75} />
              </span>
              <b className="stat-num stat-score-num">{points}</b> <span>points</span>
            </button>
          ) : (
            <button
              type="button"
              data-stat="score"
              onClick={() => show({ kind: "score", seat })}
              aria-label={`${name}’s score pile: ${score.count} face-down card${score.count === 1 ? "" : "s"}`}
              title={
                bonus > 0
                  ? `${name}’s score pile (${score.count} face-down card${score.count === 1 ? "" : "s"}) plus ${bonus} visible bonus point${bonus === 1 ? "" : "s"} · Click to inspect`
                  : `${name}’s score pile (${score.count} face-down card${score.count === 1 ? "" : "s"}) · Click to inspect`
              }
            >
              <span className="score-badge" aria-hidden="true">
                <Star fill="currentColor" strokeWidth={1.75} />
              </span>
              <b className="stat-num stat-score-num">{score.count}</b> <span>scored</span>
              {bonus > 0 && <b className="score-bonus">+{bonus}</b>}
            </button>
          )}
          {(() => {
            const ach = achievementCount(v, seat, c);
            return (
              <button
                type="button"
                data-stat="trophy"
                data-close={ach >= v.store.target - 1 || undefined}
                title="Achievements"
                onClick={() => show("achievements")}
              >
                <Trophy aria-hidden="true" />
                <b className="stat-num stat-trophy-num">{ach}</b>
                <span className="stat-denom">/{v.store.target}</span>
              </button>
            );
          })()}
        </div>
      </div>
      {(() => {
        const handPile = pile(v, "hand", seat);
        const faceDownHand = !handPile.cards?.length && handPile.count > 0;
        const faceDownScore = !score.cards?.length && score.count > 0;
        const faceDownForecast =
          Boolean(enabled?.includes("echoes")) && !forecast.cards?.length && forecast.count > 0;
        const faceDownSafe = Boolean(enabled?.includes("unseen")) && safe.count > 0;
        const handBacks = faceDownHand ? sortedCardBacks(handPile) : [];
        const scoreBacks = faceDownScore ? sortedCardBacks(score) : [];
        const forecastBacks = faceDownForecast ? sortedCardBacks(forecast) : [];
        const safeBacks = faceDownSafe ? sortedCardBacks(safe) : [];
        const showExtensions =
          enabled?.some((set) => set !== "cities") ||
          revealedHand.length > 0 ||
          faceDownHand ||
          faceDownScore;
        if (!showExtensions) return null;
        return (
          <div className="extensions-row">
            {faceDownHand && (
              <button
                type="button"
                className="opponent-backs opponent-hand-backs"
                data-zone="hand"
                onClick={() => show({ kind: "hand", seat })}
                aria-label={`Inspect ${name}’s ${handPile.count} face-down hand card${handPile.count === 1 ? "" : "s"}`}
                title={`Click to view ${name}’s hand (${handPile.count} face-down)`}
              >
                <span className="score-backs-label">Hand</span>
                <span className="score-backs-strip">
                  {handBacks.map((back) => (
                    <CardBack key={back.key} age={back.age} set={back.set} mini />
                  ))}
                </span>
              </button>
            )}
            {faceDownScore && (
              <button
                type="button"
                className="opponent-backs opponent-score-backs"
                data-zone="score"
                onClick={() => show({ kind: "score", seat })}
                aria-label={`Inspect ${name}’s ${score.count} face-down scored card${score.count === 1 ? "" : "s"}`}
                title={`Click to view ${name}’s score pile (${score.count} face-down)`}
              >
                <span className="score-backs-label">Score</span>
                <span className="score-backs-strip">
                  {scoreBacks.map((back) => (
                    <CardBack key={back.key} age={back.age} set={back.set} mini />
                  ))}
                </span>
              </button>
            )}
            {enabled?.includes("unseen") &&
              (faceDownSafe ? (
                <button
                  type="button"
                  className="opponent-backs opponent-safe-backs"
                  data-zone="safe"
                  onClick={() => show(mine ? "achievements" : { kind: "safe", seat })}
                  aria-label={`Inspect ${mine ? "your" : `${name}’s`} ${safe.count} face-down Safe card${safe.count === 1 ? "" : "s"}`}
                  title={`Click to view ${mine ? "your" : `${name}’s`} Safe (${safe.count} face-down)`}
                >
                  <Vault className="score-backs-icon" aria-hidden="true" />
                  <span className="score-backs-label">Safe</span>
                  <span className="score-backs-strip">
                    {safeBacks.map((back) => (
                      <CardBack key={back.key} age={back.age} set={back.set} mini />
                    ))}
                  </span>
                </button>
              ) : mine ? (
                <button type="button" onClick={() => show("achievements")}>
                  <Vault />
                  Safe · {safe.count}
                </button>
              ) : (
                <span>
                  <Vault />
                  Safe · {safe.count}
                </span>
              ))}
            {enabled?.includes("echoes") &&
              (faceDownForecast ? (
                <button
                  type="button"
                  className="opponent-backs opponent-forecast-backs"
                  data-zone="forecast"
                  onClick={() => show({ kind: "forecast", seat })}
                  aria-label={`Inspect ${name}’s ${forecast.count} face-down Forecast card${forecast.count === 1 ? "" : "s"}`}
                  title={`Click to view ${name}’s Forecast (${forecast.count} face-down)`}
                >
                  <Telescope className="score-backs-icon" aria-hidden="true" />
                  <span className="score-backs-label">Forecast</span>
                  <span className="score-backs-strip">
                    {forecastBacks.map((back) => (
                      <CardBack key={back.key} age={back.age} set={back.set} mini />
                    ))}
                  </span>
                </button>
              ) : (
                <button type="button" onClick={() => show({ kind: "forecast", seat })}>
                  <Telescope />
                  Forecast · {forecast.count}
                </button>
              ))}
            {enabled?.includes("artifacts") && (
              <>
                {display && (
                  <button
                    type="button"
                    onClick={() => show({ kind: "inspect", id: display, owner: seat })}
                  >
                    <Gem />
                    Display · {c.cards[display].name}
                  </button>
                )}
                <button type="button" onClick={() => show({ kind: "museum", seat })}>
                  <Landmark />
                  Museum · {museum.count}
                </button>
              </>
            )}
            {enabled?.includes("figures") && (
              <button type="button" onClick={() => show("decrees")}>
                <Scale />
                Decrees · {decrees}
              </button>
            )}
            {revealedHand.length > 0 && (
              <button type="button" onClick={() => show({ kind: "hand", seat })}>
                <Eye />
                {allHands ? "Hand" : "Shared hand"} · {revealedHand.length}
              </button>
            )}
          </div>
        );
      })()}
      <div
        className="stacks-wrap"
        data-more-start={more.start || undefined}
        data-more-end={more.end || undefined}
      >
        <div className="stacks" ref={stacksRef}>
          {colors.map((color) => {
            const p = board(v, seat, color);
            const ids = p.cards ?? [];
            const id = ids.at(-1);
            return id ? (
              <button
                key={color}
                type="button"
                className="stack"
                data-color={color}
                aria-description={`${ids.length} cards · ${p.attrs.splay ?? "none"}`}
                aria-describedby={dogmaTip?.color === color ? tipId : undefined}
                aria-label={`${name} · ${c.cards[id].name}`}
                onPointerEnter={(e) => scheduleTip(color, e.currentTarget, e.pointerType)}
                onPointerLeave={scheduleHideTip}
                onFocus={(e) => {
                  if (e.currentTarget.matches(":focus-visible")) scheduleTip(color, e.currentTarget);
                }}
                onBlur={scheduleHideTip}
                onClick={() => {
                  dismissTip();
                  show({ kind: "inspect", id, stack: p.cards, splay: p.attrs.splay, owner: seat });
                }}
              >
                <Stack ids={ids} splay={p.attrs.splay} compact={compact} />
              </button>
            ) : (
              <div key={color} className={`slot ${color}`}>
                <i />
                {color}
              </div>
            );
          })}
        </div>
        {more.start && (
          <button
            type="button"
            className="stacks-scroll start"
            aria-label={`Scroll ${name} board left`}
            onClick={() => scrollStacks(-1)}
          >
            <ChevronLeft aria-hidden="true" />
          </button>
        )}
        {more.end && (
          <button
            type="button"
            className="stacks-scroll end"
            aria-label={`Scroll ${name} board right`}
            onClick={() => scrollStacks(1)}
          >
            <ChevronRight aria-hidden="true" />
          </button>
        )}
      </div>
      <div
        ref={tipRef}
        id={tipId}
        popover="manual"
        role="tooltip"
        className="dogma-tooltip"
        data-color={dogmaTip?.color}
        style={
          dogmaTip
            ? ({ "--tip-left": `${dogmaTip.left}px`, "--tip-top": `${dogmaTip.top}px` } as CSSProperties)
            : undefined
        }
      >
        {dogmaTip && (
          <>
            <div className="dogma-tip-head">
              <SymbolIcon name={dogmaTip.summary.icon} />
              <span className="dogma-tip-name">{dogmaTip.summary.cardName}</span>
              {dogmaTip.summary.echoCount > 0 && (
                <span className="dogma-tip-echo">
                  +{dogmaTip.summary.echoCount} {dogmaTip.summary.echoCount === 1 ? "Echo" : "Echoes"}
                </span>
              )}
            </div>
            <ul className="dogma-tip-list">
              {dogmaTip.summary.lines.map((line) => (
                <li key={line.seat} className="dogma-tip-row" data-player={line.seat}>
                  <span className="dogma-tip-counts">
                    <span className="dogma-tip-dot" aria-hidden="true" />
                    {dogmaTip.summary.ownerName} {dogmaTip.summary.ownerCount} · {line.name} {line.count}
                  </span>
                  <span className="dogma-tip-outcome">{line.summary}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}

function Details({
  panel,
  game,
  send,
  close,
  busy,
}: {
  panel: Inspect;
  game: Game;
  send: Send;
  close: () => void;
  busy: boolean;
}) {
  const c = useCards();
  const { id, stack, splay } = panel;
  const [current, focus] = useState(id);
  const { view: v, legalActions: actions } = game;
  const owner = panel.owner ?? v.viewer;
  const index = actions.findIndex(
    (a) =>
      "card" in a &&
      a.card === current &&
      !(a.type === "dogma" && (a.endorseJunkCard || a.auspice)) &&
      (a.type !== "dogma" || (a.boardOwner ?? v.viewer) === owner),
  );
  const action = actions[index];
  const auspiceIndex = actions.findIndex(
    (a) =>
      a.type === "dogma" &&
      a.card === current &&
      a.auspice &&
      !a.endorseJunkCard &&
      (a.boardOwner ?? v.viewer) === owner,
  );
  const isMuseum = pile(v, "museum", v.viewer).cards?.includes(current);
  const isDisplay = owner === v.viewer && pile(v, "display", v.viewer).cards?.includes(current);
  const sharedOwner = opponents(v).find((s) => pile(v, "hand", s).cards?.includes(current));
  const face = c.cards[current];
  const feature = face.featured;
  const dogma = action?.type === "dogma";
  const boardAchieveIndex =
    owner === v.viewer && id === current && stack
      ? actions.findIndex((a) => a.type === "achieve" && a.fromBoardColor === face.color)
      : -1;
  const myIcons = icons(v, v.viewer, c);
  const ours = feature ? (myIcons[feature] ?? 0) : 0;
  const ourPersons = myIcons.person ?? 0;
  const rivals = opponents(v);
  const endorsements = actions.flatMap((a, i) =>
    a.type === "dogma" &&
    a.card === current &&
    a.endorseCityColor &&
    a.endorseJunkCard &&
    (a.boardOwner ?? v.viewer) === owner
      ? [
          {
            city: board(v, v.viewer, a.endorseCityColor).cards?.at(-1),
            junk: a.endorseJunkCard,
            index: i,
          },
        ]
      : [],
  );
  const showcases = isDisplay
    ? actions.flatMap((a, i) => (a.type === "showcase" ? [{ dogma: a.dogma, index: i }] : []))
    : [];
  const activeEchoes = stack ? activeStackEchoes(c, stack, splay ?? "none") : [];
  const activeEchoIds = new Set(activeEchoes.map((e) => e.id));
  const primaryLabel = dogma
    ? owner !== v.viewer
      ? action.parley
        ? `Parley · Activate ${nameOf(game, owner)}’s dogma`
        : `Activate ${nameOf(game, owner)}’s dogma`
      : "Activate dogma"
    : isMuseum
      ? "Meld from Museum"
      : sharedOwner
        ? `Meld from ${nameOf(game, sharedOwner)}’s hand`
        : "Meld card";
  return (
    <Modal title={stack ? `${promptName(face.color)} stack` : "Card details"} close={close}>
      <Face
        id={current}
        full
        exposed={id !== current ? c.visible[splay ?? "none"] : undefined}
        highlightEcho={activeEchoIds.has(current)}
      />
      {(dogma || showcases.some((a) => a.dogma)) &&
        feature &&
        rivals.map((other) => {
          const theirs = icons(game.view, other, c)[feature] ?? 0;
          return (
            <p className="comparison" data-player={other} key={other}>
              <SymbolIcon name={feature} />
              You {ours} · {nameOf(game, other)} {theirs}{" "}
              <span>
                {dogmaPreview(
                  face.effects,
                  ours,
                  theirs,
                  nameOf(game, other),
                  rivals.length > 1,
                  isDistant(game.view, v.viewer, other),
                )}
              </span>
            </p>
          );
        })}
      {stack && current === id && activeEchoes.length > 0 && (
        <section className="active-echoes" aria-label="Echoes that will activate">
          <div className="active-echoes-head">
            <SymbolIcon name="echo" />
            <strong className="active-echoes-title">
              {activeEchoes.length === 1
                ? "1 Echo will activate before dogma"
                : `${activeEchoes.length} Echoes will activate (bottom to top)`}
            </strong>
          </div>
          <ol className="active-echoes-list">
            {activeEchoes.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="active-echo-link"
                  aria-pressed={item.id === current}
                  onClick={() => focus(item.id)}
                >
                  <b className="active-echo-card">
                    {item.name}
                    {item.top ? " · Top" : ""}
                  </b>
                  {item.effects.map((e) => (
                    <span className="active-echo-text" key={e.text}>
                      {e.text}
                    </span>
                  ))}
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}
      {action && (
        <button className="gold" type="button" disabled={busy} onClick={() => send(index)}>
          {primaryLabel}
        </button>
      )}
      {auspiceIndex >= 0 && (
        <>
          <h3>Auspice dogma</h3>
          {rivals.map((other) => {
            const theirs = icons(v, other, c).person ?? 0;
            return (
              <p className="comparison" data-player={other} key={`auspice-${other}`}>
                <SymbolIcon name="person" />
                You {ourPersons} · {nameOf(game, other)} {theirs}{" "}
                <span>
                  {dogmaPreview(
                    face.effects,
                    ourPersons,
                    theirs,
                    nameOf(game, other),
                    rivals.length > 1,
                    isDistant(v, v.viewer, other),
                  )}
                </span>
              </p>
            );
          })}
          <button type="button" className="gold" disabled={busy} onClick={() => send(auspiceIndex)}>
            Activate with Auspice
          </button>
        </>
      )}
      {boardAchieveIndex >= 0 && (
        <button type="button" className="gold" disabled={busy} onClick={() => send(boardAchieveIndex)}>
          Claim as achievement
        </button>
      )}
      {showcases.length > 0 && (
        <>
          <h3>Showcase</h3>
          <p>Finish this free action before your normal actions.</p>
          <div className="choices">
            {[...showcases]
              .sort((a, b) => Number(b.dogma) - Number(a.dogma))
              .map(({ dogma, index }) => (
                <button type="button" key={index} disabled={busy} onClick={() => send(index)}>
                  {dogma ? "Showcase with dogma" : "Showcase without dogma"}
                </button>
              ))}
          </div>
        </>
      )}
      {endorsements.length > 0 && (
        <>
          <h3>Endorse dogma</h3>
          <div className="choices">
            {endorsements.map(({ city, junk, index }) => (
              <button type="button" key={index} disabled={busy} onClick={() => send(index)}>
                <img alt="" src={`/art/${junk}.webp`} />
                <span>
                  Endorse with {city ? c.cards[city].name : "City"}
                  <small>Junk {c.cards[junk].name}</small>
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      {stack && stack.length > 1 && (
        <>
          <h3>
            {splay && splay !== "none" ? `Splayed ${splay}` : "Unsplayed"} · {stack.length} cards
          </h3>
          {splay && splay !== "none" && (
            <div className="stack-inspector">
              <Stack
                ids={stack}
                splay={splay}
                selectedId={current}
                activeEchoIds={activeEchoIds}
                onSelect={focus}
              />
            </div>
          )}
          <div className="choices">
            {[...stack].reverse().map((card) => {
              const echoActive = activeEchoIds.has(card);
              return (
                <button
                  type="button"
                  key={card}
                  data-set={c.cards[card].set}
                  data-active-echo={echoActive || undefined}
                  aria-pressed={card === current}
                  onClick={() => focus(card)}
                >
                  <img alt="" src={`/art/${card}.webp`} />
                  <span className="stack-choice-copy">
                    <span>
                      {c.cards[card].name}
                      {card === id ? " · Top" : ""}
                    </span>
                    <span className="stack-choice-badges">
                      {echoActive && (
                        <span className="echo-active-badge" title="Echo effect will activate">
                          <SymbolIcon name="echo" />
                          Echo
                        </span>
                      )}
                      <SetBadge set={c.cards[card].set} pill />
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </Modal>
  );
}

function Decks({
  v,
  draw,
  enabled,
  maxAge = Infinity,
}: {
  v: View;
  draw?: Action;
  enabled?: readonly Extension[];
  maxAge?: number;
}) {
  const next = draw?.type === "draw" ? draw.age : Infinity;
  // Ages above the table's highest age are never dealt, so they are not shown as empty decks.
  const ages = supplyAges(v).filter((age) => age <= maxAge);
  const first = ages.find((a) => a >= next && drawSupply(v, a));
  const sets = activeDeckSets(v, enabled);
  const multi = sets.length > 1;

  if (!multi) {
    return (
      <section className="decks" aria-label="Supply">
        <SetBadge set="base" pill />
        {ages.map((age) => {
          const count = setSupply(v, "base", age);
          const isNext = count > 0 && age === first;
          return (
            <div
              key={age}
              data-set="base"
              data-deck={age}
              data-deck-set="base"
              data-deck-age={age}
              data-next-draw={isNext || undefined}
              className={`deck-cell ${count ? (isNext ? "active" : "") : "empty"}`}
              title={`Age ${age} · Base · ${count} card${count === 1 ? "" : "s"} left${isNext ? " (next draw)" : ""}`}
            >
              <strong>{age}</strong>
              <small>×{count}</small>
            </div>
          );
        })}
      </section>
    );
  }

  return (
    <section className="decks decks-multi" aria-label="Supply">
      {sets.map((set) => {
        const rowHasNext =
          first !== undefined && isDrawDeckSet(set, first) && setSupply(v, set, first) > 0;
        return (
          <div key={set} className="deck-row" data-set={set} data-next-draw={rowHasNext || undefined}>
            <span className="deck-row-label">
              <SetBadge set={set} pill />
            </span>
            <div className="deck-cells">
              {ages.map((age) => {
                if (age === 0 && set !== "figures") {
                  return (
                    <div key={age} className="deck-cell deck-na" aria-hidden="true">
                      —
                    </div>
                  );
                }
                const count = setSupply(v, set, age);
                const isNext = count > 0 && age === first && isDrawDeckSet(set, age);
                const isPrimaryAnchor = age === 0 ? set === "figures" : set === "base";
                return (
                  <div
                    key={age}
                    data-set={set}
                    data-deck={isPrimaryAnchor ? age : undefined}
                    data-deck-set={set}
                    data-deck-age={age}
                    data-next-draw={isNext || undefined}
                    className={`deck-cell ${count ? (isNext ? "active" : "") : "empty"}`}
                    title={`Age ${age} · ${promptName(set)} · ${count} card${count === 1 ? "" : "s"} left${isNext ? " (next draw)" : ""}`}
                  >
                    <strong>{age}</strong>
                    <small>×{count}</small>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </section>
  );
}

export function Table({
  game,
  entries,
  send,
  fill,
  busy,
  menu,
  library,
  guide,
  start,
  autopilot,
  replay,
  watchBack,
}: TableProps) {
  const c = useCards();
  const { view: v, legalActions: actions } = game;
  const { turn } = v.store;
  const setup = turn.phase === "setup";
  const bot = needsBot(game);
  const actor = actingSeat(v);
  const name = (seat: Seat) => nameOf(game, seat);
  const absent = game.players?.[actor]?.kind === "open";
  const spectator = !!game.spectator;
  const mine = actor === v.viewer && !spectator;
  // Watching a game back, the viewer's own turns were theirs, unless a bot played their seat.
  const whose = !mine ? name(actor) : game.players?.[v.viewer]?.kind === "bot" ? "Your bot" : null;
  // A spectator follows the host's seat, which is not theirs.
  const own = spectator ? `${name(v.viewer)}’s` : "Your";
  const botStatus = absent
    ? `Waiting for ${name(actor)} to join`
    : `${whose ? `${whose}’s` : "Your"} ${v.pending ? "choice" : "turn"}`;
  const rivals = v.seats.filter((s) => s !== v.viewer);
  // A manual selection stays visible for this turn. Otherwise follow whichever bot acts next.
  const [inspection, inspect] = useState<{ seat: Seat; turn: number } | null>(null);
  const focused =
    inspection?.turn === turn.turnNumber
      ? inspection.seat
      : actor !== v.viewer
        ? actor
        : (entries.find((e) => e.seat !== v.viewer)?.seat ?? rivals[0]);
  const [compact, setCompact] = useState(() => localStorage.getItem("compact") === "on");
  const [logCollapsed, setLogCollapsed] = useState(() => {
    try {
      return localStorage.getItem("innovation.logCollapsed") === "1";
    } catch {
      return false;
    }
  });
  const [panel, show] = useState<Panel>(null);
  const [logCard, inspectLogCard] = useState<string | null>(null);
  const [hidden, hide] = useState<number | null>(null);
  const [review, reviewGame] = useState(false);
  const latestEntryId = entries[0]?.id ?? 0;
  const [seenState, setSeenState] = useState<{ matchId: string; id: number }>(() => ({
    matchId: v.matchId,
    id: latestEntryId,
  }));
  const seenEntryId = seenState.matchId === v.matchId ? seenState.id : latestEntryId;
  useEffect(() => {
    if (seenState.matchId !== v.matchId || (!logCollapsed && seenEntryId !== latestEntryId)) {
      setSeenState({ matchId: v.matchId, id: latestEntryId });
    } else if (panel === "history" && seenEntryId !== latestEntryId) {
      setSeenState({ matchId: v.matchId, id: latestEntryId });
    }
  }, [v.matchId, latestEntryId, logCollapsed, panel, seenEntryId, seenState.matchId]);
  const unreadLogCount =
    logCollapsed && panel !== "history" ? entries.filter((e) => e.id > seenEntryId).length : 0;
  const toggleLogCollapsed = useCallback(() => {
    setLogCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("innovation.logCollapsed", next ? "1" : "0");
      } catch {
        // Ignore storage errors in restricted contexts.
      }
      if (!next) {
        setSeenState({ matchId: v.matchId, id: latestEntryId });
      }
      return next;
    });
  }, [v.matchId, latestEntryId]);
  useEffect(() => {
    if (setup) return;
    const isEditable = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      if (target.isContentEditable) return true;
      const tag = target.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (isEditable(e.target)) return;
      const key = e.key.toLowerCase();
      if (key === "l" && panel === null && !logCard) {
        e.preventDefault();
        toggleLogCollapsed();
      } else if (key === "h" && !logCard) {
        if (panel === "history") {
          e.preventDefault();
          show(null);
        } else if (panel === null) {
          e.preventDefault();
          show("history");
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setup, panel, logCard, toggleLogCollapsed]);
  const hand = pile(v, "hand", v.viewer).cards ?? [];
  const draw = actions.find((a) => a.type === "draw");
  const age = supplyAges(v).find((age) => draw && age >= draw.age && drawSupply(v, age));
  const showcase = actions.some((a) => a.type === "showcase")
    ? pile(v, "display", v.viewer).cards?.[0]
    : undefined;
  const canClaim = actions.some((a) => a.type === "achieve");
  const canDecree = actions.some((a) => a.type === "decree");
  const q = actions[0]?.type === "answer" ? actions[0].choice : null;
  const turnAlerts = useTurnNotifications(game, entries, Boolean(replay));
  const submit: Send = (index, selected) => {
    show(null);
    inspectLogCard(null);
    turnAlerts.dismissToast();
    send(index, selected);
  };
  const close = () => show(null);
  const outcome = v.status.winners.length ? `${v.status.winners.map(name).join(" & ")} won` : "Draw";
  return (
    <main className="table">
      <Particles table />
      <header className="toolbar">
        <button className="circle" type="button" aria-label="Main menu" title="Main menu" onClick={menu}>
          <House />
        </button>
        <span className="wordmark">Innovation</span>
        <div
          className="turn"
          role="status"
          data-yours={(!setup && !v.status.finished && !bot) || undefined}
        >
          {v.status.finished
            ? outcome
            : setup
              ? "Opening meld"
              : q
                ? "Your choice"
                : bot
                  ? `${botStatus}${autopilot?.paused ? " · paused" : ""}`
                  : "Your turn"}
          {!setup && !v.status.finished && (
            <small>
              {spectator && (game.admin ? "Admin · " : "Spectating · ")}
              {replay && "Replay · "}
              Turn {turn.turnNumber} · {turn.actionsRemaining}{" "}
              {turn.actionsRemaining === 1 ? "action" : "actions"}
            </small>
          )}
        </div>
        <div className="tool-group">
          {autopilot && !v.status.finished && (
            <>
              <button
                className="circle"
                type="button"
                aria-label={autopilot.paused ? "Resume bots" : "Pause bots"}
                title={autopilot.paused ? "Resume bots" : "Pause bots"}
                aria-pressed={autopilot.paused}
                onClick={autopilot.pause}
              >
                {autopilot.paused ? <Play /> : <Pause />}
              </button>
              <button
                className="circle"
                type="button"
                aria-label="Fast bots"
                title={autopilot.fast ? "Bots at full speed" : "Bots at normal speed"}
                aria-pressed={autopilot.fast}
                onClick={autopilot.speed}
              >
                <FastForward />
              </button>
            </>
          )}
          {game.watchLink && (
            <button
              className="circle"
              type="button"
              aria-label="Spectator link"
              title="Spectator link"
              onClick={() => show("watch")}
            >
              <Eye />
            </button>
          )}
          {game.invites && !setup && (
            <button
              className="circle"
              type="button"
              aria-label="Invite friends"
              title="Invite friends"
              onClick={() => show("invites")}
            >
              <UserPlus />
            </button>
          )}
          {!spectator && !replay && !autopilot && (
            <TurnAlertToggle
              alertsOn={turnAlerts.alertsOn}
              permission={turnAlerts.permission}
              pushActive={turnAlerts.pushActive}
              onToggle={() => void turnAlerts.toggleAlerts()}
            />
          )}
          <button
            className="circle"
            type="button"
            aria-label="Match history"
            title="Match history (H)"
            onClick={() => show("history")}
          >
            <ScrollText />
          </button>
          <button
            className="circle"
            type="button"
            aria-label="Card Library"
            title="Card Library"
            onClick={library}
          >
            <GalleryVerticalEnd />
          </button>
          <button
            className="circle"
            type="button"
            aria-label="How to Play"
            title="How to Play"
            onClick={guide}
          >
            <BookOpen />
          </button>
          <ThemeToggle />
          <Tools />
        </div>
      </header>
      <TurnToast
        toast={turnAlerts.toast}
        liveAnnouncement={turnAlerts.liveAnnouncement}
        dismiss={turnAlerts.dismissToast}
      />
      {setup ? (
        <section className="opening">
          <div className="edition">
            <i />
            <span className={game.extensions?.length ? "enabled-sets" : ""}>
              Age 1{game.extensions?.length ? ` · ${game.extensions.map(promptName).join(" + ")}` : ""}
            </span>
            <i />
          </div>
          <h1>
            {!bot ? "Choose your first card" : botTurn(game) ? "Revealing cards…" : `${botStatus}…`}
          </h1>
          <p>
            All {v.seats.length} players choose in secret. The first card alphabetically starts the game.
          </p>
          <Invites game={game} busy={busy} fill={fill} />
          <div className="openers">
            {hand.map((id) => (
              <button
                className="opener"
                data-card={id}
                type="button"
                key={id}
                aria-label={`Meld ${c.cards[id].name}`}
                disabled={busy || bot}
                onClick={() =>
                  submit(actions.findIndex((a) => a.type === "initial_meld" && a.card === id))
                }
              >
                <Face id={id} full />
                <span className="gold">
                  Meld {c.cards[id].name}
                  <ChevronRight />
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : (
        <div className="match-layout" data-log-collapsed={logCollapsed || undefined}>
          <Journal
            entries={entries}
            pending={v.pending}
            name={name}
            open={() => show("history")}
            inspect={inspectLogCard}
            collapsed={logCollapsed}
            unread={unreadLogCount}
            onToggleCollapse={toggleLogCollapsed}
          />
          <div className={`playfield ${compact ? "compact" : ""}`}>
            <div className="opponent-area">
              {rivals.length > 1 && (
                <fieldset className="opponent-tabs" aria-label="Opponent boards">
                  {rivals.map((seat) => (
                    <button
                      key={seat}
                      type="button"
                      data-player={seat}
                      aria-label={`View ${name(seat)}’s board`}
                      aria-pressed={focused === seat}
                      onClick={() => inspect({ seat, turn: turn.turnNumber })}
                    >
                      <Emblem seat={seat} />
                      {name(seat)}
                      <span data-stat="trophy">
                        <Trophy aria-hidden="true" />
                        {v.store.eliminated?.includes(seat) ? "Out" : achievementCount(v, seat, c)}
                      </span>
                    </button>
                  ))}
                </fieldset>
              )}
              <Player
                key={focused}
                enabled={game.extensions}
                compact={compact}
                v={v}
                seat={focused}
                name={name(focused)}
                nameOfSeat={name}
                active={!v.status.finished && actor === focused}
                show={show}
                allHands={game.admin?.allHands}
              />
            </div>
            <Decks v={v} draw={draw} enabled={game.extensions} maxAge={game.rules?.maxAge} />
            <Player
              enabled={game.extensions}
              compact={compact}
              v={v}
              seat={v.viewer}
              name={name(v.viewer)}
              nameOfSeat={name}
              active={!v.status.finished && actor === v.viewer}
              show={show}
            />
            <section className="hand">
              <div className="hand-line">
                <h3>
                  {own} hand · {spectator ? pile(v, "hand", v.viewer).count : hand.length}
                </h3>
                <button
                  type="button"
                  className="compact-toggle"
                  aria-pressed={compact}
                  onClick={() => {
                    localStorage.setItem("compact", compact ? "off" : "on");
                    setCompact(!compact);
                  }}
                >
                  <PanelsTopLeft size={18} />
                  Compact view
                </button>
              </div>
              <div className="hand-row">
                <div className="hand-cards">
                  {hand.length ? (
                    hand.map((id) => (
                      <button
                        key={id}
                        type="button"
                        data-card={id}
                        aria-label={`Inspect ${c.cards[id].name}`}
                        onClick={() => show({ kind: "inspect", id })}
                      >
                        <Face id={id} />
                      </button>
                    ))
                  ) : (
                    <p>
                      {!spectator
                        ? "Your hand is empty."
                        : game.admin?.allHands
                          ? "This hand is empty."
                          : game.admin
                            ? "Hands stay hidden at tables where people play."
                            : "Hands are hidden from spectators."}
                    </p>
                  )}
                </div>
                <div className="actions">
                  {replay ? (
                    <>
                      <ReplayBar replay={replay} />
                      <button type="button" className="gold" onClick={replay.exit}>
                        <X />
                        Exit replay
                      </button>
                    </>
                  ) : v.status.finished ? (
                    <button type="button" className="gold" onClick={() => reviewGame(false)}>
                      View result
                    </button>
                  ) : q ? (
                    <button type="button" className="gold" onClick={() => hide(null)}>
                      <Eye />
                      Your choice
                    </button>
                  ) : showcase ? (
                    <button
                      type="button"
                      className="gold"
                      disabled={busy}
                      onClick={() => show({ kind: "inspect", id: showcase, owner: v.viewer })}
                    >
                      <Gem />
                      Showcase
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="gold"
                      disabled={!draw || busy}
                      onClick={() => draw && submit(actions.indexOf(draw))}
                    >
                      <Plus />
                      {bot ? botStatus : age !== undefined ? `Draw · Age ${age}` : "End by draw"}
                    </button>
                  )}
                  <button
                    type="button"
                    className={canClaim ? "can-claim" : ""}
                    onClick={() => show("achievements")}
                  >
                    <Trophy />
                    {canClaim ? "Claim achievement" : "Achievements"}
                  </button>
                  {game.extensions?.includes("figures") && (
                    <button
                      type="button"
                      className={canDecree ? "can-claim" : ""}
                      onClick={() => show("decrees")}
                    >
                      <Scale />
                      {canDecree ? "Issue Decree" : "Decrees"}
                    </button>
                  )}
                </div>
              </div>
            </section>
          </div>
        </div>
      )}
      {panel === "achievements" && (
        <Modal title="Achievements" close={close}>
          <AchievementList game={game} busy={busy} send={submit} />
        </Modal>
      )}
      {panel === "decrees" && (
        <Modal title="Decrees" close={close}>
          <DecreeList game={game} busy={busy} send={submit} />
        </Modal>
      )}
      {panel === "watch" && game.watchLink && (
        <Modal title="Spectator link" close={close}>
          <WatchLink link={game.watchLink} />
        </Modal>
      )}
      {panel === "invites" && (
        <Modal title="Invite friends" close={close}>
          <Invites game={game} busy={busy} fill={fill} />
        </Modal>
      )}
      {panel === "history" && (
        <Modal title="Match history" close={close}>
          <HistoryPanel entries={entries} seats={v.seats} name={name} inspect={inspectLogCard} />
        </Modal>
      )}
      {typeof panel === "object" &&
        panel?.kind === "forecast" &&
        (() => {
          const seat = panel.seat;
          const isOwn = seat === v.viewer && !spectator;
          const forecastPile = pile(v, "forecast", seat);
          const hasFaces = Boolean(forecastPile.cards?.length) && isOwn;
          const title = isOwn ? `${own} Forecast` : `${name(seat)}’s Forecast`;
          return (
            <Modal title={title} close={close}>
              <p>
                {isOwn
                  ? "When you meld a card, a forecast card of the same or a lower value can enter play."
                  : `When ${name(seat)} melds a card, a forecast card of the same or a lower value can enter play.`}
              </p>
              {forecastPile.count ? (
                hasFaces ? (
                  <div className="gallery">
                    {forecastPile.cards?.map((id) => (
                      <button type="button" key={id} onClick={() => show({ kind: "inspect", id })}>
                        <Face id={id} />
                      </button>
                    ))}
                  </div>
                ) : (
                  <FaceDownPileGallery targetPile={forecastPile} />
                )
              ) : (
                <p>{isOwn ? "Your Forecast is empty." : `${name(seat)}’s Forecast is empty.`}</p>
              )}
            </Modal>
          );
        })()}
      {typeof panel === "object" &&
        panel?.kind === "safe" &&
        (() => {
          const seat = panel.seat;
          const safePile = pile(v, "safe", seat);
          return (
            <Modal title={`${name(seat)}’s Safe`} close={close}>
              {safePile.count ? (
                <FaceDownPileGallery targetPile={safePile} />
              ) : (
                <p>{name(seat)}’s Safe is empty.</p>
              )}
            </Modal>
          );
        })()}
      {typeof panel === "object" &&
        panel?.kind === "score" &&
        (() => {
          const seat = panel.seat;
          const isOwn = seat === v.viewer && !spectator;
          const scorePile = pile(v, "score", seat);
          const pts = scorePoints(v, seat, c);
          const pilePts = scorePilePoints(v, seat, c);
          const bonus = bonusPoints(v, seat, c);
          const hasFaces = Boolean(scorePile.cards?.length) && isOwn;
          const title = isOwn ? `${own} score pile` : `${name(seat)}’s score pile`;
          return (
            <Modal title={title} close={close}>
              <p className="score-summary-line">
                <strong className="num-trophy">{achievementCount(v, seat, c)}</strong> achievements ·{" "}
                <strong className="num-accent">{achievements(v, seat).length}</strong> standard ages
              </p>
              {isOwn ? (
                game.extensions?.some(
                  (id) => id === "echoes" || id === "cities" || id === "figures",
                ) && (
                  <p className="score-summary-line">
                    <strong className="num-score">{yourPoints(v, c)}</strong> total points including{" "}
                    <strong className="num-bonus">{bonus}</strong> from visible bonuses.
                  </p>
                )
              ) : (
                <p className="score-summary-line">
                  {pts !== null ? (
                    <>
                      <strong className="num-score">{pts}</strong> total points (
                      <strong className="num-accent">{pilePts ?? 0}</strong> from{" "}
                      <strong className="num-accent">{scorePile.count}</strong> face-down card
                      {scorePile.count === 1 ? "" : "s"}
                      {bonus > 0 && (
                        <>
                          {" "}
                          + <strong className="num-bonus">{bonus}</strong> from visible bonuses
                        </>
                      )}
                      ).
                    </>
                  ) : (
                    <>
                      <strong className="num-accent">{scorePile.count}</strong> face-down card
                      {scorePile.count === 1 ? "" : "s"} in score pile
                      {bonus > 0 && (
                        <>
                          {" "}
                          + <strong className="num-bonus">{bonus}</strong> from visible bonuses
                        </>
                      )}
                      .
                    </>
                  )}
                </p>
              )}
              {scorePile.count ? (
                hasFaces ? (
                  <div className="gallery">
                    {scorePile.cards?.map((id) => (
                      <button key={id} type="button" onClick={() => show({ kind: "inspect", id })}>
                        <Face id={id} />
                      </button>
                    ))}
                  </div>
                ) : (
                  <FaceDownPileGallery targetPile={scorePile} />
                )
              ) : (
                <p>
                  {isOwn
                    ? "You haven’t scored any cards yet."
                    : `${name(seat)} hasn’t scored any cards yet.`}
                </p>
              )}
            </Modal>
          );
        })()}
      {typeof panel === "object" && panel?.kind === "museum" && (
        <Modal
          title={panel.seat === v.viewer && !spectator ? "Your Museum" : `${name(panel.seat)}’s Museum`}
          close={close}
        >
          <p>{v.store.museumSupply ?? 0} museum markers left.</p>
          {pile(v, "museum", panel.seat).count ? (
            <div className="gallery">
              {pile(v, "museum", panel.seat).cards?.map((id) => (
                <button key={id} type="button" onClick={() => show({ kind: "inspect", id })}>
                  <Face id={id} />
                </button>
              ))}
            </div>
          ) : (
            <p>This Museum is empty.</p>
          )}
        </Modal>
      )}
      {typeof panel === "object" &&
        panel?.kind === "hand" &&
        (() => {
          const seat = panel.seat;
          const handPile = pile(v, "hand", seat);
          const hasFaces = Boolean(handPile.cards?.length);
          return (
            <Modal title={`${name(seat)}’s hand`} close={close}>
              {hasFaces && !game.admin?.allHands && (
                <p>You can inspect and meld these cards during your first action.</p>
              )}
              {handPile.count ? (
                hasFaces ? (
                  <div className="gallery">
                    {handPile.cards?.map((id) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => show({ kind: "inspect", id, owner: seat })}
                      >
                        <Face id={id} />
                      </button>
                    ))}
                  </div>
                ) : (
                  <FaceDownPileGallery targetPile={handPile} />
                )
              ) : (
                <p>This hand is empty.</p>
              )}
            </Modal>
          );
        })()}
      {typeof panel === "object" && panel?.kind === "inspect" && (
        <Details game={game} panel={panel} close={close} busy={busy} send={submit} />
      )}
      {logCard && c.cards[logCard] && (
        <Modal title="Card details" close={() => inspectLogCard(null)}>
          <Face id={logCard} full />
        </Modal>
      )}
      {q && hidden !== game.streamSeq && (
        <Choice
          key={game.streamSeq}
          game={game}
          q={q}
          send={submit}
          busy={busy}
          hide={() => hide(game.streamSeq)}
        />
      )}
      {v.status.finished && !review && !replay && (
        <Endgame
          game={game}
          busy={busy}
          start={start}
          menu={menu}
          close={() => reviewGame(true)}
          watchBack={watchBack}
        />
      )}
    </main>
  );
}
