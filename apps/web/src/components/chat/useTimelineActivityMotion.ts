import { useLayoutEffect, useRef, type RefObject } from "react";
import type { LegendListRef } from "@legendapp/list/react";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

function activityKey(row: MessagesTimelineRow) {
  switch (row.kind) {
    case "message":
      return row.message.role === "assistant" && row.message.streaming ? "reply" : undefined;
    case "thinking":
      return row.label ?? row.kind;
    case "work-live":
      return `${row.entry.id}:${row.thought?.id ?? ""}:${row.active}:${row.expanded}`;
    case "work":
      return row.groupedEntries.at(-1)?.id;
    case "turn-fold":
    case "work-toggle":
      return `${row.kind}:${row.expanded}`;
    default:
      return undefined;
  }
}

export function useTimelineActivityMotion(
  listRef: RefObject<LegendListRef | null>,
  rows: readonly MessagesTimelineRow[],
  enabled: boolean,
  working: boolean,
  threadKey: string,
) {
  // Only changes to live work trigger motion. Mounting a recycled cell, paging
  // history or extending a thought in place doesn't constitute a new activity.
  const previous = useRef<{
    activity: Map<string, string>;
    working: boolean;
    threadKey: string;
  } | null>(null);
  const animations = useRef(new Map<HTMLElement, Animation>());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel outstanding animations when the list unmounts.
  useLayoutEffect(() => {
    const running = animations.current;
    return () => {
      for (const animation of running.values()) animation.cancel();
      running.clear();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Compare the visible row positions across LegendList's layout commit.
  useLayoutEffect(() => {
    const before = previous.current;
    if (!enabled || before?.threadKey !== threadKey) {
      for (const animation of animations.current.values()) animation.cancel();
      animations.current.clear();
      previous.current = null;
      if (!enabled) return;
    }
    const activity = new Map<string, string>();
    for (const row of rows.slice(-10)) {
      const key = activityKey(row);
      if (key !== undefined) activity.set(row.id, key);
    }
    previous.current = { activity, working, threadKey };
    if (!before || before.threadKey !== threadKey) return;
    const changed = new Set<string>();
    for (const [id, key] of activity) {
      if (before.activity.get(id) !== key) changed.add(id);
    }
    if (!changed.size && activity.size === before.activity.size) return;
    if (!working && !before.working && ![...changed].some((id) => before.activity.has(id))) return;
    const list = listRef.current;
    const node: HTMLElement | null = list?.getScrollableNode() ?? null;
    const view = node?.ownerDocument.defaultView;
    if (!node || !list || !view || view.document.hidden) return;
    const state = list.getState();
    // LegendList clips each cell, so move its outer box. Match by row ID because
    // the same box can hold a different row on the next frame.
    const positions = new Map<string, number>();
    for (let index = state.start; index <= state.end; index++) {
      const element: HTMLElement | undefined = state.elementAtIndex(index);
      const id =
        element?.querySelector<HTMLElement>("[data-timeline-row-id]")?.dataset.timelineRowId;
      if (element && id) positions.set(id, element.offsetTop);
    }
    const start = node.scrollTop;
    const frame = view.requestAnimationFrame(() => {
      const next = list.getState();
      const clamp = Math.min(0, node.scrollHeight - node.clientHeight - start);
      for (let index = next.start; index <= next.end; index++) {
        const element: HTMLElement | undefined = next.elementAtIndex(index);
        const id = rows[index]?.id;
        if (
          !element ||
          !id ||
          element.querySelector<HTMLElement>("[data-timeline-row-id]")?.dataset.timelineRowId !== id
        )
          continue;
        const running = animations.current;
        if (running.has(element)) continue;
        const row = rows[index];
        const existingGroup =
          before.activity.has(id) &&
          (row?.kind === "work-toggle" ||
            row?.kind === "turn-fold" ||
            (row?.kind === "work" && row.isExpandedToolGroup));
        const entering = changed.has(id) && !existingGroup;
        const oldTop = positions.get(id);
        const shift = oldTop === undefined ? 0 : oldTop - element.offsetTop + clamp;
        if (!entering && (Math.abs(shift) < 1 || Math.abs(shift) > node.clientHeight)) continue;
        // A translated last row must not extend the scroll range during a fold.
        let offset = Math.max(-12, shift);
        if (entering) offset = row?.kind === "message" ? 0 : 5;
        if (offset > 0) {
          const end = node.getBoundingClientRect().top + node.scrollHeight - node.scrollTop;
          offset = Math.min(offset, Math.max(0, end - element.getBoundingClientRect().bottom));
        }
        const animation = element.animate(
          [
            {
              translate: `0 ${offset}px`,
              opacity: entering ? 0.35 : 1,
            },
            { translate: "0 0", opacity: 1 },
          ],
          { duration: 180, easing: "cubic-bezier(.22,.75,.25,1)" },
        );
        running.set(element, animation);
        animation.onfinish = animation.oncancel = () => {
          if (running.get(element) === animation) running.delete(element);
        };
      }
    });
    return () => view.cancelAnimationFrame(frame);
  }, [enabled, listRef, rows, threadKey, working]);
}
