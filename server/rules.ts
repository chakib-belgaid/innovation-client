import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type { Action, Card, View } from "../src/model";

export type Plugin = {
  manifest: { id: string };
  config?: {
    ages?: { max?: number };
    achievements?: { special?: string[]; targetByPlayerCount?: Record<string, number> };
    /** Achievements an expansion adds to the base target. */
    achievementTargetDelta?: number;
  };
  cards?: {
    id: string;
    age: number;
    value: number;
    color: Card["color"];
    featuredIcon: string | null;
    effects: { ordinal: number; kind: string }[];
  }[];
  handlers?: Record<string, unknown>;
};

type PluginPack = {
  readonly plugins: readonly Plugin[];
  readonly presets?: Readonly<Record<string, unknown>>;
  readonly defaultPlugins?: readonly string[];
};

type PluginRegistryLike = {
  listPlugins(): Plugin[];
};

type RunningEngine = {
  url: string;
  stop: () => Promise<void>;
  server: {
    service: {
      getMatchState: (matchId: string, seat: string) => Promise<{ view: View; legalActions: Action[] }>;
    };
  };
};

type ServerModule = {
  loadPluginPack: (specifierOrDir: string) => Promise<PluginPack>;
  PluginRegistry: {
    fromPack: (pack: PluginPack) => PluginRegistryLike;
  };
  startHttpServer: (options: {
    port: number;
    dbPath: string;
    registry: PluginRegistryLike;
  }) => Promise<RunningEngine>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function selectExportTarget(exp: unknown): string | null {
  if (typeof exp === "string") return exp;
  if (!isRecord(exp)) return null;
  if ("." in exp) return selectExportTarget(exp["."]);
  for (const cond of ["import", "default"] as const) {
    if (cond in exp) {
      const picked = selectExportTarget(exp[cond]);
      if (picked) return picked;
    }
  }
  return null;
}

/**
 * Resolves a local package directory strictly through its `package.json`
 * `exports["."]` (or `main` when `exports` is absent). Never falls back to raw
 * `src/index.ts` paths and rejects targets escaping `dir`.
 */
export function resolvePackageEntry(dir: string): string {
  const absDir = resolve(dir);
  const pkgPath = join(absDir, "package.json");
  if (!existsSync(pkgPath)) {
    throw Error(`Package directory is missing package.json: ${dir}`);
  }
  const raw = readFileSync(pkgPath, "utf8");
  let pkg: unknown;
  try {
    pkg = JSON.parse(raw);
  } catch (cause) {
    throw Error(`Invalid package.json in package directory: ${dir}`, { cause });
  }
  if (!isRecord(pkg)) {
    throw Error(`package.json must be a JSON object: ${dir}`);
  }
  const relTarget =
    pkg.exports !== undefined
      ? selectExportTarget(pkg.exports)
      : typeof pkg.main === "string"
        ? pkg.main
        : null;
  if (!relTarget) {
    throw Error(`Package package.json must declare a "." export (import/default) or main entry: ${dir}`);
  }
  const resolved = resolve(absDir, relTarget);
  if (resolved === absDir || !resolved.startsWith(absDir + sep)) {
    throw Error(`Package export must resolve to a file inside package root: ${relTarget}`);
  }
  if (!existsSync(resolved)) {
    throw Error(`Package entry "${relTarget}" in ${dir} does not exist (run the package build first).`);
  }
  if (!statSync(resolved).isFile()) {
    throw Error(`Package entry "${relTarget}" in ${dir} must be a file, not a directory.`);
  }
  const realDir = realpathSync(absDir);
  const realResolved = realpathSync(resolved);
  if (realResolved === realDir || !realResolved.startsWith(realDir + sep)) {
    throw Error(`Package export symlink escapes package root: ${relTarget}`);
  }
  return realResolved;
}

export async function importPackage<T>(dir: string): Promise<T> {
  return (await import(pathToFileURL(resolvePackageEntry(dir)).href)) as T;
}

export function defaultPluginPack(
  root: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const configured = env.PLUGIN_PACK?.trim();
  return configured ? configured : resolve(root, "../innovation-plugins");
}

// Keep engine and plugin imports runtime-only so the web package builds independently.
export async function loadRules(root: string, packSpecifier = defaultPluginPack(root)) {
  const server = await importPackage<ServerModule>(join(root, "packages/server"));
  if (
    typeof server.loadPluginPack !== "function" ||
    typeof server.PluginRegistry?.fromPack !== "function" ||
    typeof server.startHttpServer !== "function"
  ) {
    throw Error(
      "@innovation/server export is missing loadPluginPack(), PluginRegistry.fromPack(), or startHttpServer().",
    );
  }
  const pack = await server.loadPluginPack(packSpecifier);
  const registry = server.PluginRegistry.fromPack(pack);
  return {
    plugins: registry.listPlugins(),
    start: (dbPath: string) => server.startHttpServer({ port: 0, dbPath, registry }),
  };
}
