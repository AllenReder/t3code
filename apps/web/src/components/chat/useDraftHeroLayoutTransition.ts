import { useStableCallback } from "../../hooks/useStableCallback";
import { useLayoutEffect, useRef } from "react";
import {
  DRAFT_HERO_TRANSITION_ANIMATION_ID,
  DRAFT_HERO_TRANSITION_EASING,
  draftHeroTravelDurationMs,
} from "./draftHeroTransition";

const EXIT_FADE_MS = 80;
const TIMELINE_REVEAL_MS = 100;
// The wipe starts just behind the composer's lower edge and ends just below it.
const WIPE_ABOVE_EDGE_PX = 16;
const WIPE_FADE_PX = 56;
const WIPE_BLUR_PX = 112;
// By now the composer has all but landed, and what is left of the cards lies below it.
const WIPE_REST_FADE_AT = 0.6;

const COMPOSER_SHELL_SELECTOR = '[data-slot="composer-shell"]';
const STRIP_SELECTOR = '[data-slot="composer-context-strip"]';
const EXIT_SELECTOR = `[data-draft-hero-exit], ${STRIP_SELECTOR}`;

interface HeroPart {
  readonly element: HTMLElement;
  readonly rect: DOMRect;
}

interface HeroTransition {
  readonly animations: Animation[];
  readonly layer: HTMLElement | null;
}

/**
 * Puts the parts React just unmounted back at their place on screen, inert, and plays them out.
 * Their own nodes, so the send copies nothing. The wipe is a masked frame sliding down with its
 * content sliding up by the same amount: every step is a transform, with no layout or repaint.
 */
function playHeroExit(
  canvas: HTMLElement,
  overlay: HTMLElement,
  parts: ReadonlyArray<HeroPart>,
  edge: { readonly from: number; readonly to: number },
  timing: { readonly duration: number; readonly easing: string },
  wipes: boolean,
): HeroTransition {
  const page = canvas.getBoundingClientRect();
  const animations: Animation[] = [];
  const box = (className: string) => {
    const created = canvas.ownerDocument.createElement("div");
    created.className = className;
    return created;
  };
  const layer = box("pointer-events-none absolute inset-0 z-10 overflow-hidden");
  layer.setAttribute("aria-hidden", "true");
  layer.inert = true;
  const frame = box("absolute inset-x-0 overflow-hidden");
  const still = box("absolute inset-x-0");
  const blur = box("absolute backdrop-blur-sm");
  for (const { element, rect } of parts) {
    const isStrip = element.matches(STRIP_SELECTOR);
    // A view transition's picture of the old composer already shows the strip.
    if (isStrip && !wipes) continue;
    const place = {
      position: "absolute",
      top: `${rect.top - page.top}px`,
      left: `${rect.left - page.left}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    };
    // The strip's container queries and variables come from the shell around it.
    const shell = isStrip
      ? overlay.querySelector(COMPOSER_SHELL_SELECTOR)?.cloneNode(false)
      : undefined;
    const placed = (shell ?? element) as HTMLElement;
    if (shell) shell.appendChild(element);
    Object.assign(placed.style, place);
    if (wipes && element.dataset.draftHeroExit !== "fade") {
      still.append(placed);
      // The overview comes last and is the widest. Past its sides is the docked details panel.
      Object.assign(blur.style, { left: place.left, width: place.width });
      continue;
    }
    layer.append(placed);
    animations.push(
      placed.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: Math.min(timing.duration, EXIT_FADE_MS),
        easing: "ease-out",
        fill: "forwards",
      }),
    );
  }
  if (still.childElementCount > 0) {
    const top = edge.from - page.top - WIPE_ABOVE_EDGE_PX;
    frame.style.top = blur.style.top = `${top}px`;
    frame.style.height = `${page.height - top}px`;
    frame.style.maskImage = `linear-gradient(transparent, black ${WIPE_FADE_PX}px)`;
    still.style.top = `${-top}px`;
    blur.style.height = `${WIPE_BLUR_PX}px`;
    blur.style.maskImage = `linear-gradient(black ${WIPE_FADE_PX}px, transparent)`;
    frame.append(still);
    layer.append(frame, blur);
    const travel = edge.to - edge.from;
    const slide = (target: HTMLElement, distance: number) =>
      target.animate(
        [{ transform: "translate3d(0, 0, 0)" }, { transform: `translate3d(0, ${distance}px, 0)` }],
        { ...timing, fill: "forwards" },
      );
    const fadeRest = (target: HTMLElement) =>
      target.animate([{ opacity: 1 }, { opacity: 0 }], {
        delay: timing.duration * WIPE_REST_FADE_AT,
        duration: timing.duration * (1 - WIPE_REST_FADE_AT),
        fill: "forwards",
      });
    animations.push(
      slide(frame, travel),
      slide(still, -travel),
      slide(blur, travel),
      fadeRest(frame),
      fadeRest(blur),
    );
  }
  overlay.before(layer);
  return { animations, layer };
}

/** The thread's first rows land where the headline is, so they show up only once it is gone. */
function revealConversation(conversation: HTMLElement, duration: number): Animation {
  const fadeMs = Math.min(duration, EXIT_FADE_MS);
  const revealMs = fadeMs + TIMELINE_REVEAL_MS;
  return conversation.animate(
    [{ opacity: 0 }, { opacity: 0, offset: fadeMs / revealMs }, { opacity: 1 }],
    revealMs,
  );
}

function measureComposer(anchor: HTMLElement | null): DOMRect | null {
  const surface = anchor?.querySelector("[data-chat-composer-main-surface]") ?? anchor;
  return surface?.getBoundingClientRect() ?? null;
}

export function useDraftHeroLayoutTransition(
  threadKey: string | null,
  isDraftHeroState: boolean,
  animationsActive: boolean,
  animationDurationMs: number,
) {
  const transitionGroupRef = useRef<HTMLDivElement | null>(null);
  const composerAnchorRef = useRef<HTMLDivElement | null>(null);
  const conversationRef = useRef<HTMLDivElement | null>(null);
  const previousStateRef = useRef(isDraftHeroState);
  const previousThreadKeyRef = useRef(threadKey);
  const previousComposerRectRef = useRef<DOMRect | null>(null);
  const capturedPartsRef = useRef<ReadonlyArray<HeroPart>>([]);

  const captureComposerRect = useStableCallback(() => {
    if (!animationsActive) return;
    previousComposerRectRef.current = measureComposer(composerAnchorRef.current);
    const parts =
      transitionGroupRef.current?.parentElement?.querySelectorAll<HTMLElement>(EXIT_SELECTOR);
    capturedPartsRef.current = Array.from(parts ?? [], (element) => ({
      element,
      rect: element.getBoundingClientRect(),
    }));
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the committed composer rect and starts a FLIP Web Animation before paint
  useLayoutEffect(() => {
    const parts = capturedPartsRef.current.filter(({ element }) => !element.isConnected);
    capturedPartsRef.current = [];
    const previous = previousComposerRectRef.current;
    const next = animationsActive ? measureComposer(composerAnchorRef.current) : null;
    previousComposerRectRef.current = next;
    const sameThread = previousThreadKeyRef.current === threadKey;
    const stateChanged = previousStateRef.current !== isDraftHeroState;
    previousThreadKeyRef.current = threadKey;
    previousStateRef.current = isDraftHeroState;
    const group = transitionGroupRef.current;
    const overlay = group?.parentElement;
    const canvas = overlay?.parentElement;
    if (!sameThread || !stateChanged || !previous || !next || !group || !overlay || !canvas) return;
    if (typeof group.animate !== "function") return;

    const timing = {
      duration: draftHeroTravelDurationMs(animationDurationMs),
      easing: DRAFT_HERO_TRANSITION_EASING,
    };
    const viewTransition =
      document.documentElement.dataset.mobileComposerRouteTransition === "true";
    // The lower edge leads the wipe, so it is what stays put when the sent text leaves the composer
    // shorter. Scrolled far above the page, it enters from the page's top instead.
    const pageTop = canvas.getBoundingClientRect().top;
    const fromBottom = Math.max(previous.bottom, pageTop);
    const exit =
      parts.length > 0 && !isDraftHeroState
        ? playHeroExit(
            canvas,
            overlay,
            parts,
            { from: fromBottom, to: next.bottom },
            timing,
            !viewTransition,
          )
        : null;
    const animations = exit?.animations ?? [];
    if (exit && conversationRef.current) {
      animations.push(revealConversation(conversationRef.current, timing.duration));
    }

    const translateX = previous.left - next.left;
    const translateY = fromBottom - next.bottom;
    if (!viewTransition && (Math.abs(translateX) >= 0.5 || Math.abs(translateY) >= 0.5)) {
      const travel = group.animate(
        [
          { transform: `translate3d(${translateX}px, ${translateY}px, 0)` },
          { transform: "translate3d(0, 0, 0)" },
        ],
        timing,
      );
      travel.id = DRAFT_HERO_TRANSITION_ANIMATION_ID;
      animations.push(travel);
      // The hero's scroller clipped it there; without one it would cross the header.
      if (fromBottom - next.height < pageTop) {
        animations.push(canvas.animate({ overflow: ["clip", "clip"] }, timing));
      }
    }
    if (animations.length === 0) return;

    // Dropped once played, so an idle thread does not keep the unmounted hero alive.
    let transition: HeroTransition | null = { animations, layer: exit?.layer ?? null };
    const end = () => {
      for (const animation of transition?.animations ?? []) animation.cancel();
      transition?.layer?.remove();
      transition = null;
    };
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(end);
    return end;
  }, [animationDurationMs, animationsActive, isDraftHeroState, threadKey]);

  return { transitionGroupRef, composerAnchorRef, conversationRef, captureComposerRect } as const;
}
