import { describe, expect, it } from "vite-plus/test";

import {
  FOLLOWING,
  navigationReleasesFollow,
  nextListOpening,
  transitionTimelineFollow,
  type TimelineFollow,
  type TimelineListOpening,
} from "./timelineViewport";

describe("nextListOpening", () => {
  const unmounted: TimelineListOpening = { mounted: false };

  it("drops the opening once the list shows another thread, even after returning", () => {
    const switched = nextListOpening({ mounted: true, identity: "a" }, true, "b");
    expect(switched).toEqual({ mounted: true, identity: null });
    expect(nextListOpening(switched, true, "a")).toBe(switched);
  });

  it("records a fresh opening after the list unmounts and remounts", () => {
    const gone = nextListOpening({ mounted: true, identity: null }, false, "b");
    expect(gone).toEqual(unmounted);
    expect(nextListOpening(gone, true, "b")).toEqual({ mounted: true, identity: "b" });
  });
});

describe("transitionTimelineFollow", () => {
  const releasedAtEnd: TimelineFollow = { mode: "released", atEnd: true };
  const releasedAway: TimelineFollow = { mode: "released", atEnd: false };
  const reached = { type: "reachedEnd", returned: false, selecting: false } as const;

  it("releases on navigation and stays released", () => {
    expect(transitionTimelineFollow(FOLLOWING, { type: "navigated" })).toEqual(releasedAtEnd);
    expect(transitionTimelineFollow(releasedAway, { type: "navigated" })).toBe(releasedAway);
  });

  it("ignores the end band flicker while following", () => {
    expect(transitionTimelineFollow(FOLLOWING, { type: "leftEnd" })).toBe(FOLLOWING);
  });

  it("re-arms only after the released view leaves the end and comes back", () => {
    expect(transitionTimelineFollow(releasedAtEnd, reached)).toBe(releasedAtEnd);
    const away = transitionTimelineFollow(releasedAtEnd, { type: "leftEnd" });
    expect(away).toEqual(releasedAway);
    expect(transitionTimelineFollow(away, reached)).toBe(FOLLOWING);
  });

  it("holds still for a text selection, then goes on only if the end stayed in view", () => {
    const held = transitionTimelineFollow(FOLLOWING, { type: "selected" });
    expect(transitionTimelineFollow(held, { type: "deselected" })).toBe(FOLLOWING);
    expect(transitionTimelineFollow(held, { type: "followEnd" })).toBe(FOLLOWING);
    for (const [event, released] of [
      [{ type: "leftEnd" }, releasedAway],
      [{ type: "navigated" }, releasedAtEnd],
    ] as const) {
      const after = transitionTimelineFollow(held, event);
      expect(after).toEqual(released);
      expect(transitionTimelineFollow(after, { type: "deselected" })).toBe(after);
    }
    expect(transitionTimelineFollow(releasedAway, { ...reached, selecting: true })).toEqual(held);
  });
});

describe("navigationReleasesFollow", () => {
  const viewport = (contentScrollsUp: boolean, awayFromEnd: boolean) => ({
    contentScrollsUp: () => contentScrollsUp,
    awayFromEnd: () => awayFromEnd,
  });

  it("releases on upward input only when the content can scroll up", () => {
    const up = { source: "wheel", direction: "up" } as const;
    expect(navigationReleasesFollow(up, viewport(true, false))).toBe(true);
    expect(navigationReleasesFollow(up, viewport(false, true))).toBe(false);
    expect(
      navigationReleasesFollow({ source: "wheel", direction: "down" }, viewport(true, true)),
    ).toBe(false);
  });

  it("releases on downward keys, touch and row clicks only away from the end", () => {
    const down = { source: "key", key: "PageDown", direction: "down" } as const;
    expect(navigationReleasesFollow(down, viewport(true, false))).toBe(false);
    expect(navigationReleasesFollow(down, viewport(false, true))).toBe(true);
    expect(navigationReleasesFollow({ source: "touch" }, viewport(true, false))).toBe(false);
    expect(
      navigationReleasesFollow({ source: "pointer", onScrollbar: false }, viewport(true, false)),
    ).toBe(false);
    expect(
      navigationReleasesFollow({ source: "pointer", onScrollbar: true }, viewport(true, false)),
    ).toBe(true);
  });
});
