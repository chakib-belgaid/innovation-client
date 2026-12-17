import { request } from "./api";
import type { Entry } from "./log";
import type { Game } from "./model";

const storageKey = "innovation.turnNotifications";

export type NotificationPermissionState = NotificationPermission | "unsupported";
export type PushSyncStatus = "subscribed" | "unavailable" | "failed";

export type TurnNotice = {
  id: number;
  kind: "turn" | "choice" | "setup" | "info";
  title: string;
  body: string;
};

/** Whether the local human player currently has a move or choice to make. */
export function isActionableTurn(game: Game | null, replay = false): boolean {
  if (!game || replay || game.spectator || game.view.status.finished) return false;
  if (game.players?.[game.view.viewer]?.kind === "bot") return false;
  return game.legalActions.length > 0;
}

/** Fires only when control transitions from waiting on others to the local player's turn. */
export function shouldNotifyTurn(
  previous: { matchId: string; actionable: boolean } | null,
  next: Game | null,
  replay = false,
): boolean {
  if (!previous || !next || previous.matchId !== next.view.matchId) return false;
  return !previous.actionable && isActionableTurn(next, replay);
}

/** Builds a concise, human-readable title and detail line for a turn notification. */
export function turnNoticeContent(game: Game, latestEntry?: Entry): Omit<TurnNotice, "id"> {
  const { turn } = game.view.store;
  if (turn.phase === "setup") {
    return {
      kind: "setup",
      title: "Opening meld",
      body: "Choose your opening card to begin.",
    };
  }
  const summary = latestEntry?.text?.replace(/\.$/, "");
  if (game.legalActions[0]?.type === "answer") {
    return {
      kind: "choice",
      title: "Your choice",
      body: summary ? `${summary}. Respond to continue.` : "A dogma effect awaits your choice.",
    };
  }
  const actionsLabel = `${turn.actionsRemaining} ${turn.actionsRemaining === 1 ? "action" : "actions"}`;
  const turnMeta = `Turn ${turn.turnNumber} · ${actionsLabel}`;
  return {
    kind: "turn",
    title: "Your turn",
    body: summary ? `${summary} · ${turnMeta}` : turnMeta,
  };
}

/** Computes the browser tab title so background tabs visibly signal an active turn. */
export function formatDocumentTitle(game: Game | null, replay = false): string {
  if (!game || !isActionableTurn(game, replay)) return "Innovation";
  if (game.view.store.turn.phase === "setup") return "● Opening meld — Innovation";
  if (game.legalActions[0]?.type === "answer") return "● Your choice — Innovation";
  return "● Your turn — Innovation";
}

export function notificationsSupported(): boolean {
  return typeof window !== "undefined" && typeof Notification !== "undefined";
}

export function pushSupported(): boolean {
  return (
    notificationsSupported() &&
    Boolean(window.isSecureContext) &&
    "serviceWorker" in navigator &&
    "PushManager" in window
  );
}

/** Detects iOS Safari outside Home Screen standalone mode, where Web Push requires installation. */
export function isIosOutsideStandalone(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  const isIos =
    /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (!isIos) return false;
  const standalone =
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia?.("(display-mode: standalone)").matches;
  return !standalone;
}

export function notificationPermission(): NotificationPermissionState {
  if (!notificationsSupported()) return "unsupported";
  return Notification.permission;
}

export function turnAlertsEnabled(): boolean {
  try {
    return localStorage.getItem(storageKey) !== "off";
  } catch {
    return true;
  }
}

export function setTurnAlertsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(storageKey, enabled ? "on" : "off");
  } catch {
    /* Ignore storage failures in private browsing modes. */
  }
}

export async function requestDesktopPermission(): Promise<NotificationPermissionState> {
  if (!notificationsSupported()) return "unsupported";
  if (Notification.permission !== "default") return Notification.permission;
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

/** Decodes a base64url VAPID public key into an ArrayBuffer-backed Uint8Array for PushManager. */
export function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replaceAll("-", "+").replaceAll("_", "/");
  const raw = atob(base64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

async function serviceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration("/");
    if (existing) return existing;
    await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    return await navigator.serviceWorker.ready;
  } catch {
    return null;
  }
}

/** Registers `/sw.js`, subscribes via PushManager with the server's VAPID key, and syncs to server. */
export async function syncPushSubscription(): Promise<PushSyncStatus> {
  if (!pushSupported() || Notification.permission !== "granted") return "unavailable";
  try {
    const cfg = await request<{ supported: boolean; publicKey: string | null; subscribed: boolean }>(
      "push/config",
    );
    if (!cfg.supported || !cfg.publicKey) return "unavailable";

    const registration = await serviceWorkerRegistration();
    if (!registration?.pushManager) return "unavailable";

    const expectedKey = urlBase64ToUint8Array(cfg.publicKey);
    let subscription = await registration.pushManager.getSubscription();
    if (subscription?.options?.applicationServerKey) {
      const currentKey = new Uint8Array(subscription.options.applicationServerKey);
      if (!bytesEqual(currentKey, expectedKey)) {
        await subscription.unsubscribe().catch(() => false);
        subscription = null;
      }
    }
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: expectedKey,
      });
    }
    const json = subscription.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return "failed";

    await request<{ subscribed: true }>("push/subscribe", {
      endpoint: json.endpoint,
      keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
    });
    return "subscribed";
  } catch {
    return "failed";
  }
}

/** Unsubscribes this browser from Web Push and removes the endpoint on the server. */
export async function unsubscribePush(): Promise<void> {
  let endpoint: string | undefined;
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      const registration = await navigator.serviceWorker.getRegistration("/");
      const subscription = await registration?.pushManager?.getSubscription();
      if (subscription) {
        endpoint = subscription.endpoint;
        await subscription.unsubscribe().catch(() => false);
      }
    } catch {
      /* Continue clearing server-side registration. */
    }
  }
  try {
    await request("push/unsubscribe", endpoint ? { endpoint } : {});
  } catch {
    /* Ignore offline unsubscribe errors. */
  }
}

/** Dismisses any open Service Worker push notifications for this table when the user returns. */
export async function clearServiceWorkerNotifications(tag?: string): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration("/");
    if (!registration || typeof registration.getNotifications !== "function") return;
    const notifications = await registration.getNotifications(tag ? { tag } : undefined);
    for (const notice of notifications) notice.close();
  } catch {
    /* Ignore browsers without getNotifications support. */
  }
}

/** Shows an OS/browser notification when the tab is hidden or unfocused and permission is granted. */
export function sendDesktopTurnNotification(
  title: string,
  body: string,
  options?: (() => void) | { tag?: string; onClick?: () => void },
): Notification | null {
  if (!turnAlertsEnabled() || !notificationsSupported()) return null;
  if (Notification.permission !== "granted") return null;
  if (!document.hidden && document.hasFocus()) return null;
  const onClick = typeof options === "function" ? options : options?.onClick;
  const tag = typeof options === "function" ? "innovation-turn" : (options?.tag ?? "innovation-turn");
  try {
    const notice = new Notification(`${title} — Innovation`, {
      body,
      tag,
      icon: "/art/wonder.webp",
    });
    notice.onclick = () => {
      window.focus();
      notice.close();
      onClick?.();
    };
    return notice;
  } catch {
    return null;
  }
}

/** Announces a message using ariaNotify() when available; returns true if handled natively. */
export function announceNative(message: string): boolean {
  const doc = document as Document & {
    ariaNotify?: (text: string, options?: { priority?: "normal" | "high" }) => void;
  };
  if (typeof doc.ariaNotify === "function") {
    try {
      doc.ariaNotify(message, { priority: "normal" });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}
