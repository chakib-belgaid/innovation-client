import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { app } from "../server/app";
import { matches } from "../server/matches";
import {
  buildVapidAuthHeader,
  createPushService,
  decryptPushPayload,
  encryptPushPayload,
  fromBase64Url,
  generateVapidKeyPair,
  toBase64Url,
  validatePushSubscription,
} from "../server/push";
import type { Catalog, Game } from "../src/model";
import { fakeEngine } from "./fakeEngine";

async function makeReceiverKeys() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const publicRaw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const auth = Uint8Array.from(crypto.getRandomValues(new Uint8Array(16)));
  return {
    privateKey: pair.privateKey,
    publicRaw,
    auth,
    p256dh: toBase64Url(publicRaw),
    authB64: toBase64Url(auth),
  };
}

test("RFC 8291 Section 5 test vector matches byte-for-byte", async () => {
  // Official RFC 8291 Section 5 test vector ("When I grow up, I want to be a watermelon")
  const uaPublic = fromBase64Url(
    "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  );
  const auth = fromBase64Url("BTBZMqHH6r4Tts7J_aSIgg");
  const asPrivateD = fromBase64Url("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw");
  const asPublic = fromBase64Url(
    "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  );
  const salt = fromBase64Url("DGv6ra1nlYgDCS1FRnbzlw");
  const asPrivateKey = await crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      x: toBase64Url(asPublic.subarray(1, 33)),
      y: toBase64Url(asPublic.subarray(33, 65)),
      d: toBase64Url(asPrivateD),
    },
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"],
  );

  const plaintext = Uint8Array.from(
    new TextEncoder().encode("When I grow up, I want to be a watermelon"),
  );
  const encrypted = await encryptPushPayload(plaintext, toBase64Url(uaPublic), toBase64Url(auth), {
    salt,
    senderPrivateKey: asPrivateKey,
    senderPublicRaw: asPublic,
  });

  // Official RFC 8291 Section 5 base64url-encoded aes128gcm HTTP body (144 bytes).
  const expectedBase64Url =
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml" +
    "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT" +
    "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN";
  expect(toBase64Url(encrypted)).toBe(expectedBase64Url);
});

test("encryptPushPayload and decryptPushPayload round-trip JSON payloads", async () => {
  const receiver = await makeReceiverKeys();
  const payload = JSON.stringify({
    title: "Your turn — Innovation",
    body: "Mia melded Writing · Turn 3 · 2 actions",
    tag: "innovation-turn-m1",
  });
  const ciphertext = await encryptPushPayload(
    Uint8Array.from(new TextEncoder().encode(payload)),
    receiver.p256dh,
    receiver.authB64,
  );
  const decrypted = await decryptPushPayload(
    ciphertext,
    receiver.privateKey,
    receiver.publicRaw,
    receiver.auth,
  );
  expect(new TextDecoder().decode(decrypted)).toBe(payload);
});

test("buildVapidAuthHeader signs an ES256 JWT verifiable with the VAPID public key", async () => {
  const pair = await generateVapidKeyPair();
  const keys = { ...pair, subject: "https://table.example" };
  const header = await buildVapidAuthHeader(
    "https://fcm.googleapis.com/fcm/send/abc123",
    keys,
    1_700_000_000,
  );
  const match = /^vapid t=([^,]+), k=([A-Za-z0-9_-]+)$/.exec(header);
  expect(match).not.toBeNull();
  const jwt = match?.[1] ?? "";
  expect(match?.[2]).toBe(keys.publicKey);

  const [h, p, s] = jwt.split(".");
  expect(JSON.parse(Buffer.from(h, "base64url").toString("utf8"))).toEqual({
    typ: "JWT",
    alg: "ES256",
  });
  expect(JSON.parse(Buffer.from(p, "base64url").toString("utf8"))).toEqual({
    aud: "https://fcm.googleapis.com",
    exp: 1_700_000_000 + 12 * 3600,
    sub: "https://table.example",
  });

  const pubKey = await crypto.subtle.importKey(
    "raw",
    fromBase64Url(keys.publicKey),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  const verified = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    pubKey,
    fromBase64Url(s),
    new TextEncoder().encode(`${h}.${p}`),
  );
  expect(verified).toBe(true);
});

test("validatePushSubscription blocks SSRF/insecure endpoints and malformed keys", async () => {
  const receiver = await makeReceiverKeys();
  const goodKeys = { p256dh: receiver.p256dh, auth: receiver.authB64 };

  const ok = await validatePushSubscription({
    endpoint: "https://fcm.googleapis.com/fcm/send/token-1",
    keys: goodKeys,
  });
  expect(ok.endpoint).toBe("https://fcm.googleapis.com/fcm/send/token-1");

  const blocked = [
    "http://fcm.googleapis.com/fcm/send/token-1",
    "https://localhost/push",
    "https://127.0.0.1/push",
    "https://10.0.0.5/push",
    "https://192.168.1.2/push",
    "https://169.254.169.254/latest/meta-data",
    "https://postgres/push",
    "https://user:pass@fcm.googleapis.com/push",
  ];
  for (const endpoint of blocked) {
    await expect(validatePushSubscription({ endpoint, keys: goodKeys })).rejects.toThrow();
  }
  await expect(
    validatePushSubscription({
      endpoint: "https://fcm.googleapis.com/fcm/send/token-2",
      keys: { p256dh: "short", auth: receiver.authB64 },
    }),
  ).rejects.toThrow();
  await expect(
    validatePushSubscription({
      endpoint: "https://fcm.googleapis.com/fcm/send/token-2",
      keys: { p256dh: receiver.p256dh, auth: "short" },
    }),
  ).rejects.toThrow();
});

test("VAPID keys persist across SQLite reloads and env vars override when set", async () => {
  const dir = mkdtempSync(join(tmpdir(), "innovation-push-"));
  const dbPath = join(dir, "sessions.sqlite");
  try {
    let mutations = 0;
    const db1 = new Database(dbPath, { create: true });
    const svc1 = createPushService(db1, { env: {}, onMutate: () => mutations++ });
    const cfg1 = await svc1.config("owner-a");
    expect(cfg1.supported).toBe(true);
    expect(cfg1.publicKey).toBeTruthy();
    expect(mutations).toBe(1);
    db1.close();

    const db2 = new Database(dbPath, { create: true });
    const svc2 = createPushService(db2, { env: {} });
    const cfg2 = await svc2.config("owner-a");
    expect(cfg2.publicKey).toBe(cfg1.publicKey);
    db2.close();

    const envKeys = await generateVapidKeyPair();
    const db3 = new Database(dbPath, { create: true });
    const svc3 = createPushService(db3, {
      env: { VAPID_PUBLIC_KEY: envKeys.publicKey, VAPID_PRIVATE_KEY: envKeys.privateKey },
    });
    const cfg3 = await svc3.config("owner-a");
    expect(cfg3.publicKey).toBe(envKeys.publicKey);
    db3.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("multiplayer join and turn transition deliver encrypted Web Push notifications and prune 410 endpoints", async () => {
  const engine = fakeEngine();
  const published = new URL("https://table.example");
  const catalog = {
    cards: {},
    visible: {},
    sets: { base: { available: 105, total: 105 } },
  } as unknown as Catalog;
  const delivered: Array<{ url: string; headers: Headers; body: Uint8Array<ArrayBuffer> }> = [];
  let nextPushStatus = 201;

  const games = matches(engine.url, ":memory:", catalog, {
    publicUrl: published.origin,
    push: {
      env: {},
      transport: async (url, init) => {
        const body =
          init.body instanceof Uint8Array
            ? Uint8Array.from(init.body)
            : new Uint8Array(await new Response(init.body).arrayBuffer());
        delivered.push({ url, headers: new Headers(init.headers), body });
        return new Response(null, { status: nextPushStatus });
      },
    },
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app({ games, catalogJson: "{}", assets: new Map(), cookie: "test", published }),
  });

  try {
    const manifestRes = await fetch(`${server.url.origin}/manifest.webmanifest`);
    expect(manifestRes.status).toBe(200);
    expect(manifestRes.headers.get("content-type")).toContain("application/manifest+json");
    const manifest = (await manifestRes.json()) as { display: string; start_url: string };
    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("/");

    const makeClient = () => {
      let cookie = "";
      return async (route: string, body?: unknown) => {
        const res = await fetch(`${server.url.origin}/api/${route}`, {
          method: body !== undefined ? "POST" : "GET",
          headers: {
            Cookie: cookie,
            Origin: server.url.origin,
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
        return res;
      };
    };

    const host = makeClient();
    const guest = makeClient();
    const hostKeys = await makeReceiverKeys();
    const guestKeys = await makeReceiverKeys();

    // Host checks config and subscribes
    const cfgBefore = (await (await host("push/config")).json()) as {
      supported: boolean;
      publicKey: string;
      subscribed: boolean;
    };
    expect(cfgBefore.supported).toBe(true);
    expect(cfgBefore.subscribed).toBe(false);
    expect(cfgBefore.publicKey.length).toBeGreaterThan(80);

    const subHost = await host("push/subscribe", {
      endpoint: "https://fcm.googleapis.com/fcm/send/host-device",
      keys: { p256dh: hostKeys.p256dh, auth: hostKeys.authB64 },
    });
    expect(subHost.status).toBe(200);
    expect(((await (await host("push/config")).json()) as { subscribed: boolean }).subscribed).toBe(
      true,
    );

    // Invalid endpoint rejected with 400
    const badSub = await guest("push/subscribe", {
      endpoint: "http://127.0.0.1/bad",
      keys: { p256dh: guestKeys.p256dh, auth: guestKeys.authB64 },
    });
    expect(badSub.status).toBe(400);

    // Guest subscribes cleanly
    expect(
      (
        await guest("push/subscribe", {
          endpoint: "https://fcm.googleapis.com/fcm/send/guest-device",
          keys: { p256dh: guestKeys.p256dh, auth: guestKeys.authB64 },
        })
      ).status,
    ).toBe(200);

    // Host starts 2-player friend game, Guest joins -> Host receives "Friend joined" push
    const created = (await (
      await host("new", { extensions: [], friends: 1, name: "Chakib" })
    ).json()) as Game;
    const invite = (created.invites?.bot ?? "").split("#join=")[1];
    expect((await guest("join", { invite, name: "Mia" })).status).toBe(200);
    await games.flush();

    expect(delivered.length).toBe(1);
    expect(delivered[0].url).toBe("https://fcm.googleapis.com/fcm/send/host-device");
    expect(delivered[0].headers.get("content-encoding")).toBe("aes128gcm");
    expect(delivered[0].headers.get("authorization")).toMatch(/^vapid t=.+, k=/);
    const joinPlain = JSON.parse(
      new TextDecoder().decode(
        await decryptPushPayload(
          delivered[0].body,
          hostKeys.privateKey,
          hostKeys.publicRaw,
          hostKeys.auth,
        ),
      ),
    ) as { title: string; body: string };
    expect(joinPlain.title).toBe("Friend joined — Innovation");
    expect(joinPlain.body).toBe("Mia joined your table.");

    // Both finish opening meld, then Host moves -> Guest receives "Your turn" push
    const hostGame = (await (await host("game")).json()) as Game;
    const guestGame = (await (await guest("game")).json()) as Game;
    if (hostGame.view.store.turn.phase === "setup") {
      await host("move", { matchId: hostGame.view.matchId, seq: hostGame.streamSeq, index: 0 });
      await guest("move", { matchId: guestGame.view.matchId, seq: guestGame.streamSeq, index: 0 });
      await games.flush();
    }
    const activeHost = (await (await host("game")).json()) as Game;
    if (activeHost.legalActions.length > 0) {
      delivered.length = 0;
      const moved = await host("move", {
        matchId: activeHost.view.matchId,
        seq: activeHost.streamSeq,
        index: 0,
      });
      expect(moved.status).toBe(200);
      await games.flush();
      const guestPush = delivered.find(
        (d) => d.url === "https://fcm.googleapis.com/fcm/send/guest-device",
      );
      expect(guestPush).toBeDefined();
      if (guestPush) {
        const turnPlain = JSON.parse(
          new TextDecoder().decode(
            await decryptPushPayload(
              guestPush.body,
              guestKeys.privateKey,
              guestKeys.publicRaw,
              guestKeys.auth,
            ),
          ),
        ) as { title: string; body: string; tag: string };
        expect(turnPlain.title).toBe("Your turn — Innovation");
        expect(turnPlain.tag).toBe(`innovation-turn-${activeHost.view.matchId}`);
      }
    }

    // 410 Gone prunes expired subscription automatically
    nextPushStatus = 410;
    const guestTurn = (await (await guest("game")).json()) as Game;
    if (guestTurn.legalActions.length > 0) {
      await guest("move", {
        matchId: guestTurn.view.matchId,
        seq: guestTurn.streamSeq,
        index: 0,
      });
      await games.flush();
      const hostCfgAfter = (await (await host("push/config")).json()) as { subscribed: boolean };
      expect(hostCfgAfter.subscribed).toBe(false);
    }

    // Explicit unsubscribe removes remaining subscription
    const unsub = await guest("push/unsubscribe", {
      endpoint: "https://fcm.googleapis.com/fcm/send/guest-device",
    });
    expect(unsub.status).toBe(200);
    expect(((await unsub.json()) as { subscribed: boolean }).subscribed).toBe(false);
  } finally {
    await games.flush();
    server.stop(true);
    games.close();
    engine.stop();
  }
});

afterAll(() => {
  /* All test servers cleaned up in try/finally. */
});
