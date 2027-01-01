import { useLayoutEffect, useRef, useState, type ComponentProps, type CSSProperties } from "react";
import { useStore } from "zustand";
import { ChatCanvasContext, ChatCanvasTimelineContext } from "./ChatCanvasContext";
import type { ChatCanvasPreview } from "./chatCanvasLayout";
import {
  resolveCardLaneAnchor,
  resolveChatCanvasModel,
  selectCanvasMeasurements,
  type ChatCanvasMeasurements,
  type ChatCanvasStore,
} from "./canvasStore";
import { selectThreadPanelOpen, useRightPanelStore } from "../../rightPanelStore";
import { observeResize } from "../../lib/observeResize";
import { usePanelAnimationSettings, usePanelPresence } from "../../panelAnimations";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

function panelWidthTransitions(element: HTMLElement) {
  const panels = element
    .closest("[data-panel-animations]")
    ?.querySelectorAll('[data-slot="sidebar-gap"], [data-preview-panel-mode="inline"]');
  return Array.from(panels ?? []).flatMap((panel) =>
    panel
      .getAnimations()
      .filter(
        (animation): animation is CSSTransition =>
          animation instanceof CSSTransition &&
          animation.transitionProperty === "width" &&
          animation.playState === "running",
      ),
  );
}

// Sample only the layout panels; seeking unrelated transitions can change their lifecycle.
function measureTransitionWidths(element: HTMLElement, transitions: CSSTransition[]) {
  if (transitions.length === 0) return null;
  const times = transitions.map((animation) => animation.currentTime);
  const endTimes = transitions.map((animation) =>
    Number(animation.effect?.getComputedTiming().endTime ?? 0),
  );
  // Opposite panel transitions can reach their narrowest points at different times.
  transitions.forEach((animation, index) => {
    animation.currentTime = 0;
    const startWidth = element.clientWidth;
    animation.currentTime = endTimes[index] ?? 0;
    if (startWidth < element.clientWidth) animation.currentTime = 0;
  });
  const narrowestWidth = element.clientWidth;
  transitions.forEach((animation, index) => {
    animation.currentTime = endTimes[index] ?? 0;
  });
  const endWidth = element.clientWidth;
  transitions.forEach((animation, index) => {
    animation.currentTime = times[index] ?? null;
  });
  return { transitions, narrowestWidth, endWidth };
}

export function ChatCanvas({
  store,
  threadRef,
  preview,
  composerOverlayElement,
  detailsCardTopInset = 0,
  rightPanelOpen,
  children,
  ...props
}: Omit<ComponentProps<"div">, "className" | "style" | "ref"> & {
  store: ChatCanvasStore;
  /** Beside the canvas, so it decides which remembered width the first layout uses. */
  rightPanelOpen: boolean;
  /** The thread whose details card sits on the canvas; other threads' measurements are stale. */
  threadRef: ScopedThreadRef | null;
  /** The thread's mini player while it renders on this canvas. */
  preview: ChatCanvasPreview | null;
  composerOverlayElement: HTMLElement | null;
  detailsCardTopInset?: number;
}) {
  const elementRef = useRef<HTMLDivElement | null>(null);
  const widthProbeRef = useRef<HTMLDivElement | null>(null);
  const htmlPreviewWidthProbeRef = useRef<HTMLDivElement | null>(null);
  const detailsCardWidthProbeRef = useRef<HTMLDivElement | null>(null);
  const [timelineElement, registerTimeline] = useState<HTMLElement | null>(null);
  const [timelineEnd, registerTimelineEnd] = useState<HTMLElement | null>(null);
  const measurements = useStore(store, (state) => selectCanvasMeasurements(state, rightPanelOpen));
  const detailsCardMeasurement = useStore(store, (state) => state.detailsCardMeasurement);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes canvas, find bar and timeline resizes and writes the measurements to the canvas store
  useLayoutEffect(() => {
    const element = elementRef.current;
    const probe = widthProbeRef.current;
    const htmlPreviewProbe = htmlPreviewWidthProbeRef.current;
    const detailsCardProbe = detailsCardWidthProbeRef.current;
    if (!element || !probe || !htmlPreviewProbe || !detailsCardProbe) return;
    const findBar =
      detailsCardTopInset > 0 ? element.querySelector<HTMLElement>("[data-thread-find-bar]") : null;
    let disposed = false;
    // Seeking forces layout, so it runs once when a transition starts, not every frame.
    let transitionWidths:
      | (NonNullable<ReturnType<typeof measureTransitionWidths>> &
          NonNullable<ChatCanvasMeasurements["transition"]>)
      | null = null;
    const measure = () => {
      const width = element.clientWidth;
      const transitions = panelWidthTransitions(element);
      if (
        transitions.length !== (transitionWidths?.transitions.length ?? 0) ||
        transitions.some((animation, index) => animation !== transitionWidths?.transitions[index])
      ) {
        const sampled = measureTransitionWidths(element, transitions);
        // Toggling the right panel restarts this effect, so what a replaced transition was doing
        // comes from the store. The new one starts from the frame it interrupted.
        const previous = store.getState().measurements;
        const settling = sampled && {
          ...sampled,
          narrowestWidth: previous.transition
            ? Math.min(sampled.narrowestWidth, previous.narrowestWidth ?? previous.width)
            : sampled.narrowestWidth,
          // A canvas that mounts mid-transition has no earlier frame; it starts where it will end.
          from: resolveCardLaneAnchor(
            previous.width > 0 ? previous : { ...previous, width: sampled.endWidth },
          ),
        };
        transitionWidths = settling;
        // The last resize can arrive while the transitions still count as running.
        if (settling) {
          void Promise.allSettled(settling.transitions.map((animation) => animation.finished)).then(
            () => {
              if (disposed || transitionWidths !== settling) return;
              measure();
            },
          );
        }
      }
      const canvasBounds = element.getBoundingClientRect();
      const findBarBounds = findBar?.getBoundingClientRect();
      const styles = getComputedStyle(probe);
      store.getState().setMeasurements(
        {
          findBar:
            detailsCardTopInset > 0
              ? {
                  left: findBarBounds ? findBarBounds.left - canvasBounds.left : 0,
                  right: findBarBounds ? findBarBounds.right - canvasBounds.left : 0,
                  bottom: findBarBounds ? findBarBounds.bottom - canvasBounds.top : 0,
                }
              : null,
          width,
          narrowestWidth: transitionWidths?.narrowestWidth ?? width,
          ...(transitionWidths && {
            transition: { from: transitionWidths.from, endWidth: transitionWidths.endWidth },
          }),
          height: element.clientHeight,
          padding: Number.parseFloat(styles.paddingLeft),
          maxChatWidth: Number.parseFloat(styles.width),
          maxHtmlPreviewWidth: Number.parseFloat(getComputedStyle(htmlPreviewProbe).width),
          minChatWidth: Number.parseFloat(styles.minWidth),
          detailsCardWidth: Number.parseFloat(getComputedStyle(detailsCardProbe).width),
          composerHeight: composerOverlayElement?.getBoundingClientRect().height ?? 0,
          timelineGutter: timelineElement
            ? (timelineElement.offsetWidth - timelineElement.clientWidth) / 2
            : 0,
        },
        rightPanelOpen,
      );
    };
    measure();
    const observed: Element[] = [element, probe, htmlPreviewProbe, detailsCardProbe];
    if (findBar) observed.push(findBar);
    if (timelineElement) observed.push(timelineElement);
    const stopObserving = observeResize(observed, measure);
    const stopObservingComposer = composerOverlayElement
      ? observeResize([composerOverlayElement], () => {
          store
            .getState()
            .setComposerHeight(
              composerOverlayElement.getBoundingClientRect().height,
              rightPanelOpen,
            );
        })
      : null;
    return () => {
      disposed = true;
      stopObserving();
      stopObservingComposer?.();
    };
  }, [store, composerOverlayElement, timelineElement, detailsCardTopInset, rightPanelOpen]);
  const detailsCardInlineOpen = useRightPanelStore((state) =>
    threadRef === null
      ? false
      : selectThreadPanelOpen(state.threadPanelVisibilityByThreadKey, threadRef, "inline"),
  );
  const model = resolveChatCanvasModel({
    measurements,
    detailsCardMeasurement,
    threadRef,
    preview,
    detailsCardInlineOpen,
  });
  const placement = model.detailsCardPlacement;
  const { active: panelAnimationsActive, durationMs: panelAnimationDurationMs } =
    usePanelAnimationSettings();
  // Presence follows the user's toggle, not the placement: a card that leaves and regains its
  // column during a panel transition keeps the room the chat already made for it.
  const detailsDockPresence = usePanelPresence(
    detailsCardInlineOpen,
    true,
    panelAnimationsActive,
    threadRef && `${threadRef.environmentId}:${threadRef.threadId}`,
    panelAnimationDurationMs,
  );
  const detailsDock =
    placement && detailsDockPresence.present
      ? detailsCardInlineOpen
        ? ("open" as const)
        : ("closing" as const)
      : null;
  const context = {
    container: model.container,
    lane: model.lane,
    layout: model.layout,
    previewKey: preview?.key ?? null,
    measureDetailsCard: store.getState().measureDetailsCard,
    detailsCardTopInset: model.detailsCardTopInset,
    preferredDetailsCard: model.preferredDetailsCard,
    detailsCardPlacement: placement,
    detailsDock,
  };
  const { layout } = context;
  const dockedDetails = detailsDock ? placement : null;
  // What makes room for the docked card scales with one progress that transitions on the chat
  // column when data-details-open flips, so the card, its fill and the chat lane move together.
  const docked = dockedDetails ? model.resolveDockedLayouts() : null;
  const lerp = (closed: number, open: number) =>
    closed === open
      ? `${closed}px`
      : `calc(${closed}px + ${open - closed}px * var(--chat-details-dock-progress))`;
  const wideHtmlPreview = ({ chat, htmlPreview }: typeof layout) => htmlPreview.width > chat.width;
  // A preview lane no wider than the chat is auto-sized, which is the chat's own span.
  const htmlPreviewSpan = (end: typeof layout) =>
    wideHtmlPreview(end) ? end.htmlPreview : end.chat;
  const frame = layout.overlapsChat ? layout.frame : null;
  const height = model.container.height;
  // A floating preview over the lower half of the chat covers the timeline's last rows.
  const previewEndInset =
    !frame || frame.y + frame.height / 2 < height / 2 ? null : Math.ceil(height - frame.y);
  const timelineContext = {
    previewEndInset,
    registerTimeline,
    timelineElement,
    registerTimelineEnd,
    timelineEnd,
  };
  // While docked the chat lane's left edge is not linear in the progress (it stops at the canvas
  // padding), so the lane's canvas position interpolates and CSS subtracts the chat's live edge.
  const dockedHtmlPreview =
    docked && (wideHtmlPreview(docked.closed) || wideHtmlPreview(docked.open))
      ? { closed: htmlPreviewSpan(docked.closed), open: htmlPreviewSpan(docked.open) }
      : null;
  const htmlPreviewLane: Record<`--${string}`, string> | null = dockedHtmlPreview
    ? {
        "--html-preview-lane-left": lerp(
          dockedHtmlPreview.closed.left,
          dockedHtmlPreview.open.left,
        ),
        "--html-preview-lane-width": lerp(
          dockedHtmlPreview.closed.width,
          dockedHtmlPreview.open.width,
        ),
      }
    : !docked && wideHtmlPreview(layout)
      ? {
          "--html-preview-lane-offset": `${layout.htmlPreview.left - layout.chat.left}px`,
          "--html-preview-lane-width": `${layout.htmlPreview.width}px`,
        }
      : null;
  return (
    <ChatCanvasContext value={context}>
      <div
        {...props}
        ref={elementRef}
        data-chat-canvas
        data-preview-overlaps-chat={layout.overlapsChat || undefined}
        data-details-open={detailsCardInlineOpen || undefined}
        data-details-docked={detailsDock ?? undefined}
        data-docked-html-preview={dockedHtmlPreview ? true : undefined}
        className="relative flex min-h-0 min-w-0 flex-1 flex-col"
        style={
          {
            "--chat-timeline-gutter": `${measurements.timelineGutter}px`,
            "--chat-lane-inset-start": docked
              ? lerp(docked.closed.chat.insetStart, docked.open.chat.insetStart)
              : `${layout.chat.insetStart}px`,
            "--chat-lane-inset-end": docked
              ? lerp(docked.closed.chat.insetEnd, docked.open.chat.insetEnd)
              : model.chatLaneInsetEnd,
            "--chat-details-panel-width": `${dockedDetails?.width ?? 0}px`,
            "--chat-details-dock-width":
              "calc(var(--chat-details-panel-width) * var(--chat-details-dock-progress))",
            "--chat-details-find-inset": dockedDetails
              ? "calc(1.5rem * var(--chat-details-dock-progress))"
              : "0px",
            "--chat-details-dock-bottom": `${Math.round(dockedDetails ? dockedDetails.y + dockedDetails.height : 0)}px`,
            ...htmlPreviewLane,
          } as CSSProperties
        }
      >
        <div
          ref={widthProbeRef}
          aria-hidden
          className="pointer-events-none invisible absolute h-0 w-(--chat-content-max-width) min-w-[40rem] box-content ps-3 sm:ps-12"
        />
        <div
          ref={htmlPreviewWidthProbeRef}
          aria-hidden
          className="pointer-events-none invisible absolute h-0 w-(--html-preview-max-width)"
        />
        <div
          ref={detailsCardWidthProbeRef}
          aria-hidden
          className="pointer-events-none invisible absolute h-0 w-(--thread-details-panel-width)"
        />
        <ChatCanvasTimelineContext value={timelineContext}>{children}</ChatCanvasTimelineContext>
      </div>
    </ChatCanvasContext>
  );
}
