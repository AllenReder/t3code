import { ArrowLeftIcon, ArrowRightIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { listenForHorizontalSwipe } from "../lib/horizontalSwipe";
import { cn, isMacPlatform } from "../lib/utils";
import { canNavigateHistory, navigateHistory, type HistoryDirection } from "../navigationHistory";

const SWIPE_TRIGGER_DISTANCE = 120;
type SwipeBounds = { left: number; top: number; width: number; height: number };
type SwipeIndicatorState = {
  direction: HistoryDirection;
  progress: number;
  y: number;
  bounds: SwipeBounds;
  tracking: boolean;
};

function readMainContentBounds(): SwipeBounds {
  const main = document.querySelector('[data-slot="sidebar-inset"]');
  if (!main) return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
  const { left, top, width, height } = main.getBoundingClientRect();
  return { left, top, width, height };
}

function historyDirection(distance: number): HistoryDirection {
  return distance < 0 ? "back" : "forward";
}

/**
 * Two-finger horizontal trackpad swipes go back and forward, like a browser.
 * macOS only: on Windows and Linux a mouse tilt wheel is indistinguishable from a trackpad swipe.
 */
export function HistorySwipeNavigation() {
  const [swipe, setSwipe] = useState<SwipeIndicatorState | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window wheel and desktop gesture listeners track trackpad swipes
  useEffect(() => {
    if (!isMacPlatform(navigator.platform)) return;
    let bounds: SwipeBounds | undefined;
    return listenForHorizontalSwipe(window, {
      canStart(direction, path) {
        // Preview surfaces can scroll in another document or on the server.
        return (
          !path.some(
            (node) =>
              node instanceof Element &&
              node.matches(
                '[role="dialog"], [role="alertdialog"], [data-preview-panel-mode], [data-preview-viewport], [data-server-browser-surface], [data-profile-swipe]',
              ),
          ) && canNavigateHistory(historyDirection(direction))
        );
      },
      move(distance, y) {
        bounds ??= readMainContentBounds();
        setSwipe({
          direction: historyDirection(distance),
          progress: Math.min(1, Math.abs(distance) / SWIPE_TRIGGER_DISTANCE),
          y,
          bounds,
          tracking: true,
        });
      },
      end(distance) {
        if (Math.abs(distance) >= SWIPE_TRIGGER_DISTANCE) {
          navigateHistory(historyDirection(distance));
        }
        bounds = undefined;
        setSwipe((current) => current && { ...current, tracking: false });
      },
    });
  }, []);

  return swipe === null ? null : <SwipeIndicator {...swipe} />;
}

// A circle pinned to the edge of the main content that peeks in up to half its width.
function SwipeIndicator({ direction, progress, y, bounds, tracking }: SwipeIndicatorState) {
  const armed = progress >= 1;
  const Icon = direction === "back" ? ArrowLeftIcon : ArrowRightIcon;
  const hidden = 100 - progress * 50;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed z-100 overflow-hidden"
      style={bounds}
    >
      <div
        className={cn(
          "absolute flex size-14 items-center rounded-full bg-muted text-foreground dark:bg-black dark:text-white",
          direction === "back" ? "left-0 justify-end pr-2" : "right-0 justify-start pl-2",
          !tracking && "transition-[opacity,transform] duration-200 ease-out",
        )}
        style={{
          top: `clamp(0px, calc(${y - bounds.top}px - 1.75rem), calc(100% - 3.5rem))`,
          opacity: tracking ? 1 : 0,
          transform: `translateX(${direction === "back" ? -hidden : hidden}%)`,
        }}
      >
        <Icon
          className={cn(
            "size-4 transition-opacity duration-100",
            armed ? "opacity-100" : "opacity-40",
          )}
        />
      </div>
    </div>
  );
}
