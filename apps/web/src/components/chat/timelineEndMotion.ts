import type { TimelineViewport } from "./timelineViewport";

// LegendList owns end detection, virtualization and positioning. Only coalesce its smooth
// end requests while streaming: restarting native smooth scroll loses momentum on each line.
export function followStreamingEnd(viewport: TimelineViewport, settlePending: () => void) {
  const node = viewport.scrollNode;
  const view = node.ownerDocument.defaultView ?? window;
  const original = node.scrollTo;
  const own = Object.getOwnPropertyDescriptor(node, "scrollTo");
  let frame = 0;
  let position = 0;
  let velocity = 0;
  let last = 0;
  const end = () => Math.max(0, node.scrollHeight - node.clientHeight);
  const stop = () => {
    view.cancelAnimationFrame(frame);
    frame = 0;
  };
  const advance = (now: number) => {
    const actual = node.scrollTop;
    // Keep subpixel progress between frames, but respect list measurement corrections.
    if (Math.abs(actual - position) > 1) position = actual;
    const target = end();
    const dt = Math.max(0, (now - last) / 1000);
    last = now;
    // Closed-form critically damped spring, independent of the display refresh rate.
    const rate = 23;
    const decay = Math.exp(-rate * dt);
    const gap = target - position;
    const impulse = (velocity - rate * gap) * dt;
    position = target + (impulse - gap) * decay;
    velocity = (velocity - rate * impulse) * decay;
    if (target - position < 0.5) {
      node.scrollTop = target;
      frame = 0;
      return;
    }
    node.scrollTop = position;
    frame = view.requestAnimationFrame(advance);
  };

  node.scrollTo = (options?: ScrollToOptions | number, y?: number) => {
    if (
      typeof options === "object" &&
      options.behavior === "smooth" &&
      options.top !== undefined &&
      options.top >= end() - 1 &&
      !node.ownerDocument.hidden
    ) {
      if (!frame) {
        position = node.scrollTop;
        velocity = 0;
        last = view.performance.now();
        frame = view.requestAnimationFrame(advance);
      }
      return;
    }
    stop();
    if (typeof options === "number") original.call(node, options, y ?? 0);
    else Reflect.apply(original, node, [options]);
  };
  // Releasing follow cancels the list request too. A click inside the end band does neither.
  const unsubscribe = viewport.onFollowReleased(stop);
  return () => {
    unsubscribe();
    if (own) Object.defineProperty(node, "scrollTo", own);
    else Reflect.deleteProperty(node, "scrollTo");
    if (frame) {
      stop();
      // Before the first frame there is no scroll event to settle LegendList's request.
      settlePending();
    }
  };
}
