import { Bell, BellOff, BellRing, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Entry } from "./log";
import type { Game } from "./model";
import {
  type NotificationPermissionState,
  type TurnNotice,
  announceNative,
  clearServiceWorkerNotifications,
  formatDocumentTitle,
  isActionableTurn,
  isIosOutsideStandalone,
  notificationPermission,
  pushSupported,
  requestDesktopPermission,
  sendDesktopTurnNotification,
  setTurnAlertsEnabled,
  shouldNotifyTurn,
  syncPushSubscription,
  turnAlertsEnabled,
  turnNoticeContent,
  unsubscribePush,
} from "./notify";
import { cue } from "./sound";

export function useTurnNotifications(game: Game, entries: Entry[], replay: boolean) {
  const [alertsOn, setAlertsOn] = useState(() => turnAlertsEnabled());
  const [permission, setPermission] = useState<NotificationPermissionState>(() =>
    notificationPermission(),
  );
  const [pushActive, setPushActive] = useState(false);
  const [toast, setToast] = useState<TurnNotice | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");
  const previousTurn = useRef<{ matchId: string; actionable: boolean } | null>(null);
  const desktopNotice = useRef<Notification | null>(null);
  const nextId = useRef(1);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  const actionable = isActionableTurn(game, replay);
  const matchTag = `innovation-turn-${game.view.matchId}`;

  const dismissToast = useCallback(() => {
    setToast(null);
  }, []);

  const announce = useCallback((message: string) => {
    if (!announceNative(message)) {
      setLiveAnnouncement("");
      requestAnimationFrame(() => setLiveAnnouncement(message));
    }
  }, []);

  // Automatically sync/upgrade to Web Push when alerts are on and browser permission is already granted.
  useEffect(() => {
    if (replay || game.spectator || !alertsOn || permission !== "granted" || !pushSupported()) {
      setPushActive(false);
      return;
    }
    let cancelled = false;
    void syncPushSubscription().then((status) => {
      if (!cancelled) setPushActive(status === "subscribed");
    });
    return () => {
      cancelled = true;
    };
  }, [alertsOn, permission, replay, game.spectator]);

  useEffect(() => {
    document.title = alertsOn ? formatDocumentTitle(game, replay) : "Innovation";
    return () => {
      document.title = "Innovation";
    };
  }, [alertsOn, game, replay]);

  useEffect(() => {
    const clearDesktop = () => {
      if (!document.hidden && document.hasFocus()) {
        desktopNotice.current?.close();
        desktopNotice.current = null;
        void clearServiceWorkerNotifications(matchTag);
      }
    };
    document.addEventListener("visibilitychange", clearDesktop);
    window.addEventListener("focus", clearDesktop);
    return () => {
      document.removeEventListener("visibilitychange", clearDesktop);
      window.removeEventListener("focus", clearDesktop);
      desktopNotice.current?.close();
      desktopNotice.current = null;
    };
  }, [matchTag]);

  useEffect(() => {
    if (!actionable) {
      desktopNotice.current?.close();
      desktopNotice.current = null;
      void clearServiceWorkerNotifications(matchTag);
      setToast((current) => (current && current.kind !== "info" ? null : current));
    }
  }, [actionable, matchTag]);

  useEffect(() => {
    const prev = previousTurn.current;
    const becameMyTurn = shouldNotifyTurn(prev, game, replay);
    previousTurn.current = { matchId: game.view.matchId, actionable };
    if (!becameMyTurn || !alertsOn) return;

    const content = turnNoticeContent(game, entriesRef.current[0]);
    desktopNotice.current?.close();
    desktopNotice.current = sendDesktopTurnNotification(content.title, content.body, {
      tag: matchTag,
    });

    const chimeTimer = window.setTimeout(() => cue("turn"), 220);

    // Avoid surfacing an in-app toast behind a modal dialog (such as an automatic Choice prompt).
    const modalOpen = Boolean(document.querySelector("dialog[open]"));
    if (!modalOpen && content.kind !== "choice") {
      setToast({ ...content, id: nextId.current++ });
    }
    announce(`${content.title}. ${content.body}`);

    return () => window.clearTimeout(chimeTimer);
  }, [game, actionable, replay, alertsOn, announce, matchTag]);

  const toggleAlerts = useCallback(async () => {
    const currentPerm = notificationPermission();
    setPermission(currentPerm);

    if (!alertsOn) {
      setTurnAlertsEnabled(true);
      setAlertsOn(true);
      const nextPerm = currentPerm === "default" ? await requestDesktopPermission() : currentPerm;
      setPermission(nextPerm);
      if (nextPerm === "granted") {
        const pushStatus = await syncPushSubscription();
        const subscribed = pushStatus === "subscribed";
        setPushActive(subscribed);
        const body = subscribed
          ? "Push notifications are active — you’ll be alerted even when this tab is closed."
          : isIosOutsideStandalone()
            ? "Desktop alerts on. Add to Home Screen on iOS for background push notifications."
            : "You’ll get desktop and in-app alerts when it’s your turn.";
        setToast({
          id: nextId.current++,
          kind: "info",
          title: subscribed ? "Push notifications on" : "Turn notifications on",
          body,
        });
        announce(`${subscribed ? "Push notifications on" : "Turn notifications on"}. ${body}`);
      } else {
        setPushActive(false);
        const body = isIosOutsideStandalone()
          ? "In-app alerts active. Add to Home Screen on iOS to enable push notifications."
          : "In-app turn alerts and tab badge are active.";
        setToast({ id: nextId.current++, kind: "info", title: "Turn notifications on", body });
        announce(`Turn notifications on. ${body}`);
      }
      return;
    }

    if (currentPerm === "default") {
      const nextPerm = await requestDesktopPermission();
      setPermission(nextPerm);
      if (nextPerm === "granted") {
        const pushStatus = await syncPushSubscription();
        const subscribed = pushStatus === "subscribed";
        setPushActive(subscribed);
        const title = subscribed ? "Push notifications enabled" : "Desktop notifications enabled";
        const body = subscribed
          ? "You’ll be notified on your turn even when this tab is closed."
          : "You’ll be notified even when this tab is in the background.";
        setToast({ id: nextId.current++, kind: "info", title, body });
        announce(`${title}. ${body}`);
      } else {
        setPushActive(false);
        const title = "Desktop notifications blocked";
        const body = "In-app turn alerts and the tab badge stay active.";
        setToast({ id: nextId.current++, kind: "info", title, body });
        announce(`${title}. ${body}`);
      }
      return;
    }

    setTurnAlertsEnabled(false);
    setAlertsOn(false);
    setPushActive(false);
    desktopNotice.current?.close();
    desktopNotice.current = null;
    void clearServiceWorkerNotifications(matchTag);
    void unsubscribePush();
    setToast(null);
    announce("Turn notifications muted.");
  }, [alertsOn, announce, matchTag]);

  return {
    alertsOn,
    permission,
    pushActive,
    toast,
    liveAnnouncement,
    dismissToast,
    toggleAlerts,
  };
}

export function TurnAlertToggle({
  alertsOn,
  permission,
  pushActive = false,
  onToggle,
}: {
  alertsOn: boolean;
  permission: NotificationPermissionState;
  pushActive?: boolean;
  onToggle: () => void;
}) {
  const pushReady = alertsOn && pushActive && permission === "granted";
  const desktopReady = alertsOn && permission === "granted";
  const needsDesktopGrant = alertsOn && permission === "default";
  const label = !alertsOn
    ? "Turn notifications muted"
    : pushReady
      ? "Turn notifications on (push and in-app)"
      : desktopReady
        ? "Turn notifications on (desktop and in-app)"
        : needsDesktopGrant
          ? "Enable push and desktop turn notifications"
          : "Turn notifications on (in-app)";
  const title = !alertsOn
    ? "Turn notifications off — click to enable"
    : pushReady
      ? "Push & in-app turn notifications on (works when tab is closed) — click to mute"
      : desktopReady
        ? "Turn notifications on (desktop & in-app) — click to mute"
        : needsDesktopGrant
          ? "In-app turn alerts on — click to enable push & desktop notifications"
          : permission === "denied"
            ? "In-app turn alerts on (push/desktop blocked by browser) — click to mute"
            : "In-app turn alerts on — click to mute";

  return (
    <button
      className="circle turn-alert-toggle"
      type="button"
      aria-label={label}
      title={title}
      aria-pressed={desktopReady || (alertsOn && permission !== "default")}
      data-alerts={alertsOn ? (pushReady ? "push" : desktopReady ? "desktop" : "in-app") : "off"}
      onClick={onToggle}
    >
      {!alertsOn ? <BellOff /> : desktopReady ? <BellRing /> : <Bell />}
    </button>
  );
}

export function TurnToast({
  toast,
  liveAnnouncement,
  dismiss,
}: {
  toast: TurnNotice | null;
  liveAnnouncement: string;
  dismiss: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState(false);
  const priorFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (toast) {
      if ("showPopover" in el && typeof el.showPopover === "function") {
        try {
          if (!el.matches(":popover-open")) el.showPopover();
        } catch {
          /* Fallback CSS displays via [data-open="true"] when popover API is unavailable. */
        }
      }
    } else if ("hidePopover" in el && typeof el.hidePopover === "function") {
      try {
        if (el.matches(":popover-open")) el.hidePopover();
      } catch {
        /* Ignore when already closed or unsupported. */
      }
    }
  }, [toast]);

  useEffect(() => {
    if (!toast || held) return;
    const timer = window.setTimeout(dismiss, 4500);
    return () => window.clearTimeout(timer);
  }, [toast, held, dismiss]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onEnter = () => setHeld(true);
    const onLeave = () => setHeld(false);
    const onFocusIn = (e: FocusEvent) => {
      setHeld(true);
      if (e.relatedTarget instanceof HTMLElement && !el.contains(e.relatedTarget)) {
        priorFocus.current = e.relatedTarget;
      }
    };
    const onFocusOut = (e: FocusEvent) => {
      if (!(e.relatedTarget instanceof Node) || !el.contains(e.relatedTarget)) {
        setHeld(false);
      }
    };
    el.addEventListener("pointerenter", onEnter);
    el.addEventListener("pointerleave", onLeave);
    el.addEventListener("focusin", onFocusIn);
    el.addEventListener("focusout", onFocusOut);
    return () => {
      el.removeEventListener("pointerenter", onEnter);
      el.removeEventListener("pointerleave", onLeave);
      el.removeEventListener("focusin", onFocusIn);
      el.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  function handleDismiss() {
    const hadFocus = Boolean(ref.current?.contains(document.activeElement));
    setHeld(false);
    dismiss();
    if (hadFocus) {
      const target = priorFocus.current?.isConnected ? priorFocus.current : null;
      target?.focus();
    }
  }

  return (
    <section className="toast-region" aria-label="Notifications">
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>
      <div
        ref={ref}
        {...({ popover: "manual" } as Record<string, string>)}
        className="turn-toast"
        data-kind={toast?.kind}
        data-open={toast ? "true" : undefined}
      >
        {toast && (
          <>
            <span className="turn-toast-icon" aria-hidden="true">
              <BellRing className="turn-toast-glyph" />
            </span>
            <div className="turn-toast-copy">
              <strong className="turn-toast-title">{toast.title}</strong>
              <span className="turn-toast-body">{toast.body}</span>
            </div>
            <button
              type="button"
              className="circle turn-toast-close"
              aria-label="Dismiss notification"
              onClick={handleDismiss}
            >
              <X className="turn-toast-close-icon" />
            </button>
          </>
        )}
      </div>
    </section>
  );
}
