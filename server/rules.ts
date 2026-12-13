import { join } from "node:path";
import { extensions, type SetId, type Card } from "../src/model";

export type Plugin = {
  manifest: { id: SetId };
  config: { achievements: { special: string[] } };
  cards: {
    id: string;
    value: number;
    color: Card["color"];
    featuredIcon: string;
    effects: { ordinal: number }[];
  }[];
  handlers: Record<string, unknown>;
};

// Keep workspace imports runtime-only so the web package builds independently.
export async function loadRules(root: string) {
  const pkg = (name: string) => import(join(root, "packages", name, "src/index.ts"));
  const [server, official, ...modules] = await Promise.all([
    pkg("server"),
    Bun.file(join(root, "presets/official.json")).json(),
    pkg("base"),
    ...extensions.map(pkg),
  ]);
  const ids = ["base", ...extensions] as const;
  const plugins: Plugin[] = ids.map((id, i) => modules[i][`${id}Plugin`]());
  const registry = new server.PluginRegistry({ plugins, presets: { official } });
  return {
    plugins,
    start: (dbPath: string) => server.startHttpServer({ port: 0, dbPath, registry }),
  };
}
