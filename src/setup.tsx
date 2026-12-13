import { Check, Layers, Play, RotateCcw } from "lucide-react";
import { useState } from "react";
import { useCards } from "./cards";
import { Emblem } from "./players";
import { playerName, seatOrder, extensions, promptName, type Extension, type Game } from "./model";
import { Modal } from "./ui";
import "./setup.css";

const themes = {
  unseen: { art: "unseen-mystery", text: "Hide secrets in your Safe and claim them as achievements." },
  echoes: { art: "echoes-history", text: "Forecast future cards and reuse exposed echo effects." },
};

export function NewGame({
  game,
  busy,
  start,
  close,
}: {
  game: Game | null;
  busy: boolean;
  start: (enabled: Extension[], players: number) => void;
  close: () => void;
}) {
  const { sets, maxPlayers = 2 } = useCards();
  const [players, setPlayers] = useState(game?.view.seats.length ?? 2);
  const saved = game && !game.view.status.finished;
  const [picked, select] = useState<Extension[]>(game?.extensions ?? []);
  const enabled = extensions.filter((id) => picked.includes(id));
  const count = enabled.reduce((n, id) => n + sets[id].available, sets?.base.available ?? 115);
  return (
    <Modal
      title="New Game"
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="game-setup">
        {maxPlayers > 2 && (
          <div className="roster">
            <div className="player-count">
              <strong>Players</strong>
              <fieldset className="seat-picker" aria-label="Player count">
                {[2, 3, 4].map((n) => (
                  <button
                    type="button"
                    aria-label={`${n} players`}
                    aria-pressed={players === n}
                    key={n}
                    disabled={busy}
                    onClick={() => setPlayers(n)}
                  >
                    {n}
                  </button>
                ))}
              </fieldset>
            </div>
            <div className="lineup" aria-live="polite">
              {seatOrder.slice(0, players).map((seat) => (
                <span key={seat} data-player={seat}>
                  <Emblem seat={seat} />
                  {playerName[seat]}
                </span>
              ))}
              <small>
                {players - 1} {players === 2 ? "bot" : "bots"}
              </small>
            </div>
          </div>
        )}
        <div className="base-line">
          <Layers size={19} />
          <strong>Base game</strong>
          <small>Always included</small>
        </div>
        {sets && (
          <>
            <h3>Choose extensions</h3>
            <div className="set-options">
              {extensions.map((id) => {
                const { available, total } = sets[id];
                const selected = enabled.includes(id);
                return (
                  <button
                    type="button"
                    className="set-choice"
                    key={id}
                    aria-label={promptName(id)}
                    aria-describedby={`about-${id}`}
                    aria-pressed={selected}
                    disabled={busy || !available}
                    onClick={() => select(selected ? enabled.filter((x) => x !== id) : [...enabled, id])}
                  >
                    <span className="set-art">
                      <img src={`/art/${themes[id].art}.webp`} alt="" />
                      <span className="set-check">
                        {selected && <Check size={17} strokeWidth={3} />}
                      </span>
                      <strong>{promptName(id)}</strong>
                    </span>
                    <span className="set-copy" id={`about-${id}`}>
                      <small>
                        {available} of {total} cards available
                      </small>
                      {themes[id].text}
                    </span>
                  </button>
                );
              })}
            </div>
          </>
        )}
        <div className="set-summary" role="status">
          <span>{enabled.length ? ["Base", ...enabled.map(promptName)].join(" + ") : "Base only"}</span>
          <span>{count} cards</span>
        </div>
        {saved && <p className="replace-note">Starting a new game will replace your saved match.</p>}
        <button type="button" className="gold" disabled={busy} onClick={() => start(enabled, players)}>
          {saved ? <RotateCcw /> : <Play fill="currentColor" />}
          {busy ? "Dealing…" : saved ? "Replace game" : "Start game"}
        </button>
      </div>
    </Modal>
  );
}
