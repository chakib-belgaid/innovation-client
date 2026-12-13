import { afterAll, expect, test } from "bun:test";
import { app } from "../server/app";
import { matches } from "../server/matches";
import type { Catalog, Game } from "../src/model";
import { fakeEngine } from "./fakeEngine";

const engine = fakeEngine();
const published = new URL("https://table.example");
const catalog = { cards: {}, visible: {} } as unknown as Catalog;
const games = matches(engine.url, ":memory:", catalog, { publicUrl: published.origin });
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: app({ games, catalogJson: "{}", assets: new Map(), cookie: "test", published }),
});
afterAll(() => {
  server.stop(true);
  games.close();
  engine.stop();
});

/** A browser with its own cookie jar, optionally reaching the table through the published address. */
function browser(origin = server.url.origin, host?: string) {
  let cookie = "";
  return async (route: string, body?: unknown) => {
    const response = await fetch(`${server.url.origin}/api/${route}`, {
      method: body ? "POST" : "GET",
      headers: {
        Cookie: cookie,
        Origin: origin,
        ...(host ? { Host: host } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    cookie = response.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    return response;
  };
}

test("only this machine and the published address are served", async () => {
  expect((await browser(undefined, "evil.example")("game")).status).toBe(403);
  expect((await browser(undefined, "table.example")("game")).status).toBe(200);
  expect((await browser("https://evil.example")("new", { extensions: [] })).status).toBe(403);
});

test("a friend joins through the published address and hears the host move", async () => {
  const host = browser();
  const created = (await (
    await host("new", { extensions: [], friends: 1, name: "Chakib" })
  ).json()) as Game;
  const link = created.invites?.bot ?? "";
  expect(link.startsWith("https://table.example/#join=")).toBe(true);

  const guest = browser(published.origin, published.hostname);
  const joined = await guest("join", { invite: link.split("#join=")[1], name: "Mia" });
  expect(joined.status).toBe(200);
  expect(((await joined.json()) as Game).players?.you?.name).toBe("Chakib");
  expect((await guest("join", { invite: "x", name: "Mia" })).status).toBe(400);

  const stream = await guest("events");
  expect(stream.headers.get("content-type")).toBe("text/event-stream");
  const reader = (stream.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  expect(decoder.decode((await reader.read()).value)).toContain("retry:");
  const moved = await host("move", { matchId: created.view.matchId, seq: created.streamSeq, index: 0 });
  expect(moved.status).toBe(200);
  expect(decoder.decode((await reader.read()).value)).toBe("data: change\n\n");
  await reader.cancel();
});
