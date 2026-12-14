import { Database } from "bun:sqlite";
import { join } from "node:path";
import {
  type Card,
  type Catalog,
  type Color,
  type DecreeId,
  type SetId,
  extensions,
  seatOrder,
} from "../src/model";
import { type Plugin, importPackage } from "./rules";

type CardSdkCard = {
  id: string;
  age: number;
  value: number;
  color: string;
  featuredIcon: string | null;
};

type CardSdkModule = {
  SPLAY_VISIBLE: Readonly<Record<string, readonly string[]>>;
  implementedCardsOf: (bundle: Plugin) => CardSdkCard[];
};

const knownSets: readonly SetId[] = ["base", ...extensions];
const knownSetLookup = new Set<string>(knownSets);

export async function readCatalog(root: string, plugins: readonly Plugin[]): Promise<Catalog> {
  const [manifest, design, sdk] = await Promise.all([
    Bun.file(join(root, "objects/manifest.json")).json(),
    Bun.file(join(root, "objects/design/frames-and-glyphs.json")).json(),
    importPackage<CardSdkModule>(join(root, "packages/card-sdk")),
  ]);
  if (
    typeof sdk.implementedCardsOf !== "function" ||
    typeof sdk.SPLAY_VISIBLE !== "object" ||
    sdk.SPLAY_VISIBLE === null ||
    Array.isArray(sdk.SPLAY_VISIBLE)
  ) {
    throw Error("@innovation/card-sdk export is missing implementedCardsOf() or SPLAY_VISIBLE.");
  }
  const db = new Database(join(root, "objects/catalog.sqlite"), { readonly: true });
  try {
    const effects = db.query<Card["effects"][number], [string]>(
      "SELECT kind, text FROM card_effects WHERE card_id=? ORDER BY ordinal",
    );
    const goals = db.query<{ name: string; description: string }, [string]>(
      "SELECT name,description FROM special_achievements WHERE id=?",
    );
    const decreeRows = db
      .query<{ id: DecreeId; name: string; color: Color }, []>("SELECT id, name, color FROM decrees")
      .all();
    const decrees = Object.fromEntries(
      decreeRows.map(({ id, name, color }) => [id, { name, color }]),
    ) as Catalog["decrees"];
    const cards: Catalog["cards"] = {};
    const sets = {} as Catalog["sets"];
    for (const id of knownSets) sets[id] = { available: 0, total: 0 };
    const special: Catalog["special"] = {};
    for (const plugin of plugins) {
      if (!knownSetLookup.has(plugin.manifest.id)) continue;
      const set = plugin.manifest.id as SetId;
      const stats = { available: 0, total: plugin.cards?.length ?? 0 };
      sets[set] = stats;
      for (const id of plugin.config?.achievements?.special ?? []) {
        const goal = goals.get(id);
        if (!goal) throw Error(`Missing special achievement ${id}`);
        special[id] = { ...goal, set };
      }
      for (const { id, age, value, color, featuredIcon } of sdk.implementedCardsOf(plugin)) {
        const entry = manifest.cards[id];
        if (!entry) throw Error(`Missing card ${id} in objects/manifest.json`);
        const { name, slots } = entry;
        cards[id] = {
          id,
          set,
          name,
          age,
          value,
          color: color as Color,
          featured: featuredIcon,
          slots,
          effects: effects.all(id),
        };
        stats.available++;
      }
    }
    const base = plugins.find((plugin) => plugin.manifest.id === "base")?.config;
    const rules =
      base?.ages?.max && base.achievements?.targetByPlayerCount
        ? {
            maxAge: base.ages.max,
            achievementsByPlayers: { ...base.achievements.targetByPlayerCount },
            targetDelta: Object.fromEntries(
              plugins
                .filter((plugin) => (extensions as readonly string[]).includes(plugin.manifest.id))
                .map((plugin) => [plugin.manifest.id, plugin.config?.achievementTargetDelta ?? 0]),
            ),
          }
        : undefined;
    return {
      maxPlayers: seatOrder.length,
      ...(rules ? { rules } : {}),
      cards,
      sets,
      special,
      decrees,
      glyphs: design.resource_paths.entries,
      motifs: design.hex_paths.entries,
      visible: Object.fromEntries(
        Object.entries(sdk.SPLAY_VISIBLE).map(([splay, slots]) => [splay, [...slots]]),
      ),
    };
  } finally {
    db.close();
  }
}
