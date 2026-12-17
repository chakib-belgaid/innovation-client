import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Cards, Library } from "./cards";
import {
  type Game,
  type GameRules,
  type Catalog,
  type Extension,
  type Replay,
  type Seat,
  botTurn,
  shared as social,
} from "./model";
import { Admin } from "./admin";
import { Failure, request } from "./api";
import { type ActiveDogmaStage, DogmaStepper } from "./dogma-stepper";
import { JoinGame, WatchGame, inviteFromLink, watchFromLink } from "./invite";
import { type Entry, appendLog, catchUp, describeMoves, restoreLog } from "./log";
import { useMoveEffects } from "./motion";
import type { DogmaStagePlan } from "./motion-plan";
import { NewGame } from "./setup";
import { cue, unlockSound } from "./sound";
import { type ReplayControls, Table } from "./table";
import { GameTheme, withViewTransition } from "./theme";
import { Guide, Menu, Modal } from "./ui";
import "./theme.css";
import "./table.css";
import "./endgame.css";
import "./christmas.css";
import "./wonder.css";

/** A finished game being watched back: every position, the log at each, and where we are. */
type Watchback = { frames: Game[]; logs: Entry[][]; at: number; playing: boolean };

/** Lays each position out like the finished table, with nothing left to play. */
function watchback(game: Game, { frames }: Replay, catalog: Catalog): Watchback {
  const games = frames.map(
    ({ view, line }, i): Game => ({
      ...game,
      view,
      version: i,
      streamSeq: i,
      moves: i,
      legalActions: [],
      resolution: null,
      history: line ? [line] : [],
      summary: undefined,
      lastChoice: undefined,
      invites: undefined,
      watchLink: undefined,
    }),
  );
  const logs: Entry[][] = [[]];
  for (let i = 1; i < games.length; i++) {
    // As at the live table, the opening log restarts once every opening card is chosen.
    const previous = games[i - 1].view.store.turn.phase === "setup" ? [] : logs[i - 1];
    logs.push([...describeMoves(games[i - 1], games[i], catalog), ...previous]);
  }
  // Opening cards are chosen in secret, so the game is watched from the moment they are all down.
  const start = Math.max(
    0,
    games.findIndex((g) => g.view.store.turn.phase !== "setup"),
  );
  return { frames: games.slice(start), logs: logs.slice(start), at: 0, playing: true };
}

function App() {
  const [catalog, load] = useState<Catalog | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [game, setGame] = useState<Game | null>(null);
  const [back, setBack] = useState<Watchback | null>(null);
  const [dogmaStage, setDogmaStage] = useState<ActiveDogmaStage | null>(null);
  const stageSeq = useRef(1);
  const handleStage = useCallback((plan: DogmaStagePlan | null) => {
    setDogmaStage(plan ? { ...plan, key: stageSeq.current++ } : null);
  }, []);
  const shown = back ? back.frames[back.at] : game;
  const shownEntries = back ? back.logs[back.at] : entries;
  const prepareEffects = useMoveEffects(shown, shownEntries, catalog, handleStage);
  const [busy, working] = useState(true);
  const [error, fail] = useState("");
  const [screen, navigate] = useState<"library" | "guide" | "new" | null>(null);
  const [table, play] = useState(location.hash === "#play");
  const [invite, setInvite] = useState(inviteFromLink);
  const [spectate, setSpectate] = useState(watchFromLink);
  const [joinError, setJoinError] = useState("");
  // Changes announced by the server, applied once no move of ours is in flight.
  const [stale, mark] = useState(0);
  const latest = useRef({ game, entries });
  latest.current = { game, entries };
  function open(active: boolean) {
    if (active !== table) location.hash = active ? "play" : "menu";
    withViewTransition(() => play(active));
  }
  const refresh = useCallback(async () => {
    fail("");
    working(true);
    try {
      const [cards, active] = await Promise.all([
        request<Catalog>("catalog"),
        request<Game | null>("game"),
      ]);
      load(cards);
      setGame(active);
      setEntries(active ? restoreLog(active, cards) : []);
    } catch (e) {
      fail(String(e));
    } finally {
      working(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
    const onHash = () => {
      const token = inviteFromLink();
      if (token) setInvite(token);
      const watching = watchFromLink();
      if (watching) setSpectate(watching);
      play(location.hash === "#play");
      navigate(null);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [refresh]);
  /** Applies the server's current view of this browser's table, and returns it. */
  const sync = useCallback(async () => {
    const next = await request<Game | null>("game");
    const { game: before, entries: log } = latest.current;
    if (!catalog) return next;
    if (!next) {
      if (before) {
        setGame(null);
        setEntries([]);
        fail("The host closed this table.");
      }
      return next;
    }
    if (JSON.stringify(next) === JSON.stringify(before)) return next;
    // A reply to our own move may already be newer than this refresh.
    if (before?.view.matchId === next.view.matchId && next.streamSeq < before.streamSeq) return next;
    const update = before
      ? catchUp(before, next, catalog, log)
      : { entries: restoreLog(next, catalog), animate: false };
    if (before && update.animate) prepareEffects(before);
    setEntries(update.entries);
    setGame(next);
    return next;
  }, [catalog, prepareEffects]);
  // Watching back belongs to one finished table: leave it when the table changes or closes.
  const tableId = game?.view.matchId;
  useEffect(() => {
    setBack((b) => (b && b.frames[0]?.view.matchId !== tableId ? null : b));
    setDogmaStage(null);
  }, [tableId]);
  useEffect(() => {
    if (!table) setDogmaStage(null);
  }, [table]);
  // A spectator hears every move; a player only needs to when other people share the table, or
  // when bots play every seat, since the admin dashboard can run them too.
  const live =
    !!game && (!!game.spectator || social(game) || game.players?.[game.view.viewer]?.kind === "bot");
  const matchId = game?.view.matchId;
  useEffect(() => {
    if (!matchId || !live) return;
    const source = new EventSource("/api/events");
    // Reconnecting may have missed a change, so check the table then too.
    source.onopen = () => mark((n) => n + 1);
    source.onmessage = () => mark((n) => n + 1);
    return () => source.close();
  }, [matchId, live]);
  // A refresh that fails stays pending: back off from 1 s to 15 s and try again until it succeeds.
  const retry = useRef({ failures: 0, timer: undefined as ReturnType<typeof setTimeout> | undefined });
  useEffect(() => {
    if (!stale || busy) return;
    mark(0);
    clearTimeout(retry.current.timer);
    sync().then(
      () => {
        retry.current.failures = 0;
      },
      () => {
        const delay = Math.min(15000, 1000 * 2 ** retry.current.failures++);
        retry.current.timer = setTimeout(() => mark((n) => n + 1), delay);
      },
    );
  }, [stale, busy, sync]);
  async function join(name: string) {
    if (!invite || busy) return;
    working(true);
    setJoinError("");
    try {
      const next = await request<Game>("join", { invite, name });
      setInvite(null);
      setGame(next);
      setEntries(catalog ? restoreLog(next, catalog) : []);
      navigate(null);
      history.replaceState(null, "", "#play");
      withViewTransition(() => play(true));
    } catch (e) {
      setJoinError(e instanceof Error ? e.message : String(e));
    } finally {
      working(false);
    }
  }
  async function watchTable() {
    if (!spectate || busy) return;
    working(true);
    setJoinError("");
    try {
      const next = await request<Game>("watch", { watch: spectate });
      setSpectate(null);
      setGame(next);
      setEntries(catalog ? restoreLog(next, catalog) : []);
      navigate(null);
      history.replaceState(null, "", "#play");
      withViewTransition(() => play(true));
    } catch (e) {
      setJoinError(e instanceof Error ? e.message : String(e));
    } finally {
      working(false);
    }
  }
  function dismissWatch() {
    setSpectate(null);
    setJoinError("");
    history.replaceState(null, "", location.pathname + location.search);
  }
  function dismissInvite() {
    setInvite(null);
    setJoinError("");
    history.replaceState(null, "", location.pathname + location.search);
  }
  async function fill(seat: Seat) {
    if (busy) return;
    working(true);
    try {
      setGame(await request<Game>("seat", { seat }));
    } catch (e) {
      fail(String(e));
    } finally {
      working(false);
    }
  }
  async function start(
    extensions: Extension[],
    players: number,
    friends = 0,
    name = "",
    rules: GameRules = {},
    autoplay = false,
  ) {
    if (busy) return;
    working(true);
    try {
      setGame(
        await request<Game>("new", {
          extensions,
          ...(players > 2 ? { players } : {}),
          ...(friends ? { friends, name } : {}),
          ...(Object.keys(rules).length ? { rules } : {}),
          ...(autoplay ? { autoplay } : {}),
        }),
      );
      navigate(null);
      setEntries([]);
      open(true);
    } catch (e) {
      fail(String(e));
    } finally {
      working(false);
    }
  }
  const send = useCallback(
    async (index: number, selected?: string[]) => {
      if (!game || !catalog || busy) return;
      working(true);
      try {
        const next = await request<Game>("move", {
          matchId: game.view.matchId,
          seq: game.streamSeq,
          index,
          selected,
        });
        prepareEffects(game);
        setEntries(appendLog(game, next, catalog, entries));
        setGame(next);
      } catch (e) {
        // Another browser at the table may have advanced this bot first. Only report a real problem.
        const raced = index === -1 && e instanceof Failure && e.status === 409;
        const now = raced ? await sync().catch(() => undefined) : undefined;
        const unchanged = now?.view.matchId === game.view.matchId && now.streamSeq === game.streamSeq;
        // A closed table (null) was already reported by sync.
        if (!raced || now === undefined || unchanged) fail(String(e));
      } finally {
        working(false);
      }
    },
    [game, busy, entries, catalog, prepareEffects, sync],
  );
  // In an all-bot game the host only watches, so they can pause the bots or speed them up.
  const watching = !!game && game.players?.[game.view.viewer]?.kind === "bot";
  const [paused, pause] = useState(false);
  const watchedMatch = watching ? game.view.matchId : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new watched table starts running.
  useEffect(() => pause(false), [watchedMatch]);
  const [fast, setFast] = useState(() => localStorage.getItem("botPace") === "fast");
  const autopilot = watching
    ? {
        paused,
        pause: () => pause((p) => !p),
        fast,
        speed: () => {
          localStorage.setItem("botPace", fast ? "normal" : "fast");
          setFast(!fast);
        },
      }
    : undefined;
  useEffect(() => {
    // Spectators never advance bots: the players' browsers do.
    if (!game || game.spectator || !table || busy || error || screen || dogmaStage || !botTurn(game))
      return;
    if (watching && paused) return;
    const quick = (watching && fast) || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const last = entries[0];
    const detailed = Boolean(last && (last.details.length > 0 || last.text.includes(" activated ")));
    const delay = quick ? 60 : detailed ? 1350 : 740;
    const timer = setTimeout(() => void send(-1), delay);
    return () => clearTimeout(timer);
  }, [game, busy, table, error, screen, dogmaStage, send, watching, paused, fast, entries]);
  async function watchBack() {
    if (!game || !catalog || busy) return;
    working(true);
    try {
      setBack(watchback(game, await request<Replay>("replay"), catalog));
    } catch (e) {
      fail(String(e));
    } finally {
      working(false);
    }
  }
  /** Moves the replay to a position. Only a single step forward is animated, as at the table. */
  const goTo = useCallback(
    (at: number, playing: boolean) => {
      if (!back) return;
      const next = Math.max(0, Math.min(back.frames.length - 1, at));
      if (next === back.at + 1) prepareEffects(back.frames[back.at]);
      setBack({ ...back, at: next, playing: playing && next < back.frames.length - 1 });
    },
    [back, prepareEffects],
  );
  useEffect(() => {
    if (!back?.playing || dogmaStage) return;
    const quick = fast || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = setTimeout(() => goTo(back.at + 1, true), quick ? 250 : 1100);
    return () => clearTimeout(timer);
  }, [back, dogmaStage, fast, goTo]);
  useEffect(() => {
    if (!back) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.altKey || event.metaKey || event.ctrlKey)
        return;
      if (event.key === "ArrowRight") goTo(back.at + 1, false);
      else if (event.key === "ArrowLeft") goTo(back.at - 1, false);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [back, goTo]);
  const replay: ReplayControls | undefined = back
    ? {
        at: back.at,
        total: back.frames.length - 1,
        playing: back.playing,
        fast,
        first: () => goTo(0, false),
        previous: () => goTo(back.at - 1, false),
        // Playing from the last move starts over.
        play: () =>
          back.playing
            ? setBack({ ...back, playing: false })
            : goTo(back.at === back.frames.length - 1 ? 0 : back.at, true),
        next: () => goTo(back.at + 1, false),
        speed: () => {
          localStorage.setItem("botPace", fast ? "normal" : "fast");
          setFast(!fast);
        },
        seek: (at) => goTo(at, false),
        exit: () => setBack(null),
      }
    : undefined;
  const shared = {
    busy,
    start: () => navigate("new"),
    library: () => navigate("library"),
    guide: () => navigate("guide"),
  };
  return (
    <Cards value={catalog}>
      {catalog &&
        (game && shown && table ? (
          <Table
            key={game.view.matchId}
            {...shared}
            game={shown}
            entries={shownEntries}
            send={send}
            fill={fill}
            menu={() => {
              setBack(null);
              open(false);
            }}
            autopilot={back ? undefined : autopilot}
            replay={replay}
            watchBack={game.view.status.finished && !game.spectator ? watchBack : undefined}
          />
        ) : (
          <Menu {...shared} game={game} resume={() => open(true)} />
        ))}
      {catalog && table && shown && dogmaStage && (
        <DogmaStepper
          key={dogmaStage.key}
          stage={dogmaStage}
          viewer={shown.view.viewer}
          onClose={() => setDogmaStage(null)}
        />
      )}
      {screen === "new" && (
        <NewGame game={game} busy={busy} start={start} close={() => navigate(null)} />
      )}
      {spectate && !invite && catalog && (
        <WatchGame
          busy={busy}
          error={joinError}
          replacing={!!game && !game.spectator && !game.view.status.finished}
          watch={watchTable}
          close={dismissWatch}
        />
      )}
      {invite && catalog && (
        <JoinGame
          busy={busy}
          error={joinError}
          replacing={!!game && !game.view.status.finished}
          join={join}
          close={dismissInvite}
        />
      )}
      {screen === "library" && <Library close={() => navigate(null)} />}
      {screen === "guide" && <Guide close={() => navigate(null)} />}
      {error && (
        <Modal title="Game interrupted" close={refresh}>
          <p>{error}</p>
          <button className="gold" type="button" onClick={refresh}>
            Refresh table
          </button>
        </Modal>
      )}
    </Cards>
  );
}
document.addEventListener(
  "click",
  (event) => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest("button:enabled");
    if (!button || button.closest(".volume-control")) return;
    unlockSound();
    cue("tap");
  },
  true,
);
/** The admin dashboard lives at #admin, apart from this browser's own table. */
const isAdmin = () => location.hash.startsWith("#admin");
function Root() {
  const [admin, setAdmin] = useState(isAdmin);
  useEffect(() => {
    const onHash = () => setAdmin(isAdmin());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return admin ? <Admin /> : <App />;
}
const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <GameTheme>
      <Root />
    </GameTheme>,
  );
