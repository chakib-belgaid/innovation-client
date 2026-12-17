import type { Database } from "bun:sqlite";

export interface PushSubscriptionInput {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface PushPayload {
  title: string;
  body: string;
  tag?: string;
  url?: string;
  matchId?: string;
}

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface PushConfigResponse {
  supported: boolean;
  publicKey: string | null;
  subscribed: boolean;
}

export interface PushServiceOptions {
  publicUrl?: string;
  env?: Readonly<Record<string, string | undefined>>;
  onMutate?: () => void;
  /** Override HTTP delivery for tests. */
  transport?: (url: string, init: RequestInit) => Promise<Response>;
  /** Override endpoint validation for local mock push services in tests. */
  allowInsecureEndpoints?: boolean;
}

export interface PushService {
  config(ownerKey: string): Promise<PushConfigResponse>;
  subscribe(ownerKey: string, input: unknown): Promise<{ subscribed: true }>;
  unsubscribe(ownerKey: string, endpoint?: unknown): { subscribed: boolean };
  notifyOwner(ownerKey: string, payload: PushPayload, topic?: string): Promise<void>;
  flush(): Promise<void>;
}

const encoder = new TextEncoder();
const MAX_SUBSCRIPTIONS_PER_OWNER = 5;
const RECORD_SIZE = 4096;
const VAPID_EXPIRY_SECONDS = 12 * 60 * 60;
const PUSH_TTL_SECONDS = "86400";
const PUSH_TIMEOUT_MS = 8000;

export function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const trimmed = value.trim();
  if (!trimmed || !/^[A-Za-z0-9_-]+={0,2}$/.test(trimmed)) {
    throw Error("Invalid base64url value.");
  }
  return Uint8Array.from(Buffer.from(trimmed, "base64url"));
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function hmacSha256(keyBytes: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const sig = await crypto.subtle.sign("HMAC", key, data);
  return new Uint8Array(sig);
}

/** Generates a P-256 VAPID keypair in standard base64url raw formats (65B pub, 32B priv). */
export async function generateVapidKeyPair(): Promise<{ publicKey: string; privateKey: string }> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  if (!jwk.d) throw Error("Failed to export VAPID private key.");
  return {
    publicKey: toBase64Url(rawPub),
    privateKey: jwk.d,
  };
}

function vapidJwk(publicKey: string, privateKey: string): JsonWebKey {
  const pub = fromBase64Url(publicKey);
  const priv = fromBase64Url(privateKey);
  if (pub.byteLength !== 65 || pub[0] !== 0x04) {
    throw Error("VAPID public key must be a 65-byte uncompressed P-256 point.");
  }
  if (priv.byteLength !== 32) {
    throw Error("VAPID private key must be a 32-byte P-256 scalar.");
  }
  return {
    kty: "EC",
    crv: "P-256",
    x: toBase64Url(pub.subarray(1, 33)),
    y: toBase64Url(pub.subarray(33, 65)),
    d: toBase64Url(priv),
  };
}

/** Builds an RFC 8292 `Authorization: vapid t=..., k=...` header signed with ES256. */
export async function buildVapidAuthHeader(
  endpoint: string,
  keys: VapidKeys,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<string> {
  const aud = new URL(endpoint).origin;
  const header = toBase64Url(encoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payload = toBase64Url(
    encoder.encode(
      JSON.stringify({
        aud,
        exp: nowSeconds + VAPID_EXPIRY_SECONDS,
        sub: keys.subject,
      }),
    ),
  );
  const signingInput = `${header}.${payload}`;
  const key = await crypto.subtle.importKey(
    "jwk",
    vapidJwk(keys.publicKey, keys.privateKey),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  // Web Crypto ECDSA produces raw IEEE P1363 (r || s, 64 bytes), matching JWS ES256.
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, encoder.encode(signingInput)),
  );
  return `vapid t=${signingInput}.${toBase64Url(sig)}, k=${keys.publicKey}`;
}

export interface EncryptOverrides {
  salt?: Uint8Array<ArrayBuffer>;
  senderPrivateKey?: CryptoKey;
  senderPublicRaw?: Uint8Array<ArrayBuffer>;
}

/** Encrypts a Web Push payload according to RFC 8291 (`Content-Encoding: aes128gcm`). */
export async function encryptPushPayload(
  plaintext: Uint8Array<ArrayBuffer>,
  p256dhBase64Url: string,
  authBase64Url: string,
  overrides?: EncryptOverrides,
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublic = fromBase64Url(p256dhBase64Url);
  const authSecret = fromBase64Url(authBase64Url);
  if (uaPublic.byteLength !== 65 || uaPublic[0] !== 0x04) {
    throw Error("Subscription p256dh must be a 65-byte uncompressed P-256 public key.");
  }
  if (authSecret.byteLength !== 16) {
    throw Error("Subscription auth must be 16 bytes.");
  }

  const uaPublicKey = await crypto.subtle.importKey(
    "raw",
    uaPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );

  let asPrivate: CryptoKey;
  let asPublic: Uint8Array<ArrayBuffer>;
  if (overrides?.senderPrivateKey && overrides?.senderPublicRaw) {
    asPrivate = overrides.senderPrivateKey;
    asPublic = overrides.senderPublicRaw;
  } else {
    const ephemeral = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ])) as CryptoKeyPair;
    asPrivate = ephemeral.privateKey;
    asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", ephemeral.publicKey));
  }

  const salt = overrides?.salt ?? Uint8Array.from(crypto.getRandomValues(new Uint8Array(16)));
  if (salt.byteLength !== 16) throw Error("Salt must be 16 bytes.");

  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: uaPublicKey }, asPrivate, 256),
  );

  // RFC 8291 §3.3: IKM = HKDF(salt=auth_secret, ikm=ecdh_secret, info="WebPush: info\0" || ua_pub || as_pub, L=32)
  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const keyInfo = concatBytes(encoder.encode("WebPush: info\0"), uaPublic, asPublic);
  const ikm = await hmacSha256(prkKey, concatBytes(keyInfo, new Uint8Array([1])));

  // RFC 8188 §2.2 / RFC 8291 §3.4: CEK (16B) and NONCE (12B)
  const prk = await hmacSha256(salt, ikm);
  const cek = (
    await hmacSha256(
      prk,
      concatBytes(encoder.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])),
    )
  ).subarray(0, 16);
  const nonce = (
    await hmacSha256(prk, concatBytes(encoder.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))
  ).subarray(0, 12);

  const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const padded = concatBytes(plaintext, new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, padded),
  );

  const header = new Uint8Array(16 + 4 + 1 + asPublic.byteLength);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE, false);
  header[20] = asPublic.byteLength;
  header.set(asPublic, 21);

  return concatBytes(header, ciphertext);
}

/** Decrypts an RFC 8291 `aes128gcm` body (used in tests to verify end-to-end encryption). */
export async function decryptPushPayload(
  body: Uint8Array<ArrayBuffer>,
  uaPrivateKey: CryptoKey,
  uaPublicRaw: Uint8Array<ArrayBuffer>,
  authSecret: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  if (body.byteLength < 22) throw Error("Encrypted push body is too short.");
  const salt = Uint8Array.from(body.subarray(0, 16));
  const idlen = body[20];
  if (idlen !== 65 || body.byteLength < 21 + idlen + 17) {
    throw Error("Invalid aes128gcm header.");
  }
  const asPublic = Uint8Array.from(body.subarray(21, 21 + idlen));
  const ciphertext = Uint8Array.from(body.subarray(21 + idlen));

  const asPublicKey = await crypto.subtle.importKey(
    "raw",
    asPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: asPublicKey }, uaPrivateKey, 256),
  );
  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const keyInfo = concatBytes(encoder.encode("WebPush: info\0"), uaPublicRaw, asPublic);
  const ikm = await hmacSha256(prkKey, concatBytes(keyInfo, new Uint8Array([1])));

  const prk = await hmacSha256(salt, ikm);
  const cek = (
    await hmacSha256(
      prk,
      concatBytes(encoder.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])),
    )
  ).subarray(0, 16);
  const nonce = (
    await hmacSha256(prk, concatBytes(encoder.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))
  ).subarray(0, 12);

  const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["decrypt"]);
  const padded = new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, aesKey, ciphertext),
  );
  let end = padded.byteLength - 1;
  while (end >= 0 && padded[end] === 0) end--;
  if (end < 0 || padded[end] !== 0x02) throw Error("Invalid aes128gcm record delimiter.");
  return Uint8Array.from(padded.subarray(0, end));
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.includes(":")
  ) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  // Reject bare single-label hostnames (e.g. Docker internal service names like "postgres" or "engine").
  if (!host.includes(".")) return true;
  return false;
}

/** Validates a browser PushSubscription payload and blocks SSRF-unsafe endpoints. */
export async function validatePushSubscription(
  input: unknown,
  allowInsecureEndpoints = false,
): Promise<PushSubscriptionInput> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw Error("Invalid push subscription.");
  }
  const raw = input as Record<string, unknown>;
  const endpoint = typeof raw.endpoint === "string" ? raw.endpoint.trim() : "";
  if (!endpoint || endpoint.length > 2048) {
    throw Error("Invalid push endpoint.");
  }
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw Error("Invalid push endpoint URL.");
  }
  if (url.username || url.password) {
    throw Error("Push endpoint must not include credentials.");
  }
  if (!allowInsecureEndpoints) {
    if (url.protocol !== "https:") {
      throw Error("Push endpoint must use HTTPS.");
    }
    if (isPrivateOrLoopbackHost(url.hostname)) {
      throw Error("Push endpoint must target a public push service.");
    }
  } else if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw Error("Push endpoint must use HTTP or HTTPS.");
  }

  const keys = raw.keys;
  if (!keys || typeof keys !== "object" || Array.isArray(keys)) {
    throw Error("Push subscription keys are required.");
  }
  const rawKeys = keys as Record<string, unknown>;
  const p256dh = typeof rawKeys.p256dh === "string" ? rawKeys.p256dh.trim() : "";
  const auth = typeof rawKeys.auth === "string" ? rawKeys.auth.trim() : "";
  let pubBytes: Uint8Array<ArrayBuffer>;
  let authBytes: Uint8Array<ArrayBuffer>;
  try {
    pubBytes = fromBase64Url(p256dh);
    authBytes = fromBase64Url(auth);
  } catch {
    throw Error("Push subscription keys must be base64url encoded.");
  }
  if (pubBytes.byteLength !== 65 || pubBytes[0] !== 0x04) {
    throw Error("Push subscription p256dh key is invalid.");
  }
  if (authBytes.byteLength !== 16) {
    throw Error("Push subscription auth secret is invalid.");
  }
  // Verify that p256dh is a valid point on the P-256 curve.
  try {
    await crypto.subtle.importKey("raw", pubBytes, { name: "ECDH", namedCurve: "P-256" }, false, []);
  } catch {
    throw Error("Push subscription p256dh key is not a valid P-256 point.");
  }

  return {
    endpoint: url.toString(),
    keys: {
      p256dh: toBase64Url(pubBytes),
      auth: toBase64Url(authBytes),
    },
  };
}

function resolveVapidSubject(
  env: Readonly<Record<string, string | undefined>>,
  publicUrl?: string,
): string {
  const configured = env.VAPID_SUBJECT?.trim();
  if (configured && (configured.startsWith("mailto:") || configured.startsWith("https://"))) {
    return configured;
  }
  if (publicUrl) {
    try {
      const parsed = new URL(publicUrl);
      if (parsed.protocol === "https:") return parsed.origin;
    } catch {
      /* Fall back below. */
    }
  }
  return "mailto:notifications@innovation.local";
}

function sanitizeTopic(topic?: string): string | undefined {
  if (!topic) return undefined;
  const cleaned = topic.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32);
  return cleaned || undefined;
}

interface StoredConfigRow {
  publicKey: string;
  privateKey: string;
}

interface StoredSubRow {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * SQLite-backed Web Push manager.
 *
 * Uses explicit VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY env vars when provided, or automatically
 * generates and persists a P-256 VAPID keypair inside `sessions.sqlite` (which syncs to
 * PostgreSQL snapshots on Render) so push notifications work out of the box across restarts.
 */
export function createPushService(db: Database, options: PushServiceOptions = {}): PushService {
  const env = options.env ?? process.env;
  const transport = options.transport ?? ((url: string, init: RequestInit) => fetch(url, init));
  const subject = resolveVapidSubject(env, options.publicUrl);

  db.run(
    "CREATE TABLE IF NOT EXISTS push_config (id INTEGER PRIMARY KEY CHECK (id = 1), publicKey TEXT NOT NULL, privateKey TEXT NOT NULL, createdAt INTEGER NOT NULL)",
  );
  db.run(
    "CREATE TABLE IF NOT EXISTS push_subscriptions (endpoint TEXT PRIMARY KEY, ownerKey TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL)",
  );
  db.run("CREATE INDEX IF NOT EXISTS idx_push_subscriptions_owner ON push_subscriptions (ownerKey)");

  const getStoredConfig = db.query<StoredConfigRow, []>(
    "SELECT publicKey, privateKey FROM push_config WHERE id = 1",
  );
  const subsForOwner = db.query<StoredSubRow, [string]>(
    "SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE ownerKey = ? ORDER BY updatedAt DESC",
  );
  const countForOwner = db.query<{ n: number }, [string]>(
    "SELECT COUNT(*) AS n FROM push_subscriptions WHERE ownerKey = ?",
  );

  let keysPromise: Promise<VapidKeys> | null = null;
  const inflight = new Set<Promise<void>>();

  async function ensureKeys(): Promise<VapidKeys> {
    if (keysPromise) return keysPromise;
    keysPromise = (async () => {
      const envPub = env.VAPID_PUBLIC_KEY?.trim();
      const envPriv = env.VAPID_PRIVATE_KEY?.trim();
      if (envPub && envPriv) {
        // Validate format eagerly so misconfigured env vars fail loudly.
        vapidJwk(envPub, envPriv);
        return { publicKey: envPub, privateKey: envPriv, subject };
      }
      const existing = getStoredConfig.get();
      if (existing) {
        vapidJwk(existing.publicKey, existing.privateKey);
        return { publicKey: existing.publicKey, privateKey: existing.privateKey, subject };
      }
      const generated = await generateVapidKeyPair();
      const res = db.run(
        "INSERT OR IGNORE INTO push_config (id, publicKey, privateKey, createdAt) VALUES (1, ?, ?, ?)",
        [generated.publicKey, generated.privateKey, Date.now()],
      );
      if (res.changes > 0) options.onMutate?.();
      const persisted = getStoredConfig.get() ?? generated;
      return { publicKey: persisted.publicKey, privateKey: persisted.privateKey, subject };
    })();
    keysPromise.catch(() => {
      keysPromise = null;
    });
    return keysPromise;
  }

  async function config(ownerKey: string): Promise<PushConfigResponse> {
    const keys = await ensureKeys();
    const subscribed = (countForOwner.get(ownerKey)?.n ?? 0) > 0;
    return {
      supported: true,
      publicKey: keys.publicKey,
      subscribed,
    };
  }

  async function subscribe(ownerKey: string, input: unknown): Promise<{ subscribed: true }> {
    const valid = await validatePushSubscription(input, options.allowInsecureEndpoints);
    await ensureKeys();
    const now = Date.now();
    db.transaction(() => {
      db.run(
        `INSERT INTO push_subscriptions (endpoint, ownerKey, p256dh, auth, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET
           ownerKey = excluded.ownerKey,
           p256dh = excluded.p256dh,
           auth = excluded.auth,
           updatedAt = excluded.updatedAt`,
        [valid.endpoint, ownerKey, valid.keys.p256dh, valid.keys.auth, now, now],
      );
      db.run(
        `DELETE FROM push_subscriptions
         WHERE ownerKey = ?
           AND endpoint NOT IN (
             SELECT endpoint FROM push_subscriptions
             WHERE ownerKey = ?
             ORDER BY updatedAt DESC
             LIMIT ?
           )`,
        [ownerKey, ownerKey, MAX_SUBSCRIPTIONS_PER_OWNER],
      );
    })();
    options.onMutate?.();
    return { subscribed: true };
  }

  function unsubscribe(ownerKey: string, endpoint?: unknown): { subscribed: boolean } {
    const target = typeof endpoint === "string" ? endpoint.trim() : "";
    const result = target
      ? db.run("DELETE FROM push_subscriptions WHERE ownerKey = ? AND endpoint = ?", [ownerKey, target])
      : db.run("DELETE FROM push_subscriptions WHERE ownerKey = ?", [ownerKey]);
    if (result.changes > 0) options.onMutate?.();
    return { subscribed: (countForOwner.get(ownerKey)?.n ?? 0) > 0 };
  }

  async function sendOne(
    sub: StoredSubRow,
    bodyBytes: Uint8Array<ArrayBuffer>,
    keys: VapidKeys,
    topic?: string,
  ): Promise<void> {
    try {
      const encrypted = await encryptPushPayload(bodyBytes, sub.p256dh, sub.auth);
      const authorization = await buildVapidAuthHeader(sub.endpoint, keys);
      const headers: Record<string, string> = {
        Authorization: authorization,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: PUSH_TTL_SECONDS,
        Urgency: "normal",
      };
      const safeTopic = sanitizeTopic(topic);
      if (safeTopic) headers.Topic = safeTopic;
      const response = await transport(sub.endpoint, {
        method: "POST",
        headers,
        body: encrypted,
        signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
      });
      if (response.status === 404 || response.status === 410) {
        const deleted = db.run("DELETE FROM push_subscriptions WHERE endpoint = ?", [sub.endpoint]);
        if (deleted.changes > 0) options.onMutate?.();
      } else if (!response.ok) {
        console.warn(`Web Push delivery returned HTTP ${response.status}`);
      }
    } catch (err) {
      console.warn("Web Push delivery failed:", err instanceof Error ? err.message : String(err));
    }
  }

  function notifyOwner(ownerKey: string, payload: PushPayload, topic?: string): Promise<void> {
    const subs = subsForOwner.all(ownerKey);
    if (!subs.length) return Promise.resolve();
    const task = (async () => {
      const keys = await ensureKeys();
      const bodyBytes = Uint8Array.from(encoder.encode(JSON.stringify(payload)));
      await Promise.allSettled(subs.map((sub) => sendOne(sub, bodyBytes, keys, topic)));
    })();
    inflight.add(task);
    void task.finally(() => inflight.delete(task));
    return task;
  }

  async function flush(): Promise<void> {
    while (inflight.size > 0) {
      await Promise.allSettled([...inflight]);
    }
  }

  return {
    config,
    subscribe,
    unsubscribe,
    notifyOwner,
    flush,
  };
}
