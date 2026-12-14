import {
  X,
  BookOpen,
  Play,
  GalleryVerticalEnd,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Volume2,
  Music,
  AudioLines,
  VolumeX,
  Maximize,
  Minimize,
  Snowflake,
} from "lucide-react";
import { type PointerEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { type Channel, cue, setVolume, volume } from "./sound";
import { type Game, specials, promptName } from "./model";
import { MotionToggle, Particles, ThemePicker, useTheme } from "./theme";
import { ChristmasScene } from "./christmas-scene";
import { WonderScene } from "./wonder-scene";

export function Modal({
  title,
  children,
  close,
  wide = false,
  footer,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      aria-label={title}
      className={wide ? "wide" : ""}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header className="dialog-head">
        <h2>{title}</h2>
        <button className="circle" aria-label="Close" type="button" onClick={close}>
          <X />
        </button>
      </header>
      <div className="dialog-body">{children}</div>
      {footer}
    </dialog>
  );
}

function Crest({ christmas }: { christmas: boolean }) {
  return (
    <div className="crest-stage" aria-hidden="true">
      <div className="astrolabe-halo" />
      <svg
        className="crest"
        viewBox="-130 -58 260 111"
        fill="none"
        stroke="currentColor"
        aria-hidden="true"
      >
        <g className="crest-ring">
          <circle r="30" strokeWidth="0.75" />
          <circle r="26" strokeDasharray=".6 2" />
          <circle r="35" strokeWidth=".5" />
          {Array.from({ length: 48 }, (_, i) => i * 7.5).map((a) => (
            <path
              key={a}
              transform={`rotate(${a})`}
              d={
                a % 45 === 0
                  ? "M0 -34 L-2 -39 L0 -51 L2 -39Z"
                  : a % 15 === 0
                    ? "M0 -32V-43"
                    : "M0 -33V-38"
              }
              strokeWidth=".9"
              fill="currentColor"
            />
          ))}
        </g>
        <path d="M-126 0H-48M48 0H126M53 -4H81M-53 -4H-81M53 4H68M-53 4H-68" strokeWidth=".7" />
        {[-92, -61, 61, 92].map((x) => (
          <path
            key={x}
            transform={`translate(${x})`}
            fill="currentColor"
            d="M0 -4Q0 0 5 0Q0 0 0 4Q0 0 -5 0Q0 0 0 -4"
          />
        ))}
        <g className="crest-core">
          {christmas ? (
            <Snowflake x="-22" y="-22" size="44" strokeWidth="1.2" />
          ) : (
            <>
              <path
                d="M0 -23C2 -7 5 -4 20 -1C5 1 3 5 0 21C-3 5 -5 1 -20 -1C-5 -4 -2 -7 0 -23Z"
                fill="currentColor"
                stroke="none"
              />
              <path d="M-14 -15L0 -7L14 -15L7 -1L14 13L0 6L-14 13L-7 -1Z" />
              <path d="M0 -10 L3 -1 L0 8 L-3 -1Z" stroke="none" fill="#79502d" />
            </>
          )}
        </g>
      </svg>
    </div>
  );
}
function Frame() {
  return (
    <div className="frame" aria-hidden="true">
      {["tl", "tr", "bl", "br"].map((pos) => (
        <svg
          aria-hidden="true"
          key={pos}
          className={pos}
          viewBox="0 0 84 84"
          stroke="currentColor"
          fill="none"
        >
          <path d="M0 70V21L21 0H70M0 33L8 25V8H25L33 0M14 37V22L22 14H37" />
          <path d="M0 0L6 2L8 8L2 6ZM14 14L18 15L22 22L15 18Z" fill="currentColor" />
        </svg>
      ))}
    </div>
  );
}
function VolumeControl({ channel, change }: { channel: Channel; change: () => void }) {
  const value = volume(channel);
  const [last, remember] = useState(value || 35);
  const label = channel === "music" ? "Background music" : "Sound effects";
  function adjust(next: number) {
    setVolume(channel, next);
    if (next > 0) remember(next);
    change();
  }
  return (
    <div className="volume-control">
      <label htmlFor={channel}>
        {channel === "music" ? <Music /> : <AudioLines />}
        {label}
      </label>
      <span className="volume-number">{value}%</span>
      <input
        id={channel}
        type="range"
        min="0"
        max="100"
        step="1"
        value={value}
        onChange={(event) => adjust(event.target.valueAsNumber)}
        onPointerUp={() => {
          if (channel === "effects") cue("turn");
        }}
      />
      <button
        type="button"
        className="circle"
        aria-label={`${value ? "Mute" : "Enable"} ${label.toLowerCase()}`}
        onClick={() => {
          adjust(value ? 0 : last);
          if (channel === "effects" && !value) cue("turn");
        }}
      >
        {value ? <Volume2 /> : <VolumeX />}
      </button>
    </div>
  );
}
export function Tools() {
  const [open, setOpen] = useState(false);
  const [, refresh] = useState(0);
  const change = () => refresh((i) => i + 1);
  const [full, setFull] = useState(!!document.fullscreenElement);
  useEffect(() => {
    const update = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  return (
    <div className="tools">
      <MotionToggle />
      <button
        className="circle"
        type="button"
        title="Audio settings"
        aria-label="Audio settings"
        onClick={() => setOpen(true)}
      >
        {volume("music") || volume("effects") ? <Volume2 /> : <VolumeX />}
      </button>
      {open && (
        <Modal title="Audio settings" close={() => setOpen(false)}>
          <VolumeControl channel="music" change={change} />
          <VolumeControl channel="effects" change={change} />
        </Modal>
      )}
      {document.fullscreenEnabled && (
        <button
          className="circle fullscreen"
          type="button"
          title={full ? "Exit fullscreen" : "Fullscreen"}
          aria-label={full ? "Exit fullscreen" : "Fullscreen"}
          onClick={() =>
            void (
              document.fullscreenElement
                ? document.exitFullscreen()
                : document.documentElement.requestFullscreen()
            ).catch(() => setFull(!!document.fullscreenElement))
          }
        >
          {full ? <Minimize /> : <Maximize />}
        </button>
      )}
    </div>
  );
}
type MenuProps = {
  game: Game | null;
  start: () => void;
  resume: () => void;
  guide: () => void;
  library: () => void;
  busy: boolean;
};
export function Menu({ game, start, resume, guide, library, busy }: MenuProps) {
  const { theme, ambient } = useTheme();
  const christmas = theme === "christmas";
  const [scene, setScene] = useState(0);
  const [previous, setPrevious] = useState<number | null>(null);
  const menuRef = useRef<HTMLElement>(null);
  const rafRef = useRef(0);
  const saved = game && !game.view.status.finished;
  const name = specials[scene];
  const prevName = previous !== null ? specials[previous] : null;
  const next = (n: number) => {
    const animate = ambient && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setPrevious(animate ? scene : null);
    setScene((scene + n + specials.length) % specials.length);
  };
  useEffect(() => {
    if (previous === null) return;
    const timer = setTimeout(() => setPrevious(null), 900);
    return () => clearTimeout(timer);
  }, [previous]);
  useEffect(() => {
    return () => cancelAnimationFrame(rafRef.current);
  }, []);
  function handlePointerMove(event: PointerEvent<HTMLElement>) {
    if (
      event.pointerType !== "mouse" ||
      !ambient ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const node = menuRef.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const px = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
    const py = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      node.style.setProperty("--px", px.toFixed(3));
      node.style.setProperty("--py", py.toFixed(3));
    });
  }
  function handlePointerLeave() {
    cancelAnimationFrame(rafRef.current);
    const node = menuRef.current;
    if (!node) return;
    node.style.setProperty("--px", "0");
    node.style.setProperty("--py", "0");
  }
  return (
    <main
      className="menu"
      ref={menuRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      <div
        className="scene-stage"
        data-layered={christmas || name === "wonder" ? "true" : undefined}
        aria-hidden="true"
      >
        {christmas ? (
          <ChristmasScene />
        ) : (
          <>
            {prevName === "wonder" ? (
              <WonderScene key="prev-wonder" className="outgoing" />
            ) : (
              prevName && (
                <div
                  key={`prev-${prevName}`}
                  className={`scene outgoing ${prevName}`}
                  style={{ backgroundImage: `url(/art/${prevName}.webp)` }}
                />
              )
            )}
            {name === "wonder" ? (
              <WonderScene key="wonder" className={prevName ? "active entering" : "active"} />
            ) : (
              <div
                key={name}
                className={`scene active ${prevName ? "entering " : ""}${name}`}
                style={{ backgroundImage: `url(/art/${name}.webp)` }}
              />
            )}
          </>
        )}
      </div>
      <div className="shade" />
      <Particles />
      <Frame />
      <ThemePicker />
      <Tools />
      <section className="title-block">
        <Crest christmas={christmas} />
        <h1>Innovation</h1>
        <div className="edition">
          <i />
          Ultimate
          <i />
        </div>
        <nav aria-label="Main menu">
          <button
            className="plaque primary"
            type="button"
            disabled={busy}
            onClick={saved ? resume : start}
          >
            <span>
              {saved ? <ArrowRight /> : <Play fill="currentColor" />}
              {saved && (game.extensions?.length || game.view.seats.length > 2) ? (
                <b className="resume-label">
                  Continue
                  <small>
                    {game.view.seats.length} players ·{" "}
                    {game.extensions?.map(promptName).join(" + ") || "Base"}
                  </small>
                </b>
              ) : saved ? (
                "Continue"
              ) : (
                "New Game"
              )}
            </span>
          </button>
          {saved && (
            <button type="button" className="plaque" onClick={start} disabled={busy}>
              <span>
                <RotateCcw />
                New Game
              </span>
            </button>
          )}
          <button type="button" className="plaque" onClick={library}>
            <span>
              <GalleryVerticalEnd />
              Card Library
            </span>
          </button>
          <button type="button" className="plaque" onClick={guide}>
            <span>
              <BookOpen />
              How to Play
            </span>
          </button>
        </nav>
      </section>
      {!christmas && (
        <div className="scenes">
          <button aria-label="Previous illustration" type="button" onClick={() => next(-1)}>
            <ChevronLeft />
          </button>
          <div>
            <strong aria-live="polite">{promptName(name)}</strong>
            <div className="dots">
              {specials.map((s, i) => (
                <i key={s} className={scene === i ? "lit" : ""} />
              ))}
            </div>
          </div>
          <button aria-label="Next illustration" type="button" onClick={() => next(1)}>
            <ChevronRight />
          </button>
        </div>
      )}
    </main>
  );
}
export function Guide({ close }: { close: () => void }) {
  return (
    <Modal title="How to Play" close={close}>
      <div className="guide">
        <h3>Race for achievements</h3>
        <p>
          The base game requires six achievements with two players, five with three players and four with
          four players. Each extension adds one to the target. Unseen adds a Safe for secrets. Echoes
          adds a Forecast, bonus points and echo effects that run before dogma.
        </p>
        <p>
          Cities trigger icons when melded. Visible fountains and eligible flags count as achievements. A
          matching top city can endorse a dogma by junking a card from your hand.
        </p>
        <p>
          Artifacts can enter your Display when you cover a top card. On your next turn, resolve the free
          Showcase before your normal actions. You can later meld an artifact from your Museum.
        </p>
        <p>
          Figures bring historical leaders with passive Karma effects and Person icons. You may activate
          a dogma with Auspice to compare Person icons instead, or junk your hand to issue one of the
          five Decrees. If you end an action with more than one top Figure, extra Figures fade to your
          score pile.
        </p>
        <p>
          Everyone chooses one opening card in secret. All cards enter play together. The first card
          alphabetically takes the first turn. Each turn gives you two actions, except for the first turn
          (the first two turns in a four-player game), which gives you one.
        </p>
        <p>
          Choose an opponent’s name to inspect their board. Claimed special achievements show the owner’s
          name, color and emblem.
        </p>

        <h3>Draw or meld</h3>
        <p>
          Draw a card at the age of your highest top card, moving up to the next available pile if
          needed. Or choose a card in your hand and meld it on top of its color stack.
        </p>
        <h3>Activate a dogma</h3>
        <p>
          Choose the top card of a stack to use its effects. Compare its featured symbol with each
          opponent. Players with at least as many share the regular effects before you. Demands apply to
          players with fewer.
        </p>
        <p>
          Splay left to reveal the right edge, right to reveal the left edge, or up to reveal the bottom
          row. Aslant reveals both the left edge and the bottom row. Hexagons do not count.
        </p>
        <p>
          Compact view hides the layers. Both views count the same visible symbols. Select any stack to
          inspect its cards and see which symbols contribute.
        </p>
        <h3>Parley (4+ players)</h3>
        <p>
          In four-player games, your immediate neighbors in turn order are adjacent and the player seated
          across from you is distant. Interactions with adjacent players follow normal rules.
        </p>
        <p>
          To interact with a distant player, you may Parley by returning a card from your hand to the
          bottom of its deck: return a card to share a distant player’s dogma (even if you have more of
          the featured symbol), return a card to avoid a distant player’s demand, or return a card on
          your turn to activate a top card on a distant player’s board (using your own symbols; because
          you are the active player, that distant opponent must also Parley to share).
        </p>
        <h3>Claim an achievement</h3>
        <p>
          You need a top card at least as high as the age and five points per age in your score pile. For
          Age 2, that means a top card of 2 or higher and 10 points. Claiming keeps your points. Special
          achievements award themselves as soon as you qualify.
        </p>
        <h3>Other ways to win</h3>
        <p>
          Some cards can win the game directly. If a draw goes beyond Age 11, the highest score wins,
          with achievements breaking ties.
        </p>
      </div>
    </Modal>
  );
}
