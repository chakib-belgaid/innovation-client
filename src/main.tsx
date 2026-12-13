import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Cards, Library } from "./cards";
import { type Game, type Catalog, type Extension, needsBot } from "./model";
import { unlockSound, cue } from "./sound";
import { Guide, Menu, Modal } from "./ui";
import { type Entry, appendLog, restoreLog } from "./log";
import { useMoveEffects } from "./motion";
import { NewGame } from "./setup";
import { Table } from "./table";
import "./theme.css";
import "./table.css";

async function request<T>(route: string, data?: unknown): Promise<T> {
  const response = await fetch(
    `/api/${route}`,
    data
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }
      : {},
  );
  const json = await response.json();
  if (!response.ok) throw new Error(json.message ?? "The game could not be loaded.");
  return json;
}
function App() {
  const [catalog, load] = useState<Catalog | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [game, setGame] = useState<Game | null>(null);
  const prepareEffects = useMoveEffects(game, entries);
  const [busy, working] = useState(true);
  const [error, fail] = useState("");
  const [screen, navigate] = useState<"library" | "guide" | "new" | null>(null);
  const [table, play] = useState(location.hash === "#play");
  function open(active: boolean) {
    if (active !== table) location.hash = active ? "play" : "menu";
    play(active);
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
      play(location.hash === "#play");
      navigate(null);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [refresh]);
  async function start(extensions: Extension[], players: number) {
    if (busy) return;
    working(true);
    try {
      setGame(await request<Game>("new", { extensions, ...(players > 2 ? { players } : {}) }));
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
        fail(String(e));
      } finally {
        working(false);
      }
    },
    [game, busy, entries, catalog, prepareEffects],
  );
  useEffect(() => {
    if (!game || !table || busy || error || screen || !needsBot(game)) return;
    const timer = setTimeout(
      () => void send(-1),
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 60 : 740,
    );
    return () => clearTimeout(timer);
  }, [game, busy, table, error, screen, send]);
  const shared = {
    busy,
    start: () => navigate("new"),
    library: () => navigate("library"),
    guide: () => navigate("guide"),
  };
  return (
    <Cards value={catalog}>
      {catalog &&
        (game && table ? (
          <Table
            key={game.view.matchId}
            {...shared}
            game={game}
            entries={entries}
            send={send}
            menu={() => open(false)}
          />
        ) : (
          <Menu {...shared} game={game} resume={() => open(true)} />
        ))}
      {screen === "new" && (
        <NewGame game={game} busy={busy} start={start} close={() => navigate(null)} />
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
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
