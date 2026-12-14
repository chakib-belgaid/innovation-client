import { Eye, LogOut, RefreshCw, ShieldCheck } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Failure, request } from "./api";
import { Cards, Library, useCards } from "./cards";
import { type Entry, catchUp, historyLog } from "./log";
import { type AdminTable, type Catalog, type Game, promptName } from "./model";
import { useMoveEffects } from "./motion";
import { Emblem } from "./players";
import { Table } from "./table";
import { Guide, Modal } from "./ui";
import "./admin.css";

type Status = { enabled: boolean; signedIn: boolean };
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** #admin is the dashboard; #admin/<match> watches one table. */
const tableFromHash = () => decodeURIComponent(location.hash.match(/^#admin\/(.+)$/)?.[1] ?? "") || null;

/** Every table on this server, for whoever holds the admin token. */
export function Admin() {
  const [catalog, load] = useState<Catalog | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, fail] = useState("");
  const [watching, watch] = useState(tableFromHash);
  useEffect(() => {
    Promise.all([request<Catalog>("catalog"), request<Status>("admin")]).then(
      ([cards, admin]) => {
        load(cards);
        setStatus(admin);
      },
      (e) => fail(message(e)),
    );
    const onHash = () => watch(tableFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const open = (matchId: string | null) => {
    location.hash = matchId ? `admin/${encodeURIComponent(matchId)}` : "admin";
  };
  async function signOut() {
    setStatus(await request<Status>("admin/sign-out", {}));
  }
  if (!status || !catalog)
    return (
      <main className="admin admin-gate">
        <p role={error ? "alert" : "status"}>{error || "Loading…"}</p>
      </main>
    );
  if (!status.enabled)
    return (
      <main className="admin admin-gate">
        <section>
          <h1>
            <ShieldCheck /> Admin mode is off
          </h1>
          <p>
            Start the server with <code>ADMIN_TOKEN</code> set to a long secret to turn on the dashboard.
          </p>
          <a href="#menu">Back to the game</a>
        </section>
      </main>
    );
  if (!status.signedIn) return <SignIn done={setStatus} />;
  return (
    <Cards value={catalog}>
      {watching ? (
        <Watch key={watching} matchId={watching} back={() => open(null)} />
      ) : (
        <Dashboard open={open} signOut={signOut} />
      )}
    </Cards>
  );
}

function SignIn({ done }: { done: (status: Status) => void }) {
  const [token, setToken] = useState("");
  const [error, fail] = useState("");
  const [busy, working] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    working(true);
    fail("");
    try {
      done(await request<Status>("admin/sign-in", { token }));
    } catch (e) {
      fail(message(e));
    } finally {
      working(false);
    }
  }
  return (
    <main className="admin admin-gate">
      <form onSubmit={submit}>
        <h1>
          <ShieldCheck /> Admin
        </h1>
        <p>Enter the admin token this server was started with.</p>
        <label>
          Admin token
          <input
            type="password"
            autoComplete="current-password"
            value={token}
            onChange={(e) => setToken(e.currentTarget.value)}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button className="gold" type="submit" disabled={!token || busy}>
          Sign in
        </button>
        <a href="#menu">Back to the game</a>
      </form>
    </main>
  );
}

const when = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
function ago(time: number | null) {
  if (!time) return "—";
  const minutes = Math.round((time - Date.now()) / 60000);
  if (minutes > -1) return "just now";
  if (minutes > -60) return when.format(minutes, "minute");
  if (minutes > -1440) return when.format(Math.round(minutes / 60), "hour");
  return when.format(Math.round(minutes / 1440), "day");
}
function outcome(table: AdminTable) {
  if (table.status === "live") return "Live";
  if (table.status === "closed") return "Closed";
  const name = (seat: string) => table.players.find((p) => p.seat === seat)?.name ?? seat;
  return table.winners?.length ? `${table.winners.map(name).join(" & ")} won` : "Finished";
}

function Dashboard({ open, signOut }: { open: (matchId: string) => void; signOut: () => void }) {
  const [tables, setTables] = useState<AdminTable[] | null>(null);
  const [error, fail] = useState("");
  const refresh = useCallback(async () => {
    try {
      setTables((await request<{ tables: AdminTable[] }>("admin/tables")).tables);
      fail("");
    } catch (e) {
      fail(message(e));
    }
  }, []);
  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [refresh]);
  const live = tables?.filter((t) => t.status === "live").length ?? 0;
  return (
    <main className="admin">
      <header className="admin-head">
        <h1>
          <ShieldCheck /> Admin
        </h1>
        <p>
          {tables
            ? `${tables.length} ${tables.length === 1 ? "table" : "tables"} · ${live} live`
            : "Loading tables…"}
        </p>
        <div className="admin-tools">
          <button type="button" onClick={refresh}>
            <RefreshCw /> Refresh
          </button>
          <a href="#menu">Back to the game</a>
          <button type="button" onClick={signOut}>
            <LogOut /> Sign out
          </button>
        </div>
      </header>
      {error && <p role="alert">{error}</p>}
      {tables && !tables.length && (
        <p className="admin-empty">No tables yet. Start a game to see it here.</p>
      )}
      {!!tables?.length && (
        <div className="admin-wrap">
          <table className="admin-tables">
            <thead>
              <tr>
                <th>Table</th>
                <th>Players</th>
                <th>Sets</th>
                <th>Moves</th>
                <th>Started</th>
                <th>Last move</th>
                <th>
                  <span className="sr-only">Watch</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {tables.map((t) => (
                <tr key={t.matchId} data-status={t.status}>
                  <td>
                    <span className="admin-status">{outcome(t)}</span>
                    <small>
                      {t.botsOnly ? "Bots only" : "With people"}
                      {t.watchers ? ` · ${t.watchers} watching` : ""}
                    </small>
                  </td>
                  <td>
                    <ul className="admin-players">
                      {t.players.map((p) => (
                        <li key={p.seat} data-player={p.seat} data-kind={p.kind}>
                          <Emblem seat={p.seat} />
                          {p.name}
                        </li>
                      ))}
                    </ul>
                  </td>
                  <td>{["Base", ...t.extensions.map(promptName)].join(" · ")}</td>
                  <td>{t.moves}</td>
                  <td>{ago(t.startedAt)}</td>
                  <td>{ago(t.lastMoveAt)}</td>
                  <td>
                    <button
                      type="button"
                      aria-label={`Watch table ${t.matchId.slice(0, 8)}`}
                      onClick={() => open(t.matchId)}
                    >
                      <Eye /> Watch
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}

/**
 * One table, live. In a bots-only game it shows every hand, and the admin can run its bots, so
 * the game goes on with nobody at the table.
 */
function Watch({ matchId, back }: { matchId: string; back: () => void }) {
  const catalog = useCards();
  const [game, setGame] = useState<Game | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, fail] = useState("");
  const [busy, working] = useState(false);
  const [screen, navigate] = useState<"library" | "guide" | null>(null);
  // Opening a table changes nothing: its bots run only once the admin presses play.
  const [paused, pause] = useState(true);
  const [fast, setFast] = useState(() => localStorage.getItem("botPace") === "fast");
  const prepareEffects = useMoveEffects(game, entries, catalog);
  const latest = useRef({ game, entries });
  latest.current = { game, entries };
  const apply = useCallback(
    (next: Game) => {
      const { game: before, entries: log } = latest.current;
      if (
        before &&
        (next.streamSeq < before.streamSeq || JSON.stringify(next) === JSON.stringify(before))
      )
        return;
      // The admin's log stays out of browser storage, which belongs to this browser's own table.
      const update = before
        ? catchUp(before, next, catalog, log, false)
        : { entries: historyLog(next, catalog), animate: false };
      if (before && update.animate) prepareEffects(before);
      setEntries(update.entries);
      setGame(next);
    },
    [catalog, prepareEffects],
  );
  // Changes can come quickly: one read at a time, and one more if a change came meanwhile.
  const loading = useRef(false);
  const again = useRef(false);
  const refresh = useCallback(async () => {
    if (loading.current) {
      again.current = true;
      return;
    }
    loading.current = true;
    do {
      again.current = false;
      try {
        apply(await request<Game>(`admin/table?match=${encodeURIComponent(matchId)}`));
      } catch (e) {
        fail(message(e));
      }
    } while (again.current);
    loading.current = false;
  }, [apply, matchId]);
  useEffect(() => {
    void refresh();
    const source = new EventSource(`/api/admin/events?match=${encodeURIComponent(matchId)}`);
    source.onopen = () => void refresh();
    source.onmessage = () => void refresh();
    return () => source.close();
  }, [matchId, refresh]);
  const runs = !!game?.admin?.allHands && !game.admin.closed && !game.view.status.finished;
  useEffect(() => {
    if (!game || !runs || paused || busy || error || screen) return;
    const quick = fast || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = setTimeout(
      async () => {
        working(true);
        try {
          apply(await request<Game>("admin/advance", { matchId, moves: game.moves }));
        } catch (e) {
          // The host's browser may have moved first.
          if (e instanceof Failure && e.status === 409) void refresh();
          else fail(message(e));
        } finally {
          working(false);
        }
      },
      quick ? 60 : 740,
    );
    return () => clearTimeout(timer);
  }, [game, runs, paused, busy, error, screen, fast, apply, refresh, matchId]);
  if (!game)
    return (
      <main className="admin admin-gate">
        <section>
          <p role={error ? "alert" : "status"}>{error || "Loading the table…"}</p>
          <button type="button" onClick={back}>
            Back to the dashboard
          </button>
        </section>
      </main>
    );
  return (
    <>
      <Table
        key={game.view.matchId}
        game={game}
        entries={entries}
        send={() => {}}
        fill={() => {}}
        busy={busy}
        menu={back}
        library={() => navigate("library")}
        guide={() => navigate("guide")}
        start={() => {
          location.hash = "menu";
        }}
        autopilot={
          runs
            ? {
                paused,
                pause: () => pause((p) => !p),
                fast,
                speed: () => {
                  localStorage.setItem("botPace", fast ? "normal" : "fast");
                  setFast(!fast);
                },
              }
            : undefined
        }
      />
      {screen === "library" && <Library close={() => navigate(null)} />}
      {screen === "guide" && <Guide close={() => navigate(null)} />}
      {error && (
        <Modal title="Admin" close={back}>
          <p>{error}</p>
          <button
            className="gold"
            type="button"
            onClick={() => {
              fail("");
              void refresh();
            }}
          >
            Try again
          </button>
        </Modal>
      )}
    </>
  );
}
