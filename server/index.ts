import { mkdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { loadRules } from "./rules";
import { readCatalog } from "./catalog";
import { matches, Problem } from "./matches";

const root = resolve(process.env.INNOVATION_ROOT ?? "../innovation");
const data = resolve(process.env.DATA_DIR ?? ".data");
mkdirSync(data, { recursive: true, mode: 0o700 });
const rules = await loadRules(root);
const catalog = await readCatalog(root, rules.plugins);
const local = process.env.ENGINE_URL ? null : await rules.start(join(data, "engine.sqlite"));
const games = matches(
  process.env.ENGINE_URL?.replace(/\/$/, "") ?? local.url,
  join(data, "sessions.sqlite"),
  catalog,
);
const catalogJson = JSON.stringify(catalog);
const cookie = `innovation_${process.env.PORT ?? "4173"}`;
const headers = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'self'; font-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
};
const assets = new Map<string, string>();
assets.set("/", "index.html");
for (const name of new Bun.Glob("*.{js,css,woff2,svg}").scanSync("dist"))
  assets.set(`/${name}`, `dist/${name}`);
for (const id of [...Object.keys(catalog.cards), ...Object.keys(catalog.special)]) {
  const key = catalog.cards[id] ? "cards" : "special";
  assets.set(`/art/${id}.webp`, join(root, "objects/art", key, `${id}.webp`));
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.PORT ?? 4173),
  maxRequestBodySize: 16384,
  async fetch(req) {
    const { pathname, origin } = new URL(req.url);
    if (!["localhost", "127.0.0.1"].includes(new URL(req.url).hostname))
      return new Response(null, { status: 403 });
    const asset = assets.get(pathname);
    if (asset)
      return new Response(Bun.file(asset), {
        headers: {
          ...headers,
          "Cache-Control": pathname.endsWith(".webp") ? "private, max-age=86400" : "no-cache",
        },
      });
    if (pathname === "/api/catalog")
      return new Response(catalogJson, { headers: { ...headers, "Content-Type": "application/json" } });
    const cookies = new Bun.CookieMap(req.headers.get("cookie") ?? "");
    const id = cookies.get(cookie);
    const session =
      id && /^[a-f0-9]{64}$/.test(id)
        ? id
        : Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
    const key = Bun.SHA256.hash(session, "hex");
    const reply = (value: unknown, status = 200) =>
      Response.json(value, {
        status,
        headers: {
          ...headers,
          "Set-Cookie": `${cookie}=${session}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Strict`,
        },
      });
    try {
      if (pathname === "/api/game" && req.method === "GET") return reply(await games.state(key));
      if (
        req.method !== "POST" ||
        req.headers.get("origin") !== origin ||
        req.headers.get("content-type") !== "application/json"
      )
        return new Response(null, { status: 403 });
      if (pathname === "/api/new") {
        const body = await req.json().catch(() => null);
        if (
          !body ||
          typeof body !== "object" ||
          Array.isArray(body) ||
          Object.keys(body).some((k) => k !== "extensions" && k !== "players")
        )
          throw new Problem("Invalid game options.", 400);
        return reply(await games.start(key, body.extensions, body.players));
      }
      if (pathname === "/api/move") return reply(await games.move(key, await req.json()));
      return new Response(null, { status: 404 });
    } catch (error) {
      if (error instanceof Problem) return reply({ message: error.message }, error.status);
      console.error(error instanceof Error ? error.message : "Unexpected request error");
      return reply(
        { message: "Unable to reach the game engine. Check the connection and try again." },
        502,
      );
    }
  },
});
console.log(`Innovation is ready at ${server.url}`);
async function stop() {
  await server.stop(true);
  games.close();
  await local?.stop();
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
