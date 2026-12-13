import { join } from "node:path";
import { extensions, type SetId, type Card } from "../src/model";

export type Plugin = {
  manifest: { id: SetId };
  config: { achievements?: { special?: string[] } };
  cards: {
    id: string;
    age: number;
    value: number;
    color: Card["color"];
    featuredIcon: string | null;
    effects: { ordinal: number; kind: string }[];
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
    ...extensions.map(async (name) =>
      (await Bun.file(join(root, "packages", name, "src/index.ts")).exists()) ? pkg(name) : null,
    ),
  ]);
  const ids = ["base", ...extensions] as const;
  const plugins: Plugin[] = ids.flatMap((id, i) => (modules[i] ? [modules[i][`${id}Plugin`]()] : []));
  const registry = new server.PluginRegistry({ plugins, presets: { official } });
  return {
    plugins,
    start: (dbPath: string) => server.startHttpServer({ port: 0, dbPath, registry }),
  };
}
