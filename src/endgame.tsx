import {
  Award,
  Clock,
  Eye,
  Flame,
  Hash,
  History,
  House,
  Layers,
  RotateCcw,
  Scale,
  ShieldAlert,
  Sparkles,
  Swords,
  Trophy,
  X,
} from "lucide-react";
import { type CSSProperties, useEffect, useId, useMemo, useRef } from "react";
import { SymbolIcon, useCards } from "./cards";
import { type PlayerStanding, buildEndgameReport } from "./endgame-report";
import { type Game, promptName } from "./model";
import { Emblem } from "./players";

type EndgameProps = {
  game: Game;
  busy: boolean;
  start: () => void;
  menu: () => void;
  close: () => void;
  /** Watches the game back move by move; players only. */
  watchBack?: () => void;
};

type SparkSeed = {
  x: number;
  delay: number;
  dur: number;
  drift: number;
  size: number;
};

const winSparks: SparkSeed[] = [
  { x: 8, delay: -0.4, dur: 4.1, drift: -14, size: 5 },
  { x: 14, delay: -2.1, dur: 4.9, drift: 12, size: 4 },
  { x: 20, delay: -1.3, dur: 3.8, drift: -8, size: 6 },
  { x: 26, delay: -3.2, dur: 5.1, drift: 16, size: 4 },
  { x: 32, delay: -0.9, dur: 4.3, drift: -10, size: 5 },
  { x: 38, delay: -2.7, dur: 4.6, drift: 9, size: 7 },
  { x: 44, delay: -1.6, dur: 3.9, drift: -12, size: 4 },
  { x: 50, delay: -0.2, dur: 4.5, drift: 11, size: 6 },
  { x: 56, delay: -3.5, dur: 5.2, drift: -15, size: 5 },
  { x: 62, delay: -1.1, dur: 4.0, drift: 14, size: 7 },
  { x: 68, delay: -2.4, dur: 4.8, drift: -9, size: 4 },
  { x: 74, delay: -0.7, dur: 4.2, drift: 13, size: 5 },
  { x: 80, delay: -3.0, dur: 5.0, drift: -11, size: 6 },
  { x: 86, delay: -1.8, dur: 4.4, drift: 10, size: 4 },
  { x: 92, delay: -2.8, dur: 4.7, drift: -13, size: 5 },
  { x: 23, delay: -4.0, dur: 5.4, drift: 8, size: 5 },
  { x: 48, delay: -2.2, dur: 3.7, drift: -6, size: 5 },
  { x: 77, delay: -0.5, dur: 4.6, drift: 9, size: 4 },
];

const lossEmbers: SparkSeed[] = [
  { x: 10, delay: -0.8, dur: 6.4, drift: 12, size: 4 },
  { x: 18, delay: -3.1, dur: 7.2, drift: -10, size: 3 },
  { x: 28, delay: -1.9, dur: 6.0, drift: 8, size: 4 },
  { x: 37, delay: -4.4, dur: 7.6, drift: -14, size: 3 },
  { x: 46, delay: -2.5, dur: 6.8, drift: 9, size: 4 },
  { x: 55, delay: -0.3, dur: 6.2, drift: -11, size: 3 },
  { x: 64, delay: -3.7, dur: 7.4, drift: 13, size: 4 },
  { x: 73, delay: -1.4, dur: 6.6, drift: -8, size: 3 },
  { x: 82, delay: -4.9, dur: 7.8, drift: 11, size: 4 },
  { x: 90, delay: -2.2, dur: 6.5, drift: -12, size: 3 },
  { x: 33, delay: -5.3, dur: 7.1, drift: 7, size: 3 },
  { x: 69, delay: -2.9, dur: 6.9, drift: -9, size: 3 },
];

function particleStyle(seed: SparkSeed): CSSProperties {
  return {
    left: `${seed.x}%`,
    width: `${seed.size}px`,
    height: `${seed.size}px`,
    "--delay": `${seed.delay}s`,
    "--dur": `${seed.dur}s`,
    "--drift": `${seed.drift}px`,
  } as CSSProperties;
}

function groupAges(ages: number[]): { age: number; count: number }[] {
  const counts = new Map<number, number>();
  for (const age of ages) counts.set(age, (counts.get(age) ?? 0) + 1);
  return [...counts.entries()].map(([age, count]) => ({ age, count }));
}

function formatActionSummary(s: PlayerStanding): string {
  const parts: string[] = [];
  if (s.actions.draws > 0) parts.push(`${s.actions.draws} draw`);
  if (s.actions.melds > 0) parts.push(`${s.actions.melds} meld`);
  if (s.actions.dogmas > 0) parts.push(`${s.actions.dogmas} dogma`);
  if (s.actions.achieves > 0) parts.push(`${s.actions.achieves} claim`);
  if (s.actions.showcases > 0) parts.push(`${s.actions.showcases} showcase`);
  if (s.actions.decrees > 0) parts.push(`${s.actions.decrees} decree`);
  return parts.length ? parts.join(" · ") : "No actions";
}

function highlightIcon(id: "top-scorer" | "most-dogmas" | "largest-board" | "dominant-symbol") {
  switch (id) {
    case "top-scorer":
      return <Award aria-hidden="true" />;
    case "most-dogmas":
      return <Flame aria-hidden="true" />;
    case "largest-board":
      return <Layers aria-hidden="true" />;
    case "dominant-symbol":
      return <Sparkles aria-hidden="true" />;
  }
}

export function Endgame({ game, busy, start, menu, close, watchBack }: EndgameProps) {
  const catalog = useCards();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const standingsId = useId();
  const report = useMemo(() => buildEndgameReport(game, catalog), [game, catalog]);
  const { outcome, reason, winners, overview, standings, highlights } = report;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  const heading = game.spectator
    ? winners.length
      ? `${winners.map((w) => w.name).join(" & ")} won`
      : "Draw"
    : outcome.kind === "win"
      ? outcome.sharedWin
        ? "Shared Victory"
        : "Victory"
      : outcome.kind === "loss"
        ? "Defeat"
        : "Draw";

  const eyebrow = game.spectator
    ? "Match Over"
    : outcome.kind === "win"
      ? outcome.sharedWin
        ? "Joint Triumph"
        : "Match Won"
      : outcome.kind === "loss"
        ? "Match Lost"
        : "Tied Match";

  return (
    <dialog
      ref={dialogRef}
      className="endgame-dialog"
      data-outcome={outcome.kind}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header className="endgame-stage">
        <button
          className="circle endgame-close"
          type="button"
          aria-label="Close"
          title="Close"
          onClick={close}
        >
          <X />
        </button>

        {outcome.kind === "win" && (
          <>
            <div className="endgame-sunburst" aria-hidden="true" />
            <div className="endgame-halo" aria-hidden="true" />
            <div className="endgame-sparks" aria-hidden="true">
              {winSparks.map((seed) => (
                <i key={`spark-${seed.x}-${seed.delay}`} style={particleStyle(seed)} />
              ))}
            </div>
          </>
        )}

        {outcome.kind === "loss" && (
          <>
            <div className="endgame-vignette" aria-hidden="true" />
            <div className="endgame-embers" aria-hidden="true">
              {lossEmbers.map((seed) => (
                <i key={`ember-${seed.x}-${seed.delay}`} style={particleStyle(seed)} />
              ))}
            </div>
          </>
        )}

        {outcome.kind === "draw" && <div className="endgame-draw-glow" aria-hidden="true" />}

        <div className="endgame-hero-content">
          <div className="endgame-crest" aria-hidden="true">
            {outcome.kind === "win" && (
              <div className="endgame-crest-medallion">
                <Trophy className="endgame-crest-icon" />
                {winners.length > 0 && (
                  <span className="endgame-crest-emblems">
                    {winners.map((w) => (
                      <span key={w.seat} className="endgame-crest-pip" data-player={w.seat}>
                        <Emblem seat={w.seat} />
                      </span>
                    ))}
                  </span>
                )}
              </div>
            )}
            {outcome.kind === "loss" && (
              <div className="endgame-crest-medallion">
                <span className="endgame-eclipse-ring" />
                <ShieldAlert className="endgame-crest-icon" />
              </div>
            )}
            {outcome.kind === "draw" && (
              <div className="endgame-crest-medallion">
                <Scale className="endgame-crest-icon" />
              </div>
            )}
          </div>

          <span className="endgame-eyebrow">{eyebrow}</span>
          <h1 id={titleId} className="endgame-title">
            {heading}
          </h1>

          <p className="endgame-reason">
            <strong>{reason.label}</strong>
            <span>{reason.detail}</span>
          </p>

          {outcome.kind === "win" && outcome.sharedWin && winners.length > 1 && (
            <div className="endgame-callout">
              <span className="endgame-callout-label">Shared with</span>
              <span className="endgame-winner-pills">
                {winners.map((w) => (
                  <span key={w.seat} className="endgame-winner-pill" data-player={w.seat}>
                    <Emblem seat={w.seat} />
                    {w.name}
                  </span>
                ))}
              </span>
            </div>
          )}

          {outcome.kind === "loss" && (
            <div className="endgame-callout">
              {outcome.eliminated && <span className="endgame-eliminated-pill">Eliminated</span>}
              {winners.length > 0 && (
                <>
                  <span className="endgame-callout-label">
                    {winners.length > 1 ? "Won by" : "Winner"}
                  </span>
                  <span className="endgame-winner-pills">
                    {winners.map((w) => (
                      <span key={w.seat} className="endgame-winner-pill" data-player={w.seat}>
                        <Emblem seat={w.seat} />
                        {w.name}
                      </span>
                    ))}
                  </span>
                </>
              )}
            </div>
          )}
        </div>
      </header>

      <div className="endgame-body">
        <section className="endgame-overview" aria-label="Match overview">
          <div className="endgame-stat">
            <span className="endgame-stat-label">
              <Hash aria-hidden="true" />
              Turns
            </span>
            <strong className="endgame-stat-value">{overview.turns}</strong>
          </div>
          <div className="endgame-stat">
            <span className="endgame-stat-label">
              <Swords aria-hidden="true" />
              Moves
            </span>
            <strong className="endgame-stat-value">{overview.moves}</strong>
          </div>
          <div className="endgame-stat">
            <span className="endgame-stat-label">
              <Layers aria-hidden="true" />
              Highest Age
            </span>
            <strong className="endgame-stat-value">Age {overview.highestAge}</strong>
          </div>
          {overview.duration && (
            <div className="endgame-stat endgame-stat-duration">
              <span className="endgame-stat-label">
                <Clock aria-hidden="true" />
                Duration
              </span>
              <strong className="endgame-stat-value">{overview.duration}</strong>
            </div>
          )}
          <div className="endgame-stat endgame-stat-sets">
            <span className="endgame-stat-label">Sets</span>
            <strong className="endgame-stat-value">
              {overview.extensions.length > 0
                ? `Base + ${overview.extensions.map(promptName).join(" · ")}`
                : "Base"}
            </strong>
          </div>
        </section>

        <section className="endgame-section" aria-labelledby={standingsId}>
          <div className="endgame-section-head">
            <h2 id={standingsId}>Standings &amp; Breakdown</h2>
            <span className="endgame-section-meta">
              {overview.playerCount} players · {overview.target} to win
            </span>
          </div>
          <div className="endgame-table-wrap">
            <table className="endgame-table">
              <thead>
                <tr>
                  <th scope="col">Rank</th>
                  <th scope="col">Player</th>
                  <th scope="col">Achievements</th>
                  <th scope="col">Score</th>
                  <th scope="col">Actions</th>
                  <th scope="col">Board</th>
                  <th scope="col">Symbols</th>
                </tr>
              </thead>
              <tbody>
                {standings.map((s) => (
                  <tr
                    key={s.seat}
                    data-player={s.seat}
                    data-winner={s.isWinner || undefined}
                    data-viewer={s.isViewer || undefined}
                  >
                    <td data-label="Rank" className="col-rank">
                      <span className="rank-badge" data-rank={s.rank}>
                        #{s.rank}
                      </span>
                    </td>
                    <th scope="row" className="col-player">
                      <span className="standing-player">
                        <Emblem seat={s.seat} />
                        <span className="standing-name">{s.name}</span>
                        {s.isWinner && <span className="standing-tag winner-tag">Winner</span>}
                        {s.eliminated && <span className="standing-tag out-tag">Out</span>}
                      </span>
                    </th>
                    <td data-label="Achievements" className="col-ach">
                      <div className="standing-primary">
                        <strong>
                          {s.achievements.total}/{overview.target}
                        </strong>
                      </div>
                      <div className="endgame-chips">
                        {groupAges(s.achievements.standardAges).map(({ age, count }) => (
                          <span
                            key={`age-${s.seat}-${age}`}
                            className="endgame-chip"
                            title={`Age ${age} achievement`}
                          >
                            Age {age}
                            {count > 1 ? ` ×${count}` : ""}
                          </span>
                        ))}
                        {s.achievements.specialNames.map((sp) => (
                          <span key={`sp-${s.seat}-${sp}`} className="endgame-chip special-chip">
                            {sp}
                          </span>
                        ))}
                        {s.achievements.cityCount > 0 && (
                          <span className="endgame-chip ext-chip">
                            Cities ×{s.achievements.cityCount}
                          </span>
                        )}
                        {s.achievements.museumCount > 0 && (
                          <span className="endgame-chip ext-chip">
                            Museum ×{s.achievements.museumCount}
                          </span>
                        )}
                        {s.achievements.decreeCount > 0 && (
                          <span className="endgame-chip ext-chip">
                            Decree ×{s.achievements.decreeCount}
                          </span>
                        )}
                        {s.achievements.figureCount > 0 && (
                          <span className="endgame-chip ext-chip">
                            Figures ×{s.achievements.figureCount}
                          </span>
                        )}
                        {s.achievements.total === 0 && <span className="endgame-muted">None</span>}
                      </div>
                    </td>
                    <td data-label="Score" className="col-score">
                      {s.points !== null ? (
                        <>
                          <div className="standing-primary">
                            <strong>{s.points} pts</strong>
                          </div>
                          <small className="standing-sub">
                            {s.scoreCards} card{s.scoreCards === 1 ? "" : "s"}
                            {s.bonusPoints > 0 ? ` · +${s.bonusPoints} bonus` : ""}
                          </small>
                        </>
                      ) : (
                        <>
                          <div className="standing-primary">
                            <strong>{s.scoreCards} scored</strong>
                          </div>
                          {s.bonusPoints > 0 && (
                            <small className="standing-sub">+{s.bonusPoints} bonus</small>
                          )}
                        </>
                      )}
                    </td>
                    <td data-label="Actions" className="col-actions">
                      <div className="standing-primary">
                        <strong>{s.totalActions}</strong>
                      </div>
                      <small className="standing-sub">{formatActionSummary(s)}</small>
                    </td>
                    <td data-label="Board" className="col-board">
                      <div className="standing-primary">
                        <strong>
                          {s.boardCards} card{s.boardCards === 1 ? "" : "s"}
                        </strong>
                      </div>
                      <small className="standing-sub">
                        {s.highestAge > 0 ? `Max Age ${s.highestAge}` : "Empty"}
                        {s.splayedColors > 0 ? ` · ${s.splayedColors} splayed` : ""}
                      </small>
                    </td>
                    <td data-label="Symbols" className="col-symbols">
                      {s.topSymbols.length > 0 ? (
                        <>
                          <div className="standing-symbols">
                            {s.topSymbols.map((sym) => (
                              <span key={sym.icon} className="standing-sym" title={promptName(sym.icon)}>
                                <SymbolIcon name={sym.icon} />
                                {sym.count}
                              </span>
                            ))}
                          </div>
                          <small className="standing-sub">{s.totalSymbols} total</small>
                        </>
                      ) : (
                        <span className="endgame-muted">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {highlights.length > 0 && (
          <section className="endgame-section" aria-label="Party highlights">
            <div className="endgame-section-head">
              <h2>Party Highlights</h2>
            </div>
            <div className="endgame-highlights">
              {highlights.map((h) => (
                <article key={h.id} className="endgame-highlight-card" data-player={h.seat}>
                  <span className="highlight-label">
                    {highlightIcon(h.id)}
                    {h.label}
                  </span>
                  <strong className="highlight-value">
                    {h.icon && <SymbolIcon name={h.icon} />}
                    {h.value}
                  </strong>
                  <span className="highlight-player">
                    <Emblem seat={h.seat} />
                    {h.playerName}
                  </span>
                </article>
              ))}
            </div>
          </section>
        )}
      </div>

      <footer className="endgame-footer" data-buttons={watchBack ? 4 : 3}>
        <button type="button" className="gold" disabled={busy} onClick={start}>
          <RotateCcw aria-hidden="true" />
          New Game
        </button>
        {watchBack && (
          <button type="button" className="endgame-secondary" disabled={busy} onClick={watchBack}>
            <History aria-hidden="true" />
            Watch replay
          </button>
        )}
        <button type="button" className="endgame-secondary" onClick={close}>
          <Eye aria-hidden="true" />
          Inspect board
        </button>
        <button type="button" className="endgame-secondary" onClick={menu}>
          <House aria-hidden="true" />
          Main menu
        </button>
      </footer>
    </dialog>
  );
}
