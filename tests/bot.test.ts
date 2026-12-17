import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { app } from "../server/app";
import { loadBotChooser } from "../server/bot";
import { matches } from "../server/matches";
import type { Catalog } from "../src/model";
import { fakeEngine } from "./fakeEngine";

const INNOBOT_DIR = resolve(import.meta.dir, "../../innobot");
const HAS_INNOBOT_MODELS =
  existsSync(resolve(INNOBOT_DIR, "src/adapter.ts")) &&
  (existsSync(resolve(INNOBOT_DIR, "models/v3-base/model.onnx")) ||
    existsSync(resolve(INNOBOT_DIR, "models/v1-base/model.onnx"))) &&
  (existsSync(resolve(INNOBOT_DIR, "models/v3-ultimate/model.onnx")) ||
    existsSync(resolve(INNOBOT_DIR, "models/v2-ultimate/model.onnx")));

describe("Bot loader & /healthz mode", () => {
  test("falls back cleanly to heuristic when disabled or missing", async () => {
    const disabled = await loadBotChooser({ innobotDir: INNOBOT_DIR, enabled: false });
    expect(disabled.info.mode).toBe("heuristic");
    expect(disabled.info.reason).toContain("INNOBOT_ENABLED=0");
    await disabled.close();

    const missing = await loadBotChooser({ innobotDir: "/nonexistent/innobot-path" });
    expect(missing.info.mode).toBe("heuristic");
    expect(missing.info.reason).toContain("adapter not found");
    await missing.close();
  });

  test("reports bot mode on /healthz", async () => {
    const engine = fakeEngine();
    const catalog = { cards: {}, visible: {} } as unknown as Catalog;
    const games = matches(engine.url, ":memory:", catalog);
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: app({ games, catalogJson: "{}", assets: new Map(), cookie: "test", botMode: "neural" }),
    });
    try {
      const res = await fetch(`${server.url.origin}/healthz`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, bot: "neural" });
    } finally {
      server.stop(true);
      games.close();
      engine.stop();
    }
  });

  test.skipIf(!HAS_INNOBOT_MODELS)(
    "loads neural v3-base + v3-ultimate adapter with leak-safe noop prober from sibling innobot",
    async () => {
      const bot = await loadBotChooser({
        root: resolve(import.meta.dir, "../../innovation"),
        innobotDir: INNOBOT_DIR,
      });
      try {
        expect(bot.info.mode).toBe("neural");
        expect(bot.info.baseModel).toMatch(/v[13]-base\/model\.onnx$/);
        expect(bot.info.ultimateModel).toMatch(/v[23]-ultimate\/model\.onnx$/);
        expect(bot.info.noopProbeActive).toBe(true);
      } finally {
        await bot.close();
      }
    },
  );
});
