import { Database } from "bun:sqlite";
import { join } from "node:path";
import type { Card, Catalog } from "../src/model";

export async function readCatalog(root: string): Promise<Catalog> {
  const [manifest, design, base] = await Promise.all([
    Bun.file(join(root, "objects/manifest.json")).json(),
    Bun.file(join(root, "objects/design/frames-and-glyphs.json")).json(),
    Bun.file(join(root, "packages/base/cards.json")).json(),
  ]);
  const db = new Database(join(root, "objects/catalog.sqlite"), { readonly: true });
  try {
    const effects = db.query<Card["effects"][number], [string]>(
      "SELECT kind, text FROM card_effects WHERE card_id=? ORDER BY ordinal",
    );
    const cards: Catalog["cards"] = {};
    for (const { id, value, color, featuredIcon } of base.cards) {
      const { name, slots } = manifest.cards[id];
      cards[id] = { id, name, value, color, featured: featuredIcon, slots, effects: effects.all(id) };
    }
    return {
      cards,
      glyphs: design.resource_paths.entries,
      motifs: design.hex_paths.entries,
      visible: base.splayVisibleSlots,
    };
  } finally {
    db.close();
  }
}
