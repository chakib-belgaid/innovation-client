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
  VolumeX,
  Maximize,
  Minimize,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type Game, specials, promptName } from "./model";

export function Modal({
  title,
  children,
  close,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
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
    </dialog>
  );
}

export function Crest() {
  return (
    <svg
      className="crest"
      viewBox="-130 -58 260 111"
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
    >
      <circle r="30" strokeWidth="0.75" />
      <circle r="26" strokeDasharray=".6 2" />
      <circle r="35" strokeWidth=".5" />
      {Array.from({ length: 48 }, (_, i) => i * 7.5).map((a) => (
        <path
          key={a}
          transform={`rotate(${a})`}
          d={a % 45 === 0 ? "M0 -34 L-2 -39 L0 -51 L2 -39Z" : a % 15 === 0 ? "M0 -32V-43" : "M0 -33V-38"}
          strokeWidth=".9"
          fill="currentColor"
        />
      ))}
      <path d="M-126 0H-48M48 0H126M53 -4H81M-53 -4H-81M53 4H68M-53 4H-68" strokeWidth=".7" />
      {[-92, -61, 61, 92].map((x) => (
        <path
          key={x}
          transform={`translate(${x})`}
          fill="currentColor"
          d="M0 -4Q0 0 5 0Q0 0 0 4Q0 0 -5 0Q0 0 0 -4"
        />
      ))}
      <path
        d="M0 -23C2 -7 5 -4 20 -1C5 1 3 5 0 21C-3 5 -5 1 -20 -1C-5 -4 -2 -7 0 -23Z"
        fill="currentColor"
        stroke="none"
      />
      <path d="M-14 -15L0 -7L14 -15L7 -1L14 13L0 6L-14 13L-7 -1Z" />
      <path d="M0 -10 L3 -1 L0 8 L-3 -1Z" stroke="none" fill="#79502d" />
    </svg>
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
let audio: AudioContext | undefined;
export function chime() {
  if (localStorage.sounds !== "on" || !window.AudioContext) return;
  audio ??= new AudioContext();
  const ctx = audio;
  void ctx.resume();
  for (const [i, hz] of [587.33, 880, 1174.66].entries()) {
    const wave = ctx.createOscillator(),
      gain = ctx.createGain(),
      t = ctx.currentTime + i * 0.055;
    wave.frequency.value = hz;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.038 / (i + 1), t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.53);
    wave.connect(gain).connect(ctx.destination);
    wave.start(t);
    wave.stop(t + 0.55);
  }
}
export function Tools() {
  const [sounds, setSounds] = useState(localStorage.sounds === "on");
  const [full, setFull] = useState(!!document.fullscreenElement);
  useEffect(() => {
    const update = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  return (
    <div className="tools">
      <button
        className="circle"
        type="button"
        title={sounds ? "Mute sounds" : "Enable sounds"}
        aria-label={sounds ? "Mute sounds" : "Enable sounds"}
        onClick={() => {
          localStorage.sounds = sounds ? "off" : "on";
          setSounds(!sounds);
          chime();
        }}
      >
        {sounds ? <Volume2 /> : <VolumeX />}
      </button>
      {document.fullscreenEnabled && (
        <button
          className="circle"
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
  const [scene, setScene] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const saved = game && !game.view.status.finished;
  const name = specials[scene];
  const next = (n: number) => setScene((scene + n + specials.length) % specials.length);
  return (
    <main className="menu">
      <div
        key={name}
        className={`scene ${name}`}
        style={{ backgroundImage: `url(/art/${name}.webp)` }}
      />
      <div className="shade" />
      <div className="fireflies" aria-hidden="true">
        {Array.from({ length: 30 }, (_, i) => i + 1).map((i) => (
          <i
            key={i}
            style={{
              left: `${(i * 53) % 97}%`,
              top: `${32 + ((i * 29) % 65)}%`,
              animationDelay: `-${i * 1.35}s`,
              animationDuration: `${7 + (i % 8)}s`,
            }}
          />
        ))}
      </div>
      <Frame />
      <Tools />
      <section className="title-block">
        <Crest />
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
              {saved ? "Continue" : "New Game"}
            </span>
          </button>
          {saved && (
            <button type="button" className="plaque" onClick={() => setConfirm(true)}>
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
      {confirm && (
        <Modal title="Start a new game?" close={() => setConfirm(false)}>
          <p>This replaces your saved game against Atlas.</p>
          <button type="button" disabled={busy} className="gold" onClick={start}>
            Replace game
          </button>
        </Modal>
      )}
    </main>
  );
}
export function Guide({ close }: { close: () => void }) {
  return (
    <Modal title="How to Play" close={close}>
      <div className="guide">
        <h3>Race to six achievements</h3>
        <p>
          You and Atlas each choose one opening card in secret. Both cards enter play together. The first
          card alphabetically takes the first turn and gets one action. Each turn after that gives you
          two actions, in any combination.
        </p>
        <h3>Draw or meld</h3>
        <p>
          Draw a card at the age of your highest top card, moving up to the next available pile if
          needed. Or choose a card in your hand and meld it on top of its color stack.
        </p>
        <h3>Activate a dogma</h3>
        <p>
          Choose the top card of a stack to use its effects. Compare its featured symbol across both
          boards. If Atlas has at least as many, Atlas shares the regular effects before you. If Atlas
          has fewer, demands apply to Atlas.
        </p>
        <p>
          Splay left to reveal the right edge, right to reveal the left edge, or up to reveal the bottom
          row. Aslant reveals both the left edge and the bottom row. Hexagons do not count.
        </p>
        <p>
          Compact view hides the layers. Both views count the same visible symbols. Select any stack to
          inspect its cards and see which symbols contribute.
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
