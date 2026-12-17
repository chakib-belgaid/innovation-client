import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { type Action, board, type Catalog, icons, opponents, type Snapshot } from "../src/model";

export interface BotChooseContext {
  extensions?: readonly string[];
  matchId?: string;
}

export interface BotChoiceResult {
  index: number;
  selected?: string[];
}

export type BotChooser = (
  snapshot: Snapshot,
  catalog: Catalog,
  context?: BotChooseContext,
) => Promise<BotChoiceResult> | BotChoiceResult;

export interface BotRuntimeInfo {
  mode: "neural" | "heuristic";
  baseModel: string | null;
  ultimateModel: string | null;
  baseLabel?: string | null;
  ultimateLabel?: string | null;
  noopProbeActive?: boolean;
  reason?: string;
}

export interface BotHandle {
  choose: BotChooser;
  clearMatch(matchId: string): void;
  close(): Promise<void>;
  readonly info: BotRuntimeInfo;
}

interface InnobotAdapterLike {
  readonly models: {
    base: string | null;
    ultimate: string | null;
    baseLabel?: string | null;
    ultimateLabel?: string | null;
  };
  readonly noopProbeActive?: boolean;
  choose(
    snapshot: { view: unknown; legalActions: readonly unknown[] },
    opts?: { extensions?: readonly string[]; matchId?: string },
  ): Promise<{ index: number; selected?: string[]; model: string }>;
  clearMatch(matchId: string): void;
  close(): Promise<void>;
}

interface InnobotModuleLike {
  createServerBotAdapter?: (opts?: {
    modelsDir?: string;
    cardsPath?: string;
    innovationRoot?: string;
    pluginPack?: string;
    intraOpNumThreads?: number;
  }) => Promise<InnobotAdapterLike>;
}

// Only use the engine's projection for the acting seat, including public icon counts.
export function choose(s: Snapshot, c: Catalog, random = Math.random): BotChoiceResult {
  const { legalActions: actions, view: v } = s;
  const seat = v.viewer;
  const answer = actions.find((a) => a.type === "answer");
  if (answer) {
    const q = answer.choice;
    const ids = q.options.filter((o) => o.enabled).map((o) => o.id);
    const optional = /splay|score|achieve|meld|tuck|draw/.test(q.prompt);
    const n = Math.min(q.max, Math.max(q.min, optional ? 1 : 0));
    const selected = ids.includes("yes") && q.max === 1 ? ["yes"] : ids.slice(0, n);
    return { index: actions.indexOf(answer), selected };
  }
  const mine = icons(v, seat, c);
  const others = opponents(v).map((s) => icons(v, s, c));
  function weight(a: Action): number {
    if (a.type === "achieve") return 100 + a.age;
    if (a.type === "draw") return 4 + random() * 5;
    if (a.type === "answer") return 0;
    if (a.type === "showcase") return a.dogma ? 2 : 1;
    if (a.type === "decree") return 14 + random() * 6;
    const card = c.cards[a.card];
    const top = board(v, seat, card.color).cards?.at(-1);
    if (a.type === "dogma") {
      const feature = a.auspice ? "person" : card.featured;
      const ahead = feature && others.some((theirs) => (mine[feature] ?? 0) > (theirs[feature] ?? 0));
      const useless = !ahead && card.effects.every((e) => e.kind === "demand");
      if (useless) return 0;
      const useful = card.effects.some((e) => /score|achieve|draw and meld/i.test(e.text));
      return (
        random() * 8 +
        (ahead ? 1 : 0) +
        (useful ? 1 : 0) +
        (ahead && a.auspice ? 1 : 0) -
        (a.endorseJunkCard ? 2 : 0) -
        (a.parley ? 2 : 0)
      );
    }
    const gain = top ? card.value - c.cards[top].value : 2;
    return 4 + Math.min(3, gain) * 2 + random() * 4;
  }
  const weights = actions.map(weight);
  return { index: weights.indexOf(Math.max(...weights)), selected: undefined };
}

function heuristicHandle(reason: string): BotHandle {
  return {
    choose: (snapshot, catalog) => choose(snapshot, catalog),
    clearMatch: () => {},
    close: async () => {},
    info: { mode: "heuristic", baseModel: null, ultimateModel: null, reason },
  };
}

/**
 * Loads the optional `innobot` ONNX neural bot adapter (`v1-base` for base-only matches,
 * `v2-ultimate` for expansion matches). Falls back cleanly to the built-in heuristic bot
 * if `INNOBOT_ENABLED=0`, `INNOBOT_DIR` is absent, or ONNX models/runtime are unavailable.
 */
export async function loadBotChooser(options?: {
  root?: string;
  pluginPack?: string;
  innobotDir?: string;
  modelsDir?: string;
  enabled?: boolean;
  env?: Readonly<Record<string, string | undefined>>;
}): Promise<BotHandle> {
  const env = options?.env ?? process.env;
  const enabled = options?.enabled ?? env.INNOBOT_ENABLED !== "0";
  if (!enabled) return heuristicHandle("disabled via INNOBOT_ENABLED=0");

  const innovationRoot = resolve(options?.root ?? env.INNOVATION_ROOT?.trim() ?? "../innovation");
  const pluginPack = resolve(
    options?.pluginPack ?? env.PLUGIN_PACK?.trim() ?? resolve(innovationRoot, "../innovation-plugins"),
  );
  const innobotDir = resolve(
    options?.innobotDir ?? env.INNOBOT_DIR?.trim() ?? resolve(innovationRoot, "../innobot"),
  );
  const adapterPath = resolve(innobotDir, "src/adapter.ts");
  if (!existsSync(adapterPath)) {
    return heuristicHandle(`adapter not found at ${adapterPath}`);
  }

  try {
    const mod = (await import(pathToFileURL(adapterPath).href)) as InnobotModuleLike;
    if (typeof mod.createServerBotAdapter !== "function") {
      return heuristicHandle(`createServerBotAdapter missing in ${adapterPath}`);
    }
    const modelsDir = resolve(
      options?.modelsDir ?? env.INNOBOT_MODELS_DIR?.trim() ?? resolve(innobotDir, "models"),
    );
    const cardsPath = resolve(innobotDir, "src/data/cards_features.json");
    const adapter = await mod.createServerBotAdapter({
      modelsDir,
      cardsPath,
      innovationRoot,
      pluginPack,
      intraOpNumThreads: 1,
    });
    let fallbackLogged = false;
    return {
      choose: async (snapshot, catalog, context) => {
        try {
          const res = await adapter.choose(
            {
              view: snapshot.view,
              legalActions: snapshot.legalActions as readonly unknown[],
            },
            context,
          );
          return { index: res.index, selected: res.selected };
        } catch (err) {
          if (!fallbackLogged) {
            fallbackLogged = true;
            console.error(
              "innobot inference error (falling back to heuristic):",
              err instanceof Error ? err.message : String(err),
            );
          }
          return choose(snapshot, catalog);
        }
      },
      clearMatch: (matchId) => adapter.clearMatch(matchId),
      close: () => adapter.close(),
      info: {
        mode: "neural",
        baseModel: adapter.models.base,
        ultimateModel: adapter.models.ultimate,
        baseLabel: adapter.models.baseLabel ?? null,
        ultimateLabel: adapter.models.ultimateLabel ?? null,
        noopProbeActive: Boolean(adapter.noopProbeActive),
      },
    };
  } catch (err) {
    return heuristicHandle(err instanceof Error ? err.message : String(err));
  }
}
