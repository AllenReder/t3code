import { useStableCallback } from "../../hooks/useStableCallback";
import { useLayoutEffect, useRef } from "react";
import {
  DRAFT_HERO_TRANSITION_ANIMATION_ID,
  DRAFT_HERO_TRANSITION_EASING,
  draftHeroTravelDurationMs,
} from "./draftHeroTransition";

const EXIT_FADE_MS = 90;
const WIPE_FADE_PX = 56;
const WIPE_BLUR_PX = 112;
const WIPE_OVERRUN_PX = 32;
const EXIT_SELECTOR = '[data-draft-hero-exit], [data-slot="composer-context-strip"]';

type HeroExit = ReadonlyArray<{ readonly original: HTMLElement; readonly copy: HTMLElement }>;

/**
 * Copies what may leave with the hero, at its place on screen. Copies, because the originals unmount
 * with the hero layout, and live cards would rearrange themselves as the sent thread starts.
 */
function copyHeroExit(overlay: HTMLElement, skipViewTransitioned: boolean): HeroExit {
  const bounds = overlay.getBoundingClientRect();
  const exit: Array<HeroExit[number]> = [];
  for (const original of overlay.querySelectorAll<HTMLElement>(EXIT_SELECTOR)) {
    if (skipViewTransitioned && original.style.viewTransitionName) continue;
    const rect = original.getBoundingClientRect();
    const content = original.cloneNode(true) as HTMLElement;
    for (const element of content.querySelectorAll("[id]")) {
      if (element.namespaceURI !== "http://www.w3.org/2000/svg") element.removeAttribute("id");
    }
    content.style.viewTransitionName = "none";
    // The strip's container queries and variables come from the shell around it.
    const shell = original.closest('[data-slot="composer-shell"]')?.cloneNode(false);
    const copy = (shell ?? content) as HTMLElement;
    if (shell) shell.appendChild(content);
    Object.assign(copy.style, {
      position: "absolute",
      top: `${rect.top - bounds.top}px`,
      left: `${rect.left - bounds.left}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
    exit.push({ original, copy });
  }
  return exit;
}

/**
 * Plays the exit: the headline fades, the rest stays put while an edge that travels with the
 * composer wipes it away. The edge is a masked frame sliding down with its content sliding up by
 * the same amount, so every step is a transform and nothing is laid out or painted again.
 * Without `wipes` everything fades: a view transition moves the composer on its own clock.
 */
function playHeroExit(
  overlay: HTMLElement,
  exit: HeroExit,
  composerBottom: number,
  timing: { readonly duration: number; readonly easing: string },
  wipes: boolean,
): HTMLElement | null {
  // The strip stays when the user keeps it in threads.
  const leaving = exit.filter(({ original }) => !original.isConnected);
  const page = overlay.parentElement?.getBoundingClientRect();
  if (leaving.length === 0 || !page) return null;
  const element = (className: string) => {
    const created = overlay.ownerDocument.createElement("div");
    created.className = className;
    return created;
  };
  const layer = element("pointer-events-none absolute inset-0 z-10 overflow-hidden");
  layer.setAttribute("aria-hidden", "true");
  layer.inert = true;
  const frame = element("absolute inset-x-0 top-0 overflow-hidden");
  const still = element("absolute inset-x-0 top-0");
  const blur = element("absolute top-0 backdrop-blur-sm");
  // Starts behind the composer and runs past the page's end, or the slow landing would leave a
  // blurred rest in the space below the composer.
  const from = composerBottom - page.top - WIPE_FADE_PX;
  const to = page.height + WIPE_OVERRUN_PX;
  frame.style.height = `${to - from}px`;
  frame.style.maskImage = `linear-gradient(transparent, black ${WIPE_FADE_PX}px)`;
  still.style.height = `${to}px`;
  blur.style.height = `${WIPE_BLUR_PX}px`;
  blur.style.maskImage = `linear-gradient(black ${WIPE_FADE_PX}px, transparent)`;
  let last: Animation | null = null;
  for (const { copy } of leaving) {
    if (wipes && copy.dataset.draftHeroExit !== "fade") {
      still.append(copy);
      // The overview comes last and is the widest. Past its sides is the docked details panel.
      blur.style.left = copy.style.left;
      blur.style.width = copy.style.width;
      continue;
    }
    layer.append(copy);
    last = copy.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: Math.min(timing.duration, EXIT_FADE_MS),
      easing: "ease-out",
      fill: "forwards",
    });
  }
  overlay.before(layer);
  if (still.childElementCount > 0) {
    frame.append(still);
    layer.append(frame, blur);
    const slide = (target: HTMLElement, start: number, end: number) =>
      target.animate(
        [
          { transform: `translate3d(0, ${start}px, 0)` },
          { transform: `translate3d(0, ${end}px, 0)` },
        ],
        { ...timing, fill: "forwards" },
      );
    slide(still, -from, -to);
    slide(blur, from, to);
    last = slide(frame, from, to);
  }
  const remove = () => layer.remove();
  last?.finished.then(remove, remove);
  return layer;
}

export function useDraftHeroLayoutTransition(
  isDraftHeroState: boolean,
  animationsActive: boolean,
  animationDurationMs: number,
) {
  const transitionGroupRef = useRef<HTMLDivElement | null>(null);
  const composerAnchorRef = useRef<HTMLDivElement | null>(null);
  const previousStateRef = useRef(isDraftHeroState);
  const previousComposerRectRef = useRef<DOMRect | null>(null);
  const animationRef = useRef<Animation | null>(null);
  const capturedExitRef = useRef<HeroExit | null>(null);
  const shownExitRef = useRef<HTMLElement | null>(null);
  const captureComposerRect = useStableCallback(() => {
    previousComposerRectRef.current = composerAnchorRef.current?.getBoundingClientRect() ?? null;
    const overlay = transitionGroupRef.current?.parentElement;
    capturedExitRef.current =
      overlay && animationsActive ? copyHeroExit(overlay, mobileComposerTransitionActive()) : null;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the committed composer rect and starts a FLIP Web Animation before paint
  useLayoutEffect(() => {
    animationRef.current?.cancel();
    animationRef.current = null;
    shownExitRef.current?.remove();
    shownExitRef.current = null;
    const capturedExit = capturedExitRef.current;
    capturedExitRef.current = null;

    const transitionGroup = transitionGroupRef.current;
    const overlay = transitionGroup?.parentElement;
    const nextComposerRect = composerAnchorRef.current?.getBoundingClientRect() ?? null;
    const previousComposerRect = previousComposerRectRef.current;
    const stateChanged = previousStateRef.current !== isDraftHeroState;
    previousStateRef.current = isDraftHeroState;
    previousComposerRectRef.current = nextComposerRect;
    if (
      !stateChanged ||
      !animationsActive ||
      !transitionGroup ||
      !overlay ||
      !previousComposerRect ||
      !nextComposerRect ||
      typeof transitionGroup.animate !== "function"
    ) {
      return;
    }

    const timing = {
      duration: draftHeroTravelDurationMs(animationDurationMs),
      easing: DRAFT_HERO_TRANSITION_EASING,
    };
    // A composer scrolled far above the page enters from its edge, not from hundreds of pixels away.
    const page = overlay.parentElement;
    const pageTop = page?.getBoundingClientRect().top ?? 0;
    const fromTop = Math.max(previousComposerRect.top, pageTop - nextComposerRect.height);
    if (capturedExit && !isDraftHeroState) {
      const surface = composerAnchorRef.current?.querySelector("[data-chat-composer-main-surface]");
      const surfaceBottom = (surface?.getBoundingClientRect() ?? nextComposerRect).bottom;
      const composerBottom = fromTop + surfaceBottom - nextComposerRect.top;
      shownExitRef.current = playHeroExit(
        overlay,
        capturedExit,
        composerBottom,
        timing,
        !mobileComposerTransitionActive(),
      );
    }

    if (mobileComposerTransitionActive()) return;
    const translateX = previousComposerRect.left - nextComposerRect.left;
    const translateY = fromTop - nextComposerRect.top;
    if (Math.abs(translateX) < 0.5 && Math.abs(translateY) < 0.5) return;
    const animation = transitionGroup.animate(
      [
        { transform: `translate3d(${translateX}px, ${translateY}px, 0)` },
        { transform: "translate3d(0, 0, 0)" },
      ],
      timing,
    );
    // The hero's scroller clipped it there; without one it would cross the header.
    const clip =
      fromTop < pageTop
        ? page?.animate([{ overflow: "clip" }, { overflow: "clip" }], { duration: timing.duration })
        : undefined;
    animation.id = DRAFT_HERO_TRANSITION_ANIMATION_ID;
    animationRef.current = animation;
    void animation.finished
      .catch(() => undefined)
      .then(() => {
        clip?.cancel();
        if (animationRef.current === animation) animationRef.current = null;
      });
  }, [animationDurationMs, animationsActive, isDraftHeroState]);

  return { transitionGroupRef, composerAnchorRef, captureComposerRect } as const;
}

function mobileComposerTransitionActive() {
  return (
    typeof document !== "undefined" &&
    document.documentElement.dataset.mobileComposerRouteTransition === "true"
  );
}
