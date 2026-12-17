// Push-only Service Worker for Innovation Ultimate.
// Intentionally does NOT intercept fetch requests so live SSE streams and deploys stay uncached.

interface SwWindowClient {
  url: string;
  focused: boolean;
  visibilityState: DocumentVisibilityState;
  focus(): Promise<SwWindowClient>;
  navigate?(url: string): Promise<SwWindowClient | null>;
}

interface SwClients {
  claim(): Promise<void>;
  matchAll(options?: {
    type?: "window" | "worker" | "sharedworker" | "all";
    includeUncontrolled?: boolean;
  }): Promise<SwWindowClient[]>;
  openWindow(url: string): Promise<SwWindowClient | null>;
}

interface SwExtendableEvent extends Event {
  waitUntil(promise: Promise<unknown>): void;
}

interface SwPushEvent extends SwExtendableEvent {
  data: {
    json(): unknown;
    text(): string;
  } | null;
}

interface SwNotificationEvent extends SwExtendableEvent {
  notification: Notification & { data?: { url?: string } };
}

interface SwScope {
  location: Location;
  clients: SwClients;
  registration: ServiceWorkerRegistration;
  skipWaiting(): Promise<void>;
  addEventListener(type: "install" | "activate", listener: (event: SwExtendableEvent) => void): void;
  addEventListener(type: "push", listener: (event: SwPushEvent) => void): void;
  addEventListener(type: "notificationclick", listener: (event: SwNotificationEvent) => void): void;
}

const sw = globalThis as unknown as SwScope;

sw.addEventListener("install", (event) => {
  event.waitUntil(sw.skipWaiting());
});

sw.addEventListener("activate", (event) => {
  event.waitUntil(sw.clients.claim());
});

interface IncomingPush {
  title?: string;
  body?: string;
  tag?: string;
  url?: string;
}

function parsePushData(event: SwPushEvent): IncomingPush {
  if (!event.data) return {};
  try {
    const parsed = event.data.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as IncomingPush;
    }
  } catch {
    try {
      const text = event.data.text();
      if (text) return { body: text };
    } catch {
      /* Ignore unreadable payload. */
    }
  }
  return {};
}

sw.addEventListener("push", (event) => {
  const payload = parsePushData(event);
  const title = payload.title || "Your turn — Innovation";
  const body = payload.body || "Open the table to make your move.";
  const tag = payload.tag || "innovation-turn";
  const url = payload.url?.startsWith("/") ? payload.url : "/";

  event.waitUntil(
    (async () => {
      const clients = await sw.clients.matchAll({ type: "window", includeUncontrolled: true });
      const activelyViewing = clients.some(
        (client) => client.visibilityState === "visible" && client.focused,
      );
      if (activelyViewing) return;
      await sw.registration.showNotification(title, {
        body,
        tag,
        icon: "/art/wonder.webp",
        badge: "/art/wonder.webp",
        data: { url },
      });
    })(),
  );
});

sw.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetPath =
    typeof event.notification.data?.url === "string" && event.notification.data.url.startsWith("/")
      ? event.notification.data.url
      : "/";
  const targetUrl = new URL(targetPath, sw.location.origin).href;

  event.waitUntil(
    (async () => {
      const clients = await sw.clients.matchAll({ type: "window", includeUncontrolled: true });
      const sameOrigin = clients.find((client) => {
        try {
          return new URL(client.url).origin === sw.location.origin;
        } catch {
          return false;
        }
      });
      if (sameOrigin) {
        await sameOrigin.focus();
        return;
      }
      await sw.clients.openWindow(targetUrl);
    })(),
  );
});
