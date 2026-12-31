import { useLayoutEffect, useRef } from "react";

import { observeResize } from "~/lib/observeResize";
import { isHTMLElementOfAnyWindow } from "~/lib/ownerWindow";
import { cn } from "~/lib/utils";
import { type Edges, edgesAt, FRAME_MS, trajectory } from "./edgeSpring";

// Layout offsets ignore the popup's opening scale. The list header and rows scroll together.
function offsetWithin(element: HTMLElement, scope: HTMLElement) {
  let x = 0;
  let y = 0;
  for (let node: Element | null = element; node !== scope; node = node.offsetParent) {
    if (!isHTMLElementOfAnyWindow(node)) return null;
    x += node.offsetLeft;
    y += node.offsetTop;
  }
  return { x, y };
}

function selectionBox(scope: HTMLElement, origin: HTMLElement) {
  const item = scope.querySelector<HTMLElement>("[data-glide-chosen]");
  if (!item?.offsetWidth || !item.offsetHeight) return null;
  const offset = offsetWithin(item, scope);
  const base = offsetWithin(origin, scope);
  if (!offset || !base) return null;
  return {
    key: item.dataset.glideChosen,
    x: offset.x - base.x,
    y: offset.y - base.y,
    width: item.offsetWidth,
    height: item.offsetHeight,
  };
}

/** Only a selection change animates. Filtering, resizing and recycling rows snap into place. */
export function GlideThumb({ axis = "y", className }: { axis?: "x" | "y"; className: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the marker on its selected DOM item, including recycled rows.
  useLayoutEffect(() => {
    const thumb = ref.current;
    const scope = thumb?.closest<HTMLElement>("[data-glide-scope]");
    const origin = thumb?.parentElement;
    if (!thumb || !scope || !origin) return;

    const view = scope.ownerDocument.defaultView ?? window;
    const reduced = view.matchMedia("(prefers-reduced-motion: reduce)");
    const size = axis === "x" ? "width" : "height";
    const direction = axis === "x" ? "X" : "Y";
    let target: ReturnType<typeof selectionBox> = null;
    let motion: { animation: Animation; frames: Edges[] } | undefined;

    const place = () => {
      const previous = target;
      target = selectionBox(scope, origin);
      if (!target) {
        thumb.hidden = true;
        motion?.animation.cancel();
        motion = undefined;
        return;
      }
      const { key, x, y, width, height } = target;
      if (
        previous?.x === x &&
        previous.y === y &&
        previous.width === width &&
        previous.height === height
      )
        return;

      thumb.hidden = false;
      thumb.style.left = `${x}px`;
      thumb.style.top = `${y}px`;
      thumb.style.width = `${width}px`;
      thumb.style.height = `${height}px`;

      const running = motion;
      const elapsed = Number(running?.animation.currentTime ?? 0);
      running?.animation.cancel();
      motion = undefined;
      if (!previous || previous.key === key || reduced.matches) return;

      const start = target[axis];
      const length = target[size];
      const from = running
        ? edgesAt(running.frames, elapsed)
        : {
            start: previous[axis],
            end: previous[axis] + previous[size],
            startVelocity: 0,
            endVelocity: 0,
          };
      const frames = trajectory(from, start, start + length);
      const animation = thumb.animate(
        frames.map((frame) => {
          const scale = Math.max(0.01, (frame.end - frame.start) / length);
          return {
            transform: `translate${direction}(${frame.start - start}px) scale${direction}(${scale})`,
          };
        }),
        { duration: (frames.length - 1) * FRAME_MS },
      );
      motion = { animation, frames };
      animation.onfinish = () => {
        if (motion?.animation === animation) motion = undefined;
      };
    };
    place();
    const unobserve = observeResize(scope, place);
    const changes = new MutationObserver((records) => {
      if (records.some((record) => record.target !== thumb)) place();
    });
    // Only the virtual list positions rows with inline styles, relative to its header.
    changes.observe(scope, {
      subtree: true,
      childList: true,
      characterData: true,
      attributeFilter: origin === scope ? ["data-glide-chosen"] : ["data-glide-chosen", "style"],
    });
    return () => {
      motion?.animation.cancel();
      changes.disconnect();
      unobserve();
    };
  }, [axis]);

  return (
    <span
      ref={ref}
      aria-hidden="true"
      className={cn("pointer-events-none absolute origin-top-left", className)}
    />
  );
}
