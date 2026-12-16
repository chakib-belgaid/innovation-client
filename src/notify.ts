import type { Entry } from "./log";
import type { Game } from "./model";

const storageKey = "innovation.turnNotifications";

export type NotificationPermissionState = NotificationPermission | "unsupported";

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

/** Shows an OS/browser notification when the tab is hidden or unfocused and permission is granted. */
export function sendDesktopTurnNotification(
  title: string,
  body: string,
  onClick?: () => void,
): Notification | null {
  if (!turnAlertsEnabled() || !notificationsSupported()) return null;
  if (Notification.permission !== "granted") return null;
  if (!document.hidden && document.hasFocus()) return null;
  try {
    const notice = new Notification(`${title} — Innovation`, {
      body,
      tag: "innovation-turn",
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
