import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { app } from "./app";
import { loadBotChooser } from "./bot";
import { readCatalog } from "./catalog";
import { matches } from "./matches";
import {
  createPersistence,
  createPostgresBackend,
  resolveCookieName,
  resolveDatabaseUrl,
} from "./persist";
import { loadRules } from "./rules";

const root = resolve(process.env.INNOVATION_ROOT ?? "../innovation");
// Friends can only reach the table through an address the host chose to publish.
const published = process.env.PUBLIC_URL ? new URL(process.env.PUBLIC_URL) : null;
if (published && !["http:", "https:"].includes(published.protocol))
  throw Error("PUBLIC_URL must be an http or https address.");
const data = resolve(process.env.DATA_DIR ?? ".data");
mkdirSync(data, { recursive: true, mode: 0o700 });
const externalEngine = process.env.ENGINE_URL?.trim().replace(/\/+$/, "") || null;
const databaseUrl = resolveDatabaseUrl();
const debounceRaw = process.env.PERSIST_DEBOUNCE_MS?.trim();
const debounceMs = debounceRaw ? Number(debounceRaw) : 5000;
if (!Number.isInteger(debounceMs) || debounceMs < 0) {
  throw Error("PERSIST_DEBOUNCE_MS must be a non-negative integer.");
}
const persist = databaseUrl
  ? createPersistence({
      dataDir: data,
      files: externalEngine ? ["sessions.sqlite"] : ["sessions.sqlite", "engine.sqlite"],
      backend: createPostgresBackend(databaseUrl),
      debounceMs,
    })
  : null;
if (persist) {
  const restored = await persist.initAndRestore();
  console.log(
    restored.length
      ? `Restored SQLite snapshots from PostgreSQL: ${restored.join(", ")}`
      : "PostgreSQL persistence enabled (starting fresh).",
  );
}
const rules = await loadRules(root);
const catalog = await readCatalog(root, rules.plugins);
const local = externalEngine ? null : await rules.start(join(data, "engine.sqlite"));
const engineUrl = externalEngine ?? local?.url;
if (!engineUrl) throw Error("No game engine URL available.");
// The admin dashboard sees every table, so it needs a token nobody can guess.
const adminToken = process.env.ADMIN_TOKEN?.trim() || undefined;
if (adminToken && adminToken.length < 16) throw Error("ADMIN_TOKEN must be at least 16 characters.");
const bot = await loadBotChooser({ root });
console.log(
  bot.info.mode === "neural"
    ? `Neural bot enabled (base=${bot.info.baseLabel ?? (bot.info.baseModel ? "custom" : "none")}, ultimate=${bot.info.ultimateLabel ?? (bot.info.ultimateModel ? "custom" : "none")}, noopProbe=${bot.info.noopProbeActive ? "on" : "off"})`
    : `Heuristic bot active (${bot.info.reason ?? "default"})`,
);
const games = matches(engineUrl, join(data, "sessions.sqlite"), catalog, {
  publicUrl: published?.origin,
  adminToken,
  onMutate: persist ? () => persist.scheduleSnapshot() : undefined,
  onFinished: persist ? (record) => persist.recordCompletedGame(record) : undefined,
  bot,
});
const catalogJson = JSON.stringify(catalog);
const cookie = resolveCookieName();
const assets = new Map<string, string>();
assets.set("/", "index.html");
assets.set("/art/christmas-village.webp", "src/christmas.webp");
assets.set("/art/christmas-layer-mountains.webp", "src/christmas-mountains.webp");
assets.set("/art/christmas-layer-village.webp", "src/christmas-village.webp");
assets.set("/art/christmas-layer-tree.webp", "src/christmas-tree.webp");
assets.set("/art/christmas-layer-pines.webp", "src/christmas-pines.webp");
assets.set("/art/christmas-layer-moon.webp", "src/christmas-moon.webp");
assets.set("/art/christmas-layer-characters.webp", "src/christmas-characters.webp");
assets.set("/art/wonder-layer-mountains.webp", "src/wonder-mountains.webp");
assets.set("/art/wonder-layer-pagoda.webp", "src/wonder-pagoda.webp");
assets.set("/art/wonder-layer-blossom.webp", "src/wonder-blossom.webp");
assets.set("/art/wonder-layer-characters.webp", "src/wonder-characters.webp");
assets.set("/art/card-back.webp", "src/card-back.webp");
assets.set("/art/astrolabe-halo.webp", "src/astrolabe-halo.webp");
assets.set("/art/celestial-rays.webp", "src/celestial-rays.webp");
for (const name of new Bun.Glob("*.{js,css,woff2,svg}").scanSync("dist"))
  assets.set(`/${name}`, `dist/${name}`);
for (const id of [...Object.keys(catalog.cards), ...Object.keys(catalog.special)]) {
  const key = catalog.cards[id] ? "cards" : "special";
  assets.set(`/art/${id}.webp`, join(root, "objects/art", key, `${id}.webp`));
}

const server = Bun.serve({
  hostname: process.env.HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 4173),
  maxRequestBodySize: 16384,
  fetch: app({ games, catalogJson, assets, cookie, published, botMode: bot.info.mode }),
});
console.log(`Innovation is ready at ${server.url}`);
if (published) console.log(`Invite links use ${published.origin}`);
if (adminToken)
  console.log(`The admin dashboard is at ${published?.origin ?? server.url.origin}/#admin`);
let stopping: Promise<void> | null = null;
function stop() {
  if (!stopping) {
    stopping = (async () => {
      try {
        await server.stop(true);
        await games.flush();
        games.close();
        await bot.close();
        await local?.stop();
        if (persist) {
          const uploaded = await persist.flushSnapshots();
          await persist.close();
          if (uploaded) console.log("Flushed final SQLite snapshots to PostgreSQL.");
        }
      } catch (err) {
        console.error("Error during shutdown:", err instanceof Error ? err.message : String(err));
        process.exitCode = 1;
      } finally {
        process.exit();
      }
    })();
  }
  return stopping;
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
