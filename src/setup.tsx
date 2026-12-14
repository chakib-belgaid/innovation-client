import { Check, Minus, Play, Plus, RotateCcw } from "lucide-react";
import { useState } from "react";
import { SetBadge, useCards } from "./cards";
import { Emblem } from "./players";
import { NameField, rememberName, savedName } from "./invite";
import {
  playerName,
  seatOrder,
  extensions,
  promptName,
  defaultTarget,
  ruleLimits,
  type Extension,
  type Game,
  type GameRules,
} from "./model";
import { Modal } from "./ui";
import "./setup.css";

const themes: Record<Extension, { art: string; text: string }> = {
  unseen: { art: "unseen-mystery", text: "Hide secrets in your Safe and claim them as achievements." },
  echoes: { art: "echoes-history", text: "Forecast future cards and reuse exposed echo effects." },
  cities: { art: "cities-fame", text: "Meld cities, gain achievements and endorse dogmas." },
  artifacts: { art: "A077", text: "Dig up artifacts and showcase them to fill your Museum." },
  figures: { art: "F001", text: "Recruit Figures with Karma powers, Auspice and Decrees." },
};

export function NewGame({
  game,
  busy,
  start,
  close,
}: {
  game: Game | null;
  busy: boolean;
  start: (
    enabled: Extension[],
    players: number,
    friends: number,
    name: string,
    rules: GameRules,
    autoplay: boolean,
  ) => void;
  close: () => void;
}) {
  const { sets, maxPlayers = 2, rules: defaults } = useCards();
  const [players, setPlayers] = useState(game?.view.seats.length ?? 2);
  // Unset rules follow the ruleset, so the achievement target tracks the player count until changed.
  const [target, setTarget] = useState(game?.rules?.achievements);
  const [maxAge, setMaxAge] = useState(game?.rules?.maxAge);
  const rules: GameRules = {
    ...(target !== undefined ? { achievements: target } : {}),
    ...(maxAge !== undefined ? { maxAge } : {}),
  };
  const [invited, invite] = useState(0);
  // In an all-bot game a bot plays your seat too and you watch, so there is no room for friends.
  const [watch, setWatch] = useState(game?.players?.[game.view.viewer]?.kind === "bot");
  const friends = watch ? 0 : Math.min(invited, players - 1);
  const bots = players - (watch ? 0 : 1) - friends;
  const [name, setName] = useState(savedName);
  const saved = game && !game.view.status.finished;
  const [picked, select] = useState<Extension[]>(game?.extensions ?? []);
  const offered = extensions.filter((id) => sets?.[id]?.total);
  const enabled = offered.filter((id) => picked.includes(id) && sets[id].available);
  const count = enabled.reduce((n, id) => n + sets[id].available, sets?.base.available ?? 115);
  return (
    <Modal
      title="New Game"
      close={() => {
        if (!busy) close();
      }}
      footer={
        <footer className="setup-footer">
          <div className="set-summary" role="status">
            <span>
              {enabled.length ? ["Base", ...enabled.map(promptName)].join(" + ") : "Base only"}
            </span>
            <span>{count} cards</span>
          </div>
          {saved && <p className="replace-note">Starting a new game will replace your saved match.</p>}
          <button
            type="button"
            className="gold"
            disabled={busy || (friends > 0 && !name.trim())}
            onClick={() => {
              if (friends) rememberName(name);
              start(enabled, players, friends, name.trim(), rules, watch);
            }}
          >
            {saved ? <RotateCcw /> : <Play fill="currentColor" />}
            {busy ? "Dealing…" : saved ? "Replace game" : "Start game"}
          </button>
        </footer>
      }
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
              {seatOrder.slice(0, players).map((seat, i) => (
                <span key={seat} data-player={seat}>
                  <Emblem seat={seat} />
                  {i > 0 && i <= friends
                    ? `Friend ${i}`
                    : i === 0 && watch
                      ? "Your bot"
                      : playerName[seat]}
                </span>
              ))}
              <small>
                {[
                  friends && `${friends} ${friends === 1 ? "friend" : "friends"}`,
                  bots && `${bots} ${bots === 1 ? "bot" : "bots"}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </div>
            <div className="player-count">
              <strong>Friends</strong>
              <fieldset className="seat-picker" aria-label="Friends to invite">
                {[0, 1, 2, 3].slice(0, players).map((n) => (
                  <button
                    type="button"
                    aria-label={`${n} ${n === 1 ? "friend" : "friends"}`}
                    aria-pressed={friends === n}
                    key={n}
                    disabled={busy || (watch && n > 0)}
                    onClick={() => invite(n)}
                  >
                    {n}
                  </button>
                ))}
              </fieldset>
            </div>
            <div className="player-count">
              <strong>Your seat</strong>
              <fieldset className="seat-picker" aria-label="Who plays your seat">
                <button
                  type="button"
                  aria-pressed={!watch}
                  disabled={busy}
                  onClick={() => setWatch(false)}
                >
                  You
                </button>
                <button
                  type="button"
                  aria-pressed={watch}
                  disabled={busy}
                  onClick={() => setWatch(true)}
                >
                  Bot
                </button>
              </fieldset>
            </div>
            {watch && (
              <p className="invite-note">
                Bots play every seat and you watch from yours. Pause or speed them up from the table.
              </p>
            )}
            {friends > 0 && (
              <>
                <NameField value={name} change={setName} />
                <p className="invite-note">
                  After the deal you get one invite link per friend. Bots take the other seats.
                </p>
              </>
            )}
          </div>
        )}
        <div className="base-line" data-set="base">
          <SetBadge set="base" pill iconOnly />
          <strong>Base game</strong>
          <small>Always included</small>
        </div>
        {offered.length > 0 && (
          <>
            <h3>Choose extensions</h3>
            <div className="set-options">
              {offered.map((id) => {
                const { available, total } = sets[id];
                const selected = enabled.includes(id);
                return (
                  <button
                    type="button"
                    className="set-choice"
                    data-set={id}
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
                      <span className="set-title-row">
                        <SetBadge set={id} pill iconOnly />
                        <strong>{promptName(id)}</strong>
                      </span>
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
        {defaults && (
          <>
            <h3>Rules</h3>
            <div className="rules">
              <Stepper
                id="achievements"
                label="Achievements to win"
                value={target ?? defaultTarget(defaults, players, enabled)}
                min={ruleLimits.achievements.min}
                max={ruleLimits.achievements.max}
                custom={target !== undefined}
                busy={busy}
                change={setTarget}
                less="Fewer achievements"
                more="More achievements"
              />
              <Stepper
                id="max-age"
                label="Highest age"
                value={maxAge ?? defaults.maxAge}
                min={ruleLimits.maxAge.min}
                max={Math.min(ruleLimits.maxAge.max, defaults.maxAge)}
                custom={maxAge !== undefined}
                busy={busy}
                change={setMaxAge}
                less="Lower highest age"
                more="Raise highest age"
              />
              <p className="rules-note">
                Lower values make shorter games. Drawing above the highest age ends the game.
              </p>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

/** A number the host can nudge, which shows the ruleset default until it is changed. */
function Stepper({
  id,
  label,
  value,
  min,
  max,
  custom,
  busy,
  change,
  less,
  more,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  custom: boolean;
  busy: boolean;
  change: (value: number | undefined) => void;
  less: string;
  more: string;
}) {
  return (
    <div className="rule" data-rule={id}>
      <span className="rule-label">
        <strong id={`rule-${id}`}>{label}</strong>
        <small>{custom ? "Custom" : "Default"}</small>
      </span>
      {custom && (
        <button
          type="button"
          className="rule-reset"
          aria-label={`Reset ${label.toLowerCase()} to default`}
          title="Reset to default"
          disabled={busy}
          onClick={() => change(undefined)}
        >
          <RotateCcw size={16} />
        </button>
      )}
      <fieldset className="stepper" aria-labelledby={`rule-${id}`}>
        <button
          type="button"
          aria-label={less}
          disabled={busy || value <= min}
          onClick={() => change(value - 1)}
        >
          <Minus size={16} />
        </button>
        <output aria-live="polite">{value}</output>
        <button
          type="button"
          aria-label={more}
          disabled={busy || value >= max}
          onClick={() => change(value + 1)}
        >
          <Plus size={16} />
        </button>
      </fieldset>
    </div>
  );
}
