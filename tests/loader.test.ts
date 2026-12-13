import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { readCatalog } from "../server/catalog";
import {
  defaultPluginPack,
  importPackage,
  loadRules,
  type Plugin,
  resolvePackageEntry,
} from "../server/rules";

function withTempDir<T>(fn: (dir: string) => Promise<T> | T): Promise<T> | T {
  const dir = mkdtempSync(join(tmpdir(), "innovation-web-loader-"));
  const cleanup = () => rmSync(dir, { recursive: true, force: true });
  try {
    const out = fn(dir);
    if (out instanceof Promise) return out.finally(cleanup);
    cleanup();
    return out;
  } catch (error) {
    cleanup();
    throw error;
  }
}

function writeBuiltPackage(dir: string, entrySource: string, exportsField?: unknown) {
  mkdirSync(join(dir, "dist"), { recursive: true });
  writeFileSync(join(dir, "dist/index.js"), entrySource);
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "fixture-pkg",
      type: "module",
      ...(exportsField === undefined
        ? {
            exports: {
              ".": { types: "./dist/index.d.ts", import: "./dist/index.js", default: "./dist/index.js" },
            },
          }
        : exportsField === null
          ? { main: "./dist/index.js" }
          : { exports: exportsField }),
    }),
  );
}

test("resolvePackageEntry resolves package.json exports/main strictly and rejects missing builds or escapes", () => {
  withTempDir((dir) => {
    const pkgConditional = join(dir, "pkg-conditional");
    writeBuiltPackage(pkgConditional, "export const ok = true;\n");
    expect(resolvePackageEntry(pkgConditional)).toBe(
      realpathSync(join(pkgConditional, "dist/index.js")),
    );

    const pkgMain = join(dir, "pkg-main");
    writeBuiltPackage(pkgMain, "export const ok = true;\n", null);
    expect(resolvePackageEntry(pkgMain)).toBe(realpathSync(join(pkgMain, "dist/index.js")));

    const pkgMissing = join(dir, "pkg-missing");
    mkdirSync(join(pkgMissing, "src"), { recursive: true });
    writeFileSync(join(pkgMissing, "src/index.ts"), "export const raw = true;\n");
    writeFileSync(
      join(pkgMissing, "package.json"),
      JSON.stringify({ name: "pkg-missing", exports: { ".": "./dist/index.js" } }),
    );
    expect(() => resolvePackageEntry(pkgMissing)).toThrow(/does not exist/);

    const pkgEscape = join(dir, "pkg-escape");
    mkdirSync(pkgEscape, { recursive: true });
    writeFileSync(
      join(pkgEscape, "package.json"),
      JSON.stringify({ name: "pkg-escape", exports: { ".": "../pkg-conditional/dist/index.js" } }),
    );
    expect(() => resolvePackageEntry(pkgEscape)).toThrow(/inside package root/);

    const pkgDot = join(dir, "pkg-dot");
    mkdirSync(join(pkgDot, "dist"), { recursive: true });
    writeFileSync(
      join(pkgDot, "package.json"),
      JSON.stringify({ name: "pkg-dot", exports: { ".": "." } }),
    );
    expect(() => resolvePackageEntry(pkgDot)).toThrow(/inside package root/);

    const pkgDir = join(dir, "pkg-dir");
    mkdirSync(join(pkgDir, "dist"), { recursive: true });
    writeFileSync(
      join(pkgDir, "package.json"),
      JSON.stringify({ name: "pkg-dir", exports: { ".": "./dist" } }),
    );
    expect(() => resolvePackageEntry(pkgDir)).toThrow(/must be a file/);

    const pkgSymlink = join(dir, "pkg-symlink");
    mkdirSync(join(pkgSymlink, "dist"), { recursive: true });
    symlinkSync(join(pkgConditional, "dist/index.js"), join(pkgSymlink, "dist/index.js"));
    writeFileSync(
      join(pkgSymlink, "package.json"),
      JSON.stringify({ name: "pkg-symlink", exports: { ".": "./dist/index.js" } }),
    );
    expect(() => resolvePackageEntry(pkgSymlink)).toThrow(/symlink escapes package root/);

    const pkgNoManifest = join(dir, "pkg-no-manifest");
    mkdirSync(pkgNoManifest, { recursive: true });
    expect(() => resolvePackageEntry(pkgNoManifest)).toThrow(/missing package\.json/);

    const pkgBadJson = join(dir, "pkg-bad-json");
    mkdirSync(pkgBadJson, { recursive: true });
    writeFileSync(join(pkgBadJson, "package.json"), "{not-json");
    expect(() => resolvePackageEntry(pkgBadJson)).toThrow(/Invalid package\.json/);

    const pkgArrayManifest = join(dir, "pkg-array-manifest");
    mkdirSync(pkgArrayManifest, { recursive: true });
    writeFileSync(join(pkgArrayManifest, "package.json"), "[]");
    expect(() => resolvePackageEntry(pkgArrayManifest)).toThrow(/must be a JSON object/);

    const pkgNullExports = join(dir, "pkg-null-exports");
    mkdirSync(pkgNullExports, { recursive: true });
    writeFileSync(
      join(pkgNullExports, "package.json"),
      JSON.stringify({ name: "pkg-null-exports", exports: null }),
    );
    expect(() => resolvePackageEntry(pkgNullExports)).toThrow(/must declare a "\." export/);

    const pkgSubpathOnly = join(dir, "pkg-subpath-only");
    mkdirSync(pkgSubpathOnly, { recursive: true });
    writeFileSync(
      join(pkgSubpathOnly, "package.json"),
      JSON.stringify({ name: "pkg-subpath-only", exports: { "./tooling": "./dist/tooling.js" } }),
    );
    expect(() => resolvePackageEntry(pkgSubpathOnly)).toThrow(/must declare a "\." export/);
  });
});

test("defaultPluginPack honors PLUGIN_PACK without mangling package specifiers and falls back beside INNOVATION_ROOT", () => {
  expect(defaultPluginPack("/tmp/work/innovation", {})).toBe(resolve("/tmp/work/innovation-plugins"));
  expect(defaultPluginPack("/tmp/work/innovation", { PLUGIN_PACK: "   " })).toBe(
    resolve("/tmp/work/innovation-plugins"),
  );
  expect(defaultPluginPack("/tmp/work/innovation", { PLUGIN_PACK: " @innovation/plugins " })).toBe(
    "@innovation/plugins",
  );
  expect(defaultPluginPack("/tmp/work/innovation", { PLUGIN_PACK: "../custom-pack" })).toBe(
    "../custom-pack",
  );
});

test("loadRules loads @innovation/server via package exports and registers plugins through loadPluginPack() + PluginRegistry.fromPack()", async () => {
  await withTempDir(async (dir) => {
    const engineRoot = join(dir, "innovation");
    const packDir = join(dir, "innovation-plugins");
    mkdirSync(packDir, { recursive: true });
    writeBuiltPackage(
      join(engineRoot, "packages/server"),
      `
      export const calls = [];
      export async function loadPluginPack(specifier) {
        calls.push({ fn: "loadPluginPack", specifier });
        return {
          plugins: [{ manifest: { id: "base" }, cards: [], handlers: {} }],
          presets: { official: {} },
          defaultPlugins: ["base"],
        };
      }
      export class PluginRegistry {
        constructor(pack) { this.pack = pack; }
        static fromPack(pack) {
          calls.push({ fn: "fromPack", count: pack.plugins.length, presets: Object.keys(pack.presets ?? {}) });
          return new PluginRegistry(pack);
        }
        listPlugins() { return [...this.pack.plugins]; }
      }
      export async function startHttpServer({ port, dbPath, registry }) {
        calls.push({ fn: "startHttpServer", port, dbPath, plugins: registry.listPlugins().map((p) => p.manifest.id) });
        return {
          url: "http://127.0.0.1:49999",
          stop: async () => {},
          server: { service: { getMatchState: async () => ({ view: {}, legalActions: [] }) } },
        };
      }
      `,
    );

    const rules = await loadRules(engineRoot, packDir);
    expect(rules.plugins.map((p) => p.manifest.id)).toEqual(["base"]);
    const running = await rules.start(":memory:");
    expect(running.url).toBe("http://127.0.0.1:49999");

    const serverMod = await importPackage<{ calls: unknown[] }>(join(engineRoot, "packages/server"));
    expect(serverMod.calls).toEqual([
      { fn: "loadPluginPack", specifier: packDir },
      { fn: "fromPack", count: 1, presets: ["official"] },
      { fn: "startHttpServer", port: 0, dbPath: ":memory:", plugins: ["base"] },
    ]);

    const badRoot = join(dir, "bad-engine");
    writeBuiltPackage(join(badRoot, "packages/server"), "export const PluginRegistry = {};\n");
    await expect(loadRules(badRoot, packDir)).rejects.toThrow(/loadPluginPack/);
  });
});

test("readCatalog uses @innovation/card-sdk exports (implementedCardsOf, SPLAY_VISIBLE) without packages/base/cards.json", async () => {
  await withTempDir(async (dir) => {
    const root = join(dir, "innovation");
    mkdirSync(join(root, "objects/design"), { recursive: true });
    writeBuiltPackage(
      join(root, "packages/card-sdk"),
      `
      export const SPLAY_VISIBLE = {
        none: [],
        left: ["topRight", "bottomRight"],
        right: ["topLeft", "bottomLeft"],
        up: ["bottomLeft", "bottomCenter", "bottomRight"],
        aslant: ["topLeft", "bottomLeft", "bottomCenter", "bottomRight"],
      };
      export function implementedCardsOf(bundle) {
        if (!bundle.handlers || !bundle.cards) return [];
        return bundle.cards.filter((card) =>
          card.effects
            .filter((e) => e.kind !== "karma")
            .every((e) => Object.hasOwn(bundle.handlers, \`card.\${card.id}.\${e.ordinal}\`) && typeof bundle.handlers[\`card.\${card.id}.\${e.ordinal}\`] === "function"),
        );
      }
      `,
    );
    writeFileSync(
      join(root, "objects/manifest.json"),
      JSON.stringify({
        cards: {
          B001: { name: "Archery", slots: [{ slot: "topLeft", icon: "castle" }] },
          F001: { name: "Fu Xi", slots: [{ slot: "topLeft", icon: "person" }] },
        },
      }),
    );
    writeFileSync(
      join(root, "objects/design/frames-and-glyphs.json"),
      JSON.stringify({
        resource_paths: { entries: { castle: { silhouette: "M0 0" } } },
        hex_paths: { entries: { rosette: { silhouette: "M1 1" } } },
      }),
    );

    const db = new Database(join(root, "objects/catalog.sqlite"), { create: true });
    db.run("CREATE TABLE card_effects (card_id TEXT, ordinal INTEGER, kind TEXT, text TEXT)");
    db.run("CREATE TABLE special_achievements (id TEXT, name TEXT, description TEXT)");
    db.run("CREATE TABLE decrees (id TEXT, name TEXT, color TEXT)");
    db.run("INSERT INTO card_effects VALUES ('B001', 0, 'demand', 'Demand text')");
    db.run("INSERT INTO card_effects VALUES ('F001', 0, 'karma', 'Karma text')");
    db.run("INSERT INTO special_achievements VALUES ('wonder', 'Wonder', 'Splay five colors')");
    db.run("INSERT INTO decrees VALUES ('figures-war', 'War', 'red')");
    db.close();

    const plugins: Plugin[] = [
      {
        manifest: { id: "base" },
        config: { achievements: { special: ["wonder"] } },
        cards: [
          {
            id: "B001",
            age: 1,
            value: 1,
            color: "red",
            featuredIcon: "castle",
            effects: [{ ordinal: 0, kind: "demand" }],
          },
          {
            id: "B002",
            age: 1,
            value: 1,
            color: "blue",
            featuredIcon: "bulb",
            effects: [{ ordinal: 0, kind: "non_demand" }],
          },
        ],
        handlers: {
          "card.B001.0": () => {},
          "card.B002.0": "not-a-function",
        },
      },
      {
        manifest: { id: "figures" },
        cards: [
          {
            id: "F001",
            age: 1,
            value: 1,
            color: "red",
            featuredIcon: null,
            effects: [{ ordinal: 0, kind: "karma" }],
          },
        ],
        handlers: {},
      },
      {
        manifest: { id: "custom-helper" },
        cards: [],
        handlers: {},
      },
    ];

    const catalog = await readCatalog(root, plugins);
    expect(catalog.sets.base).toEqual({ available: 1, total: 2 });
    expect(catalog.sets.figures).toEqual({ available: 1, total: 1 });
    expect(catalog.sets.unseen).toEqual({ available: 0, total: 0 });
    expect(Object.keys(catalog.cards)).toEqual(["B001", "F001"]);
    expect(catalog.cards.B001.name).toBe("Archery");
    expect(catalog.cards.F001.effects).toEqual([{ kind: "karma", text: "Karma text" }]);
    expect(catalog.special.wonder).toEqual({
      name: "Wonder",
      description: "Splay five colors",
      set: "base",
    });
    expect(catalog.decrees?.["figures-war"]).toEqual({ name: "War", color: "red" });
    expect(catalog.visible).toEqual({
      none: [],
      left: ["topRight", "bottomRight"],
      right: ["topLeft", "bottomLeft"],
      up: ["bottomLeft", "bottomCenter", "bottomRight"],
      aslant: ["topLeft", "bottomLeft", "bottomCenter", "bottomRight"],
    });

    const missingManifestPlugin: Plugin = {
      manifest: { id: "base" },
      cards: [
        {
          id: "B999",
          age: 1,
          value: 1,
          color: "red",
          featuredIcon: null,
          effects: [{ ordinal: 0, kind: "non_demand" }],
        },
      ],
      handlers: { "card.B999.0": () => {} },
    };
    await expect(readCatalog(root, [missingManifestPlugin])).rejects.toThrow(/Missing card B999/);

    const badSdkRoot = join(dir, "bad-sdk");
    mkdirSync(join(badSdkRoot, "objects/design"), { recursive: true });
    writeBuiltPackage(join(badSdkRoot, "packages/card-sdk"), "export const SPLAY_VISIBLE = {};\n");
    writeFileSync(join(badSdkRoot, "objects/manifest.json"), JSON.stringify({ cards: {} }));
    writeFileSync(
      join(badSdkRoot, "objects/design/frames-and-glyphs.json"),
      JSON.stringify({ resource_paths: { entries: {} }, hex_paths: { entries: {} } }),
    );
    await expect(readCatalog(badSdkRoot, [])).rejects.toThrow(/implementedCardsOf/);

    const arraySplayRoot = join(dir, "array-splay-sdk");
    mkdirSync(join(arraySplayRoot, "objects/design"), { recursive: true });
    writeBuiltPackage(
      join(arraySplayRoot, "packages/card-sdk"),
      "export const SPLAY_VISIBLE = []; export function implementedCardsOf() { return []; }\n",
    );
    writeFileSync(join(arraySplayRoot, "objects/manifest.json"), JSON.stringify({ cards: {} }));
    writeFileSync(
      join(arraySplayRoot, "objects/design/frames-and-glyphs.json"),
      JSON.stringify({ resource_paths: { entries: {} }, hex_paths: { entries: {} } }),
    );
    await expect(readCatalog(arraySplayRoot, [])).rejects.toThrow(/SPLAY_VISIBLE/);
  });
});
