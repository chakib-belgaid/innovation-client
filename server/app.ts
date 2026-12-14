import { Problem, type matches } from "./matches";

type Options = {
  games: ReturnType<typeof matches>;
  catalogJson: string;
  /** Served paths mapped to files on disk. */
  assets: Map<string, string>;
  cookie: string;
  /** The address friends use, when the host publishes one. */
  published?: URL | null;
};
const headers = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'self'; font-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  "Referrer-Policy": "no-referrer",
};
const encoder = new TextEncoder();

export function app({ games, catalogJson, assets, cookie, published }: Options) {
  // Requests must name this machine or the published address, which blocks DNS rebinding.
  const hosts = new Set(["localhost", "127.0.0.1", ...(published ? [published.hostname] : [])]);
  const secure = published?.protocol === "https:" ? "; Secure" : "";
  const sameSite = published?.protocol === "https:" ? "Lax" : "Strict";
  return async function fetch(req: Request, server: { timeout(req: Request, seconds: number): void }) {
    const { pathname, origin, hostname } = new URL(req.url);
    if (pathname === "/healthz" && (req.method === "GET" || req.method === "HEAD")) {
      return new Response(req.method === "HEAD" ? null : '{"ok":true}', {
        status: 200,
        headers: { ...headers, "Content-Type": "application/json" },
      });
    }
    if (!hosts.has(hostname)) return new Response(null, { status: 403 });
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
          "Set-Cookie": `${cookie}=${session}; Path=/; Max-Age=2592000; HttpOnly; SameSite=${sameSite}${secure}`,
        },
      });
    try {
      if (pathname === "/api/game" && req.method === "GET") return reply(await games.state(key));
      if (pathname === "/api/replay" && req.method === "GET") return reply(await games.replay(key));
      if (pathname === "/api/events" && req.method === "GET") {
        server.timeout(req, 0);
        return events(req, key);
      }
      const sender = req.headers.get("origin");
      if (
        req.method !== "POST" ||
        (sender !== origin && sender !== published?.origin) ||
        req.headers.get("content-type") !== "application/json"
      )
        return new Response(null, { status: 403 });
      if (pathname === "/api/new") {
        const body = await req.json().catch(() => null);
        if (
          !body ||
          typeof body !== "object" ||
          Array.isArray(body) ||
          Object.keys(body).some(
            (k) => !["extensions", "players", "friends", "name", "rules", "autoplay"].includes(k),
          )
        )
          throw new Problem("Invalid game options.", 400);
        return reply(
          await games.start(
            key,
            body.extensions,
            body.players,
            body.friends,
            body.name,
            body.rules,
            body.autoplay,
          ),
        );
      }
      if (pathname === "/api/join") {
        const body = await req.json().catch(() => null);
        return reply(await games.join(key, body?.invite, body?.name));
      }
      if (pathname === "/api/watch") {
        const body = await req.json().catch(() => null);
        return reply(await games.spectate(key, body?.watch));
      }
      if (pathname === "/api/seat") {
        const body = await req.json().catch(() => null);
        return reply(await games.fill(key, body?.seat));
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
  };

  /** Tells a browser that its table changed. It then fetches its own view, so nothing private is pushed. */
  function events(req: Request, key: string) {
    let stop = () => {};
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        const send = (text: string) => {
          try {
            stream.enqueue(encoder.encode(text));
          } catch {
            stop();
          }
        };
        const unwatch = games.watch(key, () => send("data: change\n\n"));
        const ping = setInterval(() => send(": ping\n\n"), 20000);
        stop = () => {
          clearInterval(ping);
          unwatch();
        };
        req.signal.addEventListener("abort", () => stop());
        send("retry: 3000\n\n");
      },
      cancel: () => stop(),
    });
    return new Response(body, {
      headers: { ...headers, "Content-Type": "text/event-stream", "X-Accel-Buffering": "no" },
    });
  }
}
