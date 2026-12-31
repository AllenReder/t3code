import type { TimelineViewport } from "./timelineViewport";
import { measuredEndOffset } from "./useTimelinePositionRestore";

/** How quickly the glide closes the gap to the end, per second. */
const SPRING_RATE = 23;

// LegendList owns end detection, virtualization and positioning. Only coalesce its smooth
// end requests while streaming: restarting native smooth scroll loses momentum on each line.
export function followStreamingEnd(viewport: TimelineViewport, settlePending: () => void) {
  const node = viewport.scrollNode;
  const view = node.ownerDocument.defaultView ?? window;
  const nativeScrollTo = node.scrollTo;
  let frame = 0;
  let position = 0;
  let velocity = 0;
  let last = 0;
  const stop = () => {
    view.cancelAnimationFrame(frame);
    frame = 0;
  };
  const advance = (now: number) => {
    const actual = node.scrollTop;
    // Keep subpixel progress between frames, but respect list measurement corrections.
    if (Math.abs(actual - position) > 1) position = actual;
    const target = measuredEndOffset(node);
    const dt = Math.max(0, (now - last) / 1000);
    last = now;
    // Closed-form critically damped spring, independent of the display refresh rate.
    const decay = Math.exp(-SPRING_RATE * dt);
    const gap = target - position;
    const impulse = (velocity - SPRING_RATE * gap) * dt;
    position = target + (impulse - gap) * decay;
    velocity = (velocity - SPRING_RATE * impulse) * decay;
    if (target - position < 0.5) {
      node.scrollTop = target;
      frame = 0;
      return;
    }
    node.scrollTop = position;
    frame = view.requestAnimationFrame(advance);
  };

  node.scrollTo = (...args: [options?: ScrollToOptions | undefined] | [x: number, y: number]) => {
    const [options] = args;
    if (
      typeof options === "object" &&
      options.behavior === "smooth" &&
      options.top !== undefined &&
      options.top >= measuredEndOffset(node) - 1 &&
      !node.ownerDocument.hidden
    ) {
      if (frame) return;
      position = node.scrollTop;
      velocity = 0;
      last = view.performance.now();
      frame = view.requestAnimationFrame(advance);
      return;
    }
    stop();
    Reflect.apply(nativeScrollTo, node, args);
  };
  // Releasing follow cancels the list request too. A click inside the end band does neither.
  const unsubscribe = viewport.onFollowReleased(stop);
  return () => {
    unsubscribe();
    // Uncovers the prototype's own scrollTo.
    Reflect.deleteProperty(node, "scrollTo");
    if (!frame) return;
    stop();
    // Before the first frame there is no scroll event to settle LegendList's request.
    settlePending();
  };
}
