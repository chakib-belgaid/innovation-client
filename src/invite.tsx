import { Bot, Check, Copy, Eye, LogIn } from "lucide-react";
import { useId, useState } from "react";
import { type Game, type Seat, nameOf } from "./model";
import { Emblem } from "./players";
import { Modal } from "./ui";
import "./invite.css";

const saved = "innovation.name";
export function savedName() {
  try {
    return localStorage.getItem(saved) ?? "";
  } catch {
    return "";
  }
}
export function rememberName(name: string) {
  try {
    localStorage.setItem(saved, name.trim());
  } catch {
    /* The name is still sent to the server for this game. */
  }
}

/** An invite token from a link such as /#join=…, if this page was opened from one. */
export function inviteFromLink() {
  return location.hash.match(/^#join=([a-f0-9]{64})$/)?.[1] ?? null;
}

/** A spectator token from a link such as /#watch=…, if this page was opened from one. */
export function watchFromLink() {
  return location.hash.match(/^#watch=([a-f0-9]{64})$/)?.[1] ?? null;
}

/** Someone opened a host's spectator link: they watch the table without a seat. */
export function WatchGame({
  busy,
  error,
  replacing,
  watch,
  close,
}: {
  busy: boolean;
  error: string;
  replacing: boolean;
  watch: () => void;
  close: () => void;
}) {
  return (
    <Modal
      title="Watch a game"
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="join-form">
        <p>
          A host shared their table with you. You can follow the game live and see the cards every player
          can see, but not anyone's hand.
        </p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {replacing && (
          <p className="replace-note">Watching leaves the game you are playing in this browser.</p>
        )}
        <button className="gold" type="button" disabled={busy} onClick={watch}>
          <Eye />
          {busy ? "Opening…" : "Watch"}
        </button>
      </div>
    </Modal>
  );
}

/** The host's link for spectators, who see only the cards every player can see. */
export function WatchLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  const url = new URL(link, location.href).href;
  const field = useId();
  return (
    <section className="invites" aria-label="Spectator link">
      <p>
        Anyone with this link can watch the game live. Spectators see only the cards every player can
        see, never a hand.
      </p>
      <div className="invite watch">
        <input
          id={field}
          readOnly
          value={url}
          aria-label="Spectator link"
          onFocus={(e) => e.currentTarget.select()}
        />
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              setCopied(true);
            } catch {
              // Clipboard access needs HTTPS or localhost. Select the link for a manual copy.
              document.getElementById(field)?.focus();
            }
          }}
        >
          {copied ? <Check /> : <Copy />}
          {copied ? "Copied" : "Copy link"}
        </button>
      </div>
    </section>
  );
}

export function NameField({ value, change }: { value: string; change: (name: string) => void }) {
  const id = useId();
  return (
    <div className="name-field">
      <label htmlFor={id}>Your name</label>
      <input
        id={id}
        value={value}
        maxLength={20}
        autoComplete="nickname"
        required
        onChange={(e) => change(e.target.value)}
      />
      <small>Everyone at the table sees this name.</small>
    </div>
  );
}

export function JoinGame({
  busy,
  error,
  replacing,
  join,
  close,
}: {
  busy: boolean;
  error: string;
  replacing: boolean;
  join: (name: string) => void;
  close: () => void;
}) {
  const [name, setName] = useState(savedName);
  return (
    <Modal
      title="Join a game"
      close={() => {
        if (!busy) close();
      }}
    >
      <form
        className="join-form"
        onSubmit={(e) => {
          e.preventDefault();
          rememberName(name);
          join(name.trim());
        }}
      >
        <p>A friend saved you a seat at their table.</p>
        <NameField value={name} change={setName} />
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {replacing && (
          <p className="replace-note">Joining leaves the game you are playing in this browser.</p>
        )}
        <button className="gold" type="submit" disabled={busy || !name.trim()}>
          <LogIn />
          {busy ? "Joining…" : "Take your seat"}
        </button>
      </form>
    </Modal>
  );
}

/** The host shares one link per open seat, or hands the seat to a bot. */
export function Invites({
  game,
  busy,
  fill,
}: {
  game: Game;
  busy: boolean;
  fill: (seat: Seat) => void;
}) {
  const [copied, setCopied] = useState<Seat | null>(null);
  const open = Object.entries(game.invites ?? {}) as [Seat, string][];
  if (!open.length) return null;
  return (
    <section className="invites" aria-label="Invite friends">
      <p>Send each friend their own link. Each link seats one person, once.</p>
      {open.map(([seat, link]) => {
        const url = new URL(link, location.href).href;
        const name = nameOf(game, seat);
        const field = `invite-${seat}`;
        return (
          <div className="invite" key={seat} data-player={seat}>
            <span className="invite-name">
              <Emblem seat={seat} />
              {name}
            </span>
            <input
              id={field}
              readOnly
              value={url}
              aria-label={`Invite link for ${name}`}
              onFocus={(e) => e.currentTarget.select()}
            />
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(url);
                  setCopied(seat);
                } catch {
                  // Clipboard access needs HTTPS or localhost. Select the link for a manual copy.
                  document.getElementById(field)?.focus();
                }
              }}
            >
              {copied === seat ? <Check /> : <Copy />}
              {copied === seat ? "Copied" : "Copy link"}
            </button>
            <button type="button" disabled={busy} onClick={() => fill(seat)}>
              <Bot />
              Use a bot
            </button>
          </div>
        );
      })}
    </section>
  );
}
