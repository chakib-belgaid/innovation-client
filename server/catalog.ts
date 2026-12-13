import { Database } from "bun:sqlite";
import { join } from "node:path";
import { type Card, type Catalog, type Color, type DecreeId, extensions, seatOrder } from "../src/model";
import type { Plugin } from "./rules";

export async function readCatalog(root: string, plugins: Plugin[]): Promise<Catalog> {
  const [manifest, design, base, sdk] = await Promise.all([
    Bun.file(join(root, "objects/manifest.json")).json(),
    Bun.file(join(root, "objects/design/frames-and-glyphs.json")).json(),
    Bun.file(join(root, "packages/base/cards.json")).json(),
    import(join(root, "packages/card-sdk/src/index.ts")),
  ]);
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
    for (const id of extensions) sets[id] = { available: 0, total: 0 };
    const special: Catalog["special"] = {};
    for (const plugin of plugins) {
      const set = plugin.manifest.id;
      const stats = { available: 0, total: plugin.cards.length };
      sets[set] = stats;
      for (const id of plugin.config.achievements?.special ?? []) {
        const goal = goals.get(id);
        if (!goal) throw Error(`Missing special achievement ${id}`);
        special[id] = { ...goal, set };
      }
      for (const { id, age, value, color, featuredIcon, effects: printed } of plugin.cards) {
        // Match the SDK's isCardImplemented check used when preparing the supply (karma effects are not dogma handlers).
        const implemented = printed
          .filter((e) => sdk.isDogmaEffectKind(e.kind))
          .every((e) => Object.hasOwn(plugin.handlers, sdk.effectHandlerName(id, e.ordinal)));
        if (!implemented) continue;
        const { name, slots } = manifest.cards[id];
        cards[id] = {
          id,
          set,
          name,
          age,
          value,
          color,
          featured: featuredIcon,
          slots,
          effects: effects.all(id),
        };
        stats.available++;
      }
    }
    return {
      maxPlayers: seatOrder.length,
      cards,
      sets,
      special,
      decrees,
      glyphs: design.resource_paths.entries,
      motifs: design.hex_paths.entries,
      visible: base.splayVisibleSlots,
    };
  } finally {
    db.close();
  }
}
