// Movement needed before the gesture picks an axis; first events are often diagonal.
const SWIPE_AXIS_LOCK_DISTANCE = 8;
// Vertical scrolls drift sideways, so a swipe's horizontal travel must clearly dominate once
// it has moved far enough for its direction to be more than noise.
const SWIPE_HORIZONTAL_DOMINANCE = 2;
const SWIPE_DOMINANCE_DISTANCE = 30;
const MOMENTUM_SAMPLE_SIZE = 5;
const PROFILE_SWIPE_IDLE_MS = 80;
const WHEEL_NOTCH_DELTA = 120;

// Electron cannot tell a wheel from a trackpad, but Chromium's legacy wheelDelta counts wheel
// notches in multiples of 120, divided by page zoom and truncated (99 for one notch at 120%).
// A trackpad's pixel deltas can land on a multiple too, but a whole swipe rarely stays on them.
function isMouseWheelNotch(event: WheelEvent): boolean {
  const { wheelDeltaX = 0, wheelDeltaY = 0 } = event as WheelEvent & {
    wheelDeltaX?: number;
    wheelDeltaY?: number;
  };
  const notchDelta = WHEEL_NOTCH_DELTA / (window.desktopBridge?.getWindowZoomFactor() ?? 1);
  const notches = [wheelDeltaX, wheelDeltaY].map((delta) => Math.round(delta / notchDelta));
  return (
    notches.some((count) => count !== 0) &&
    [wheelDeltaX, wheelDeltaY].every(
      (delta, index) => Math.abs(delta - notches[index]! * notchDelta) < 1.5,
    )
  );
}

// `event.target` stops at a shadow host; the composed path also reaches scrollers inside it.
function hasHorizontalScroller(path: readonly EventTarget[]): boolean {
  for (const element of path) {
    if (!(element instanceof Element) || element.scrollWidth <= element.clientWidth) continue;
    const { overflowX } = getComputedStyle(element);
    if (overflowX !== "auto" && overflowX !== "scroll") continue;
    return true;
  }
  return false;
}

function isVerticalScroll(travelX: number, travelY: number): boolean {
  return (
    travelX + travelY >= SWIPE_DOMINANCE_DISTANCE && travelX <= SWIPE_HORIZONTAL_DOMINANCE * travelY
  );
}

/**
 * macOS momentum after the fingers lift decays by a near-constant ratio per
 * event; finger movement is noisier. Deltas are signed along the swipe.
 */
export function isMomentumTail(deltas: readonly number[]): boolean {
  if (deltas.length < MOMENTUM_SAMPLE_SIZE) return false;
  const recent = deltas.slice(-MOMENTUM_SAMPLE_SIZE);
  if (recent.some((delta) => delta <= 0)) return false;
  const ratios = recent.slice(1).map((delta, index) => delta / recent[index]!);
  return (
    ratios.every((ratio) => ratio >= 0.7 && ratio < 1) &&
    Math.max(...ratios) - Math.min(...ratios) < 0.1
  );
}

// A trackpad gesture belongs to one target until the end of its momentum.
// The history listener observes in capture. An element can claim a horizontal swipe.
export function listenForHorizontalSwipe(
  target: Window | HTMLElement,
  callbacks: {
    canStart: (direction: number, path: readonly EventTarget[]) => boolean;
    move: (distance: number, startY: number, time: number) => "commit" | void;
    end: (distance: number) => void;
  },
) {
  let phase: "idle" | "pending" | "tracking" | "ignored" = "idle";
  let path: EventTarget[] = [];
  let startY = 0;
  let direction = 0;
  let distance = 0;
  let travelX = 0;
  let travelY = 0;
  let notchesOnly = true;
  let deltas: number[] = [];
  let timer: number | undefined;
  let lastWheel = 0;
  const isHistory = target === window;
  const idleMs = isHistory ? 160 : PROFILE_SWIPE_IDLE_MS;
  const lockDistance = isHistory ? SWIPE_AXIS_LOCK_DISTANCE : 4;
  const release = (cancel = false) => {
    const tracked = phase === "tracking" && !notchesOnly;
    phase = "ignored";
    path = [];
    if (tracked) callbacks.end(cancel ? 0 : direction * distance);
  };
  const reset = () => {
    window.clearTimeout(timer);
    if (phase === "tracking") release();
    phase = "idle";
    path = [];
  };
  const onWheel = (event: Event) => {
    if (!(event instanceof WheelEvent)) return;
    // A second contact can interrupt inertia with no quiet gap. Finish the
    // stroke on the first momentum event and never count inertia as a swipe.
    const reportsMomentum = !isHistory && "momentum" in event;
    if (reportsMomentum && event.momentum) {
      if (phase !== "idle") reset();
      return;
    }
    if (!isHistory || !window.desktopBridge) {
      if (event.timeStamp - lastWheel >= idleMs) reset();
      lastWheel = event.timeStamp;
      window.clearTimeout(timer);
      timer = window.setTimeout(reset, idleMs);
    }
    if (phase === "ignored") return;
    if (
      event.shiftKey ||
      event.ctrlKey ||
      event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL ||
      (!isHistory && (event.defaultPrevented || event.metaKey || event.altKey))
    ) {
      return release(true);
    }
    if (event.deltaX === 0 && event.deltaY === 0) {
      if (phase === "tracking") release();
      return;
    }
    if (phase === "idle") {
      phase = "pending";
      path = event.composedPath();
      startY = event.clientY;
      distance = travelX = travelY = 0;
      notchesOnly = true;
      deltas = [];
    }
    if (notchesOnly && !isMouseWheelNotch(event)) notchesOnly = false;
    if (phase === "pending") {
      travelX += event.deltaX;
      travelY += event.deltaY;
      if (Math.abs(travelX) + Math.abs(travelY) < lockDistance) return;
      direction = Math.sign(travelX);
      travelX = Math.abs(travelX);
      travelY = Math.abs(travelY);
      if (travelX <= travelY || isVerticalScroll(travelX, travelY)) return release(true);
      const targets = [...path, ...event.composedPath()];
      path = [];
      if (!callbacks.canStart(direction, targets) || hasHorizontalScroller(targets)) {
        return release(true);
      }
      phase = "tracking";
      distance = travelX;
    } else {
      travelX += Math.abs(event.deltaX);
      travelY += Math.abs(event.deltaY);
      if (isVerticalScroll(travelX, travelY)) return release(true);
      const delta = direction * event.deltaX;
      if (!reportsMomentum) {
        deltas.push(delta);
        if (deltas.length > MOMENTUM_SAMPLE_SIZE) deltas.shift();
        if (isMomentumTail(deltas)) return release();
      }
      distance += delta;
      if (distance < 0) {
        // History has checked only the original direction. The profile strip wraps both ways.
        if (isHistory) distance = 0;
        else {
          distance = -distance;
          direction = -direction;
          deltas = [];
        }
      }
    }
    if (notchesOnly) return;
    if (!isHistory) event.preventDefault();
    if (callbacks.move(direction * distance, startY, event.timeStamp) === "commit") release();
  };
  const begin = window.desktopBridge?.onTrackpadScrollBegin(() => {
    if (phase === "ignored") reset();
  });
  const end = window.desktopBridge?.onTrackpadScrollEnd(reset);
  target.addEventListener("wheel", onWheel, { capture: true, passive: isHistory });
  return () => {
    window.clearTimeout(timer);
    begin?.();
    end?.();
    target.removeEventListener("wheel", onWheel, { capture: true });
  };
}
