import {
  hasHorizontalScroller,
  isMomentumTail,
  isMouseWheelNotch,
  isVerticalScroll,
  MOMENTUM_SAMPLE_SIZE,
} from "../HistorySwipeNavigation";

// Nothing moves until the gesture picks an axis, so this stays below the history swipe's distance.
const AXIS_LOCK_DISTANCE = 4;
const IDLE_MS = 80;

/** Horizontal trackpad swipes over the sidebar. One stroke switches at most one profile. */
export function listenForProfileSwipe(
  root: HTMLElement,
  callbacks: {
    /** Returns true once the swipe went far enough to switch without waiting for the fingers. */
    move: (distance: number, time: number) => boolean;
    end: (distance: number) => void;
  },
) {
  // "ignored" lasts until the next stroke: it is not a swipe, or it already switched.
  let phase: "idle" | "pending" | "tracking" | "ignored" = "idle";
  let path: EventTarget[] = [];
  // Signed. Pulling back past the start turns into a swipe the other way.
  let distance = 0;
  let travelX = 0;
  let travelY = 0;
  let notchesOnly = true;
  let deltas: number[] = [];
  let idleTimer: number | undefined;
  let lastWheel = 0;

  const release = (finalDistance: number) => {
    const moved = phase === "tracking" && !notchesOnly;
    phase = "ignored";
    path = [];
    if (moved) callbacks.end(finalDistance);
  };
  const reset = () => {
    window.clearTimeout(idleTimer);
    if (phase === "tracking") release(distance);
    phase = "idle";
    path = [];
  };
  const onWheel = (event: WheelEvent) => {
    // Chromium marks inertia, so the next stroke can cut through it with no quiet gap.
    // Other browsers need the decay check and the idle timer.
    const reportsMomentum = "momentum" in event;
    if (reportsMomentum && event.momentum) {
      if (phase !== "idle") reset();
      return;
    }
    if (event.timeStamp - lastWheel >= IDLE_MS) reset();
    lastWheel = event.timeStamp;
    window.clearTimeout(idleTimer);
    idleTimer = window.setTimeout(reset, IDLE_MS);
    if (phase === "ignored") return;
    const { deltaX, deltaY } = event;
    if (
      event.defaultPrevented ||
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL
    ) {
      return release(0);
    }
    if (deltaX === 0 && deltaY === 0) {
      if (phase === "tracking") release(distance);
      return;
    }
    if (phase === "idle") {
      phase = "pending";
      path = event.composedPath();
      distance = travelX = travelY = 0;
      notchesOnly = true;
      deltas = [];
    }
    if (notchesOnly && !isMouseWheelNotch(event)) notchesOnly = false;
    if (phase === "pending") {
      distance += deltaX;
      travelY += deltaY;
      if (Math.abs(distance) + Math.abs(travelY) < AXIS_LOCK_DISTANCE) return;
      travelX = Math.abs(distance);
      travelY = Math.abs(travelY);
      if (
        travelX <= travelY ||
        isVerticalScroll(travelX, travelY) ||
        hasHorizontalScroller([...path, ...event.composedPath()])
      ) {
        return release(0);
      }
      path = [];
      phase = "tracking";
    } else {
      travelX += Math.abs(deltaX);
      travelY += Math.abs(deltaY);
      if (isVerticalScroll(travelX, travelY)) return release(0);
      if (!reportsMomentum) {
        deltas = [...deltas.slice(1 - MOMENTUM_SAMPLE_SIZE), Math.sign(distance) * deltaX];
        if (isMomentumTail(deltas)) return release(distance);
      }
      const next = distance + deltaX;
      if (next * distance < 0) deltas = [];
      distance = next;
    }
    if (notchesOnly) return;
    event.preventDefault();
    if (callbacks.move(distance, event.timeStamp)) release(distance);
  };
  const stopBegin = window.desktopBridge?.onTrackpadScrollBegin(() => {
    if (phase === "ignored") reset();
  });
  const stopEnd = window.desktopBridge?.onTrackpadScrollEnd(reset);
  root.addEventListener("wheel", onWheel, { capture: true, passive: false });
  return () => {
    window.clearTimeout(idleTimer);
    stopBegin?.();
    stopEnd?.();
    root.removeEventListener("wheel", onWheel, { capture: true });
  };
}
