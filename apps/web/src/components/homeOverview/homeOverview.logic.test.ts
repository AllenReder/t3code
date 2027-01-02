import { EnvironmentId, RunId, ScheduledTaskId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import type {
  ThreadPullRequestLink,
  ThreadPullRequestSnapshot,
} from "@t3tools/contracts/threadPullRequest";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture, type ThreadFixtureOverrides } from "../../test-fixtures";
import {
  classifyHomeThreads,
  collectHomePullRequests,
  isScheduledRunUnderWay,
} from "./homeOverview.logic";

const NOW = "2026-06-20T12:00:00.000Z";

describe("collectHomePullRequests", () => {
  const link = (
    snapshot: Pick<ThreadPullRequestSnapshot, "state" | "syncedAt"> | null,
    source: ThreadPullRequestLink["source"] = "created",
  ): ThreadPullRequestLink => ({
    host: "github.com",
    repository: "acme/shop",
    number: 7,
    url: "https://github.com/acme/shop/pull/7",
    source,
    linkedAt: NOW,
    stack: null,
    snapshot: snapshot && {
      title: "Add carts",
      headBranch: "carts" as never,
      baseBranch: "main" as never,
      isDraft: false,
      updatedAt: NOW,
      ...snapshot,
    },
  });
  const on = (machine: string, pullRequest: ThreadPullRequestLink, rest = {}) =>
    makeThreadFixture({
      environmentId: EnvironmentId.make(machine),
      id: ThreadId.make(`thread-${machine}`),
      pullRequests: [pullRequest],
      ...rest,
    } as ThreadFixtureOverrides);
  const staleOpen = on("a", link({ state: "open", syncedAt: "2026-06-01T00:00:00.000Z" }));
  const merged = { state: "merged", syncedAt: "2026-06-02T00:00:00.000Z" } as const;

  it.each([
    ["merged on another machine since", on("b", link(merged)), []],
    ["merged, seen only by an archived thread", on("b", link(merged), { archivedAt: NOW }), []],
    ["merged, seen only by a dismissed link", on("b", link(merged, "stack-dismissed")), []],
    ["never synced on another machine", on("b", link(null)), ["open"]],
    [
      "reopened since",
      on("b", link({ state: "open", syncedAt: "2026-06-03T00:00:00.000Z" })),
      ["open"],
    ],
  ] as const)("lists a pull request by its newest reading: %s", (_, other, states) => {
    for (const threads of [
      [staleOpen, other],
      [other, staleOpen],
    ]) {
      expect(collectHomePullRequests(threads, null).map((row) => row.link.snapshot?.state)).toEqual(
        states,
      );
    }
  });
});

describe("classifyHomeThreads", () => {
  const cardOf = (overrides: ThreadFixtureOverrides) => {
    const cards = classifyHomeThreads([makeThreadFixture(overrides)], { scope: null, now: NOW });
    return (
      cards.attention[0]?.kind ??
      (cards.running.length > 0 ? "running" : cards.completed.length > 0 ? "completed" : null)
    );
  };
  const ended = (status: "completed" | "interrupted") => ({
    runtime: null,
    latestRun: {
      runId: RunId.make("run-1"),
      status,
      requestedAt: "2026-06-20T10:00:00.000Z",
      startedAt: "2026-06-20T10:00:00.000Z",
      completedAt: "2026-06-20T10:05:00.000Z",
    } as never,
  });
  const before = "2026-06-20T09:00:00.000Z";
  const after = "2026-06-20T11:00:00.000Z";

  it("reports an unexpected stop until it has been seen, also in a thread never opened", () => {
    expect(cardOf({ ...ended("interrupted"), lastVisitedAt: null })).toBe("interrupted");
    expect(cardOf({ ...ended("interrupted"), lastVisitedAt: before })).toBe("interrupted");
    expect(cardOf({ ...ended("interrupted"), lastVisitedAt: after })).toBeNull();
  });

  it("keeps a plan that waits for the user after it was read, and drops an answered one", () => {
    const plan = {
      ...ended("completed"),
      interactionMode: "plan",
      hasActionableProposedPlan: true,
    } as const;
    expect(cardOf({ ...plan, lastVisitedAt: before })).toBe("plan");
    expect(cardOf({ ...plan, lastVisitedAt: after })).toBe("plan");
    expect(cardOf({ ...plan, lastVisitedAt: after, hasActionableProposedPlan: false })).toBeNull();
    expect(cardOf({ ...plan, lastVisitedAt: after, interactionMode: "default" })).toBeNull();
  });
});

it("blocks a second manual run until the task's last one has really ended", () => {
  const task = {
    id: ScheduledTaskId.make("task"),
    updatedAt: NOW,
    lastRunStatus: "succeeded",
  } as ScheduledTask;
  expect(isScheduledRunUnderWay(task, null)).toBe(false);
  expect(isScheduledRunUnderWay({ ...task, lastRunInProgress: true }, null)).toBe(true);
  expect(isScheduledRunUnderWay({ ...task, lastRunQueued: true }, null)).toBe(true);
  // Asked for, and the list has not caught up.
  expect(isScheduledRunUnderWay(task, NOW)).toBe(true);
});
