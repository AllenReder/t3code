import { useEffect, useRef, type RefObject } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { listenForHorizontalSwipe } from "~/lib/horizontalSwipe";
import { createProfileSlide } from "./profileSlide";

export function useProfileSwipe({
  contentRef,
  entries,
  onScopeChange,
  disabled,
}: {
  contentRef: RefObject<HTMLDivElement | null>;
  entries: readonly { name: string; selected: boolean; profile: { key: string } | null }[];
  onScopeChange: (keys: readonly string[]) => void;
  disabled: boolean;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const hint = useRef<HTMLSpanElement>(null);
  const slide = useRef<ReturnType<typeof createProfileSlide> | null>(null);
  const announcement = useRef<Animation | null>(null);
  const index = Math.max(
    0,
    entries.findIndex((entry) => entry.selected),
  );
  const count = entries.length;
  const activate = (next: number) => {
    const { name, profile } = entries[next]!;
    onScopeChange(profile ? [profile.key] : []);
    const label = hint.current;
    if (label) {
      label.textContent = name;
      announcement.current?.cancel();
      announcement.current = label.animate(
        [{ opacity: 1 }, { opacity: 1, offset: 0.75 }, { opacity: 0 }],
        { duration: 850 },
      );
    }
  };
  const select = (next: number) => {
    slide.current?.enter(Math.sign(next - index));
    activate(next);
  };
  const step = useStableCallback((direction: number) =>
    activate((index + direction + count) % count),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- trackpad motion stays on the viewport outside React renders
  useEffect(() => {
    const root = bar.current?.parentElement;
    const content = contentRef.current;
    if (!root || !content || count < 2) return;
    root.setAttribute("data-profile-swipe", "");
    const motion = createProfileSlide(content, step);
    slide.current = motion;
    const stop = listenForHorizontalSwipe(root, {
      canStart: () => !disabled,
      move(distance, _y, time) {
        if (motion.move(distance, time)) return "commit";
      },
      end: motion.end,
    });
    return () => {
      stop();
      motion.cancel();
      slide.current = null;
      root.removeAttribute("data-profile-swipe");
    };
  }, [contentRef, count, disabled, step]);
  return { bar, hint, select };
}
