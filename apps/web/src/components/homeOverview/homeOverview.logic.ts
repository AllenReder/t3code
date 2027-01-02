import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  resolveThreadRequest,
} from "@t3tools/client-runtime/state/thread-status";
import { resolveThreadWorkingStartedAt } from "@t3tools/client-runtime/state/models";
import {
  threadPullRequestKeyOf,
  threadPullRequestsOf,
  visibleThreadPullRequests,
} from "@t3tools/client-runtime/thread-pull-requests";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import { reportedScheduledRunStatus, type ScheduledTask } from "@t3tools/contracts/scheduledTask";
import type { ServerProvider } from "@t3tools/contracts/server";
import type {
  ThreadPullRequestLink,
  ThreadPullRequestSnapshot,
} from "@t3tools/contracts/threadPullRequest";
import {
  collectHttpQuotaSources,
  collectLimitAccounts,
  type LimitAccount,
  type LimitPresentations,
  remainingPercent,
  sortUsageWindows,
} from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";

import { hasPlanReadyPrompt } from "../Sidebar.logic";

type Thread = EnvironmentThreadShell;

/** In order of urgency: what blocks an agent first, then what stopped on its own. */
const ATTENTION_KINDS = [
  "approval",
  "input",
  "action",
  "request",
  "plan",
  "failed",
  "limited",
  "interrupted",
] as const;
export type AttentionKind = (typeof ATTENTION_KINDS)[number];

export interface AttentionRow {
  readonly thread: Thread;
  readonly kind: AttentionKind;
  /** When it began waiting or stopped; null when the server does not say. */
  readonly since: string | null;
}

export interface HomeOverviewThreads {
  readonly attention: ReadonlyArray<AttentionRow>;
  readonly running: ReadonlyArray<Thread>;
  readonly completed: ReadonlyArray<Thread>;
}

const time = (value: string | null | undefined) => {
  const at = value == null ? Number.NaN : Date.parse(value);
  return Number.isNaN(at) ? 0 : at;
};

const inScope = (
  row: { readonly environmentId: EnvironmentId; readonly projectId: string },
  scope: ReadonlySet<string> | null,
) =>
  scope === null ||
  scope.has(scopedProjectKey(scopeProjectRef(row.environmentId, row.projectId as never)));

/**
 * A run that ended early without the user asking it to, such as on a provider crash, since the
 * last visit. A thread never opened counts, as it does for a failure: a scheduled run or an agent
 * can start one in the background. A run stopped by hand needs no attention.
 */
function hasUnseenInterruption(thread: Thread): boolean {
  const run = thread.latestRun;
  if (run?.status !== "interrupted" || thread.source.latestRunStopRequested === true) return false;
  return !thread.lastVisitedAt || time(run.completedAt) > time(thread.lastVisitedAt);
}

function attentionOf(thread: Thread): AttentionRow | null {
  const request = resolveThreadRequest(thread);
  if (request !== null) {
    const pending = thread.source.pendingRuntimeRequest;
    return {
      thread,
      kind: request,
      since: pending ? DateTime.formatIso(pending.createdAt) : (thread.pendingUserInputAt ?? null),
    };
  }
  const status = resolveThreadListRowStatus(thread);
  const stopped =
    status === "failed" || status === "limited"
      ? status
      : status !== "ready"
        ? null
        : hasUnseenInterruption(thread)
          ? "interrupted"
          : // Unlike a result, a plan keeps waiting once it has been read.
            hasPlanReadyPrompt(thread)
            ? "plan"
            : null;
  return stopped && { thread, kind: stopped, since: thread.latestRun?.completedAt ?? null };
}

/**
 * Sorts each listed thread into at most one card, in one pass: a thread that needs the user is
 * never also running or completed. `threads` carry the visit this device knows of.
 */
export function classifyHomeThreads(
  threads: ReadonlyArray<Thread>,
  options: { readonly scope: ReadonlySet<string> | null; readonly now: string },
): HomeOverviewThreads {
  const attention: AttentionRow[] = [];
  const running: Thread[] = [];
  const completed: Thread[] = [];
  for (const thread of threads) {
    if (
      thread.archivedAt !== null ||
      thread.settledOverride === "settled" ||
      !inScope(thread, options.scope) ||
      effectiveSnoozed(thread, { now: options.now })
    ) {
      continue;
    }
    const row = attentionOf(thread);
    if (row) attention.push(row);
    else if (resolveThreadListRowStatus(thread) !== "ready") running.push(thread);
    else if (hasUnseenCompletion(thread)) completed.push(thread);
  }
  const rank = (row: AttentionRow) => ATTENTION_KINDS.indexOf(row.kind);
  // What has waited longest comes first; of the stopped threads, the latest.
  const order = (row: AttentionRow) =>
    (rank(row) < ATTENTION_KINDS.indexOf("failed") ? 1 : -1) * time(row.since);
  return {
    attention: attention.sort(
      (left, right) => rank(left) - rank(right) || order(left) - order(right),
    ),
    running: running.sort(
      (left, right) =>
        time(resolveThreadWorkingStartedAt(right)) - time(resolveThreadWorkingStartedAt(left)),
    ),
    completed: completed.sort(
      (left, right) => time(right.latestRun?.completedAt) - time(left.latestRun?.completedAt),
    ),
  };
}

/**
 * What the thread last said, asked or did, as one line of plain text or Markdown. Reasoning and
 * bookkeeping rows are passed over.
 */
export function latestActivity(
  rows: OrchestrationV2ThreadProjection["visibleTurnItems"],
): string | null {
  for (const { item } of rows.toReversed()) {
    switch (item.type) {
      case "assistant_message":
        if (item.text.trim()) return item.text;
        break;
      case "proposed_plan":
        if (item.markdown.trim()) return item.markdown;
        break;
      case "user_input_request":
        if (item.questions[0]) return item.questions[0].question;
        break;
      case "command_execution":
        return item.description ?? item.input;
      case "file_change":
        return item.fileName;
      case "error":
      case "web_search":
      case "file_search":
      case "subagent":
      case "dynamic_tool":
        if (item.title) return item.title;
        break;
    }
  }
  return null;
}

export type RunningWait =
  | { readonly kind: "workers"; readonly count: number }
  | { readonly kind: "checks"; readonly number: number }
  | { readonly kind: "background"; readonly count: number; readonly description: string | null };

/** What a running thread is held up by, from its shell; null while the agent itself works. */
export function runningWait(thread: Thread): RunningWait | null {
  const workers =
    thread.runningSubagentCount ??
    thread.pendingBackgroundTasks.filter((task) => task.kind === "subagent").length;
  if (thread.blockedOnThreadWait === true) return { kind: "workers", count: workers };
  const status = thread.runtime?.status;
  if (status !== "idle" && status !== "waiting") return null;
  const watched = threadPullRequestsOf(thread).find((link) => link.watch?.checksPending === true);
  if (watched) return { kind: "checks", number: watched.number };
  if (workers > 0) return { kind: "workers", count: workers };
  const tasks = thread.pendingBackgroundTasks;
  return tasks.length === 0
    ? null
    : { kind: "background", count: tasks.length, description: tasks[0]?.description ?? null };
}

export type PullRequestReadiness =
  | "conflicting"
  | "changes-requested"
  | "failing"
  | "ready"
  | "behind"
  | "pending"
  | "review-required"
  | "draft"
  | "open"
  | "unsynced";

/** Most in need of the user first. */
const READINESS_ORDER: ReadonlyArray<PullRequestReadiness> = [
  "conflicting",
  "changes-requested",
  "failing",
  "ready",
  "behind",
  "review-required",
  "pending",
  "open",
  "draft",
  "unsynced",
];

/** `ready` only when the host said it can merge and nothing it reported stands in the way. */
function pullRequestReadiness(snapshot: ThreadPullRequestSnapshot | null): PullRequestReadiness {
  if (snapshot === null) return "unsynced";
  if (snapshot.mergeability === "conflicting") return "conflicting";
  if (snapshot.reviewDecision === "changes-requested") return "changes-requested";
  if (snapshot.checksState === "failing") return "failing";
  if (snapshot.isDraft) return "draft";
  if (snapshot.checksState === "pending") return "pending";
  if (snapshot.reviewDecision === "review-required") return "review-required";
  if (snapshot.rebaseRequired === true) return "behind";
  return snapshot.mergeability === "mergeable" ? "ready" : "open";
}

export interface HomePullRequest {
  readonly key: string;
  readonly link: ThreadPullRequestLink;
  /** The thread that worked on it last, when several link it. */
  readonly thread: Thread;
  readonly readiness: PullRequestReadiness;
}

/**
 * Open pull requests linked to listed threads, one row each. Settled threads count: the PR is open.
 * Every link's snapshot is compared first, including those that get no row, so one machine's stale
 * copy cannot bring back a pull request that another has seen merged.
 */
export function collectHomePullRequests(
  threads: ReadonlyArray<Thread>,
  scope: ReadonlySet<string> | null,
): ReadonlyArray<HomePullRequest> {
  const latest = new Map<string, ThreadPullRequestSnapshot>();
  for (const { snapshot, ...link } of threads.flatMap(threadPullRequestsOf)) {
    const key = threadPullRequestKeyOf(link);
    const held = latest.get(key);
    if (snapshot !== null && (!held || time(snapshot.syncedAt) > time(held.syncedAt))) {
      latest.set(key, snapshot);
    }
  }
  const rows = new Map<string, HomePullRequest>();
  for (const thread of threads) {
    if (thread.archivedAt !== null || !inScope(thread, scope)) continue;
    for (const link of visibleThreadPullRequests(threadPullRequestsOf(thread))) {
      const key = threadPullRequestKeyOf(link);
      const snapshot = latest.get(key) ?? null;
      if (snapshot !== null && snapshot.state !== "open") continue;
      const held = rows.get(key);
      if (held && lastRunAt(held.thread) >= lastRunAt(thread)) continue;
      rows.set(key, {
        key,
        link: { ...link, snapshot },
        thread,
        readiness: pullRequestReadiness(snapshot),
      });
    }
  }
  return [...rows.values()].sort(
    (left, right) =>
      READINESS_ORDER.indexOf(left.readiness) - READINESS_ORDER.indexOf(right.readiness) ||
      time(right.link.snapshot?.updatedAt ?? right.link.linkedAt) -
        time(left.link.snapshot?.updatedAt ?? left.link.linkedAt),
  );
}

const lastRunAt = (thread: Thread) => time(thread.latestRun?.requestedAt ?? thread.createdAt);

export interface HomeScheduledTask {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask;
  readonly timeZone: string | undefined;
}

/**
 * Whether starting the task by hand would run it twice. The server refuses a repeat only for its
 * own schedule, and reports a run as succeeded once its message is sent, before the turn ends.
 * `requested` is the task's `updatedAt` when this client asked for a run, until the list moves on.
 */
export function isScheduledRunUnderWay(task: ScheduledTask, requested: string | null): boolean {
  const status = reportedScheduledRunStatus(task);
  return status === "running" || status === "queued" || requested === task.updatedAt;
}

/** What failed last, then what runs next. Paused and blocked tasks close the list. */
export function collectHomeScheduledTasks(
  environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly tasks: ReadonlyArray<ScheduledTask>;
    readonly timeZone?: string | undefined;
  }>,
  scope: ReadonlySet<string> | null,
): ReadonlyArray<HomeScheduledTask> {
  const rank = ({ task }: HomeScheduledTask) =>
    !task.enabled || task.blockedByPolicy !== undefined
      ? 2
      : task.lastRunStatus === "failed"
        ? 0
        : 1;
  const next = ({ task }: HomeScheduledTask) =>
    task.nextRunAt === null ? Number.MAX_SAFE_INTEGER : time(task.nextRunAt);
  return environments
    .flatMap(({ environmentId, tasks, timeZone }) =>
      tasks.flatMap((task) =>
        inScope({ environmentId, projectId: task.projectId }, scope)
          ? [{ key: `${environmentId}:${task.id}`, environmentId, task, timeZone }]
          : [],
      ),
    )
    .sort((left, right) => rank(left) - rank(right) || next(left) - next(right));
}

/** One account of the limits card, whether a provider, a hub or an HTTP source reported it. */
export interface HomeLimitAccount {
  readonly key: string;
  readonly driver: ServerProvider["driver"] | null;
  readonly name: string | null;
  readonly detail: string;
  readonly accentColor: string | undefined;
  readonly windows: ReadonlyArray<ServerProviderUsageWindow>;
  /** Set when the account reports no window; says why in the limits' own terms. */
  readonly limits: LimitAccount["limits"] | null;
  readonly checkedAt: string;
}

/** The lowest share left across the windows, or null when none is known. */
export const lowestRemaining = ({ windows }: HomeLimitAccount) =>
  windows.length === 0 ? null : Math.min(...windows.map(remainingPercent));

/**
 * The short and weekly windows of each account. One on another period, such as a monthly one,
 * keeps what it has instead of showing nothing. Folded accounts come last, and the rest by how
 * little is left.
 */
export function collectHomeLimitAccounts(
  presentations: LimitPresentations,
  folded: ReadonlyArray<string>,
): ReadonlyArray<HomeLimitAccount> {
  const windowsOf = (
    driver: ServerProvider["driver"] | undefined,
    reported: ReadonlyArray<ServerProviderUsageWindow>,
  ) => {
    const windows = sortUsageWindows(driver, reported);
    const planned = windows.filter(({ kind }) => kind === "session" || kind === "weekly");
    return planned.length > 0 ? planned : windows;
  };
  const providers = [...presentations.values()].flatMap(
    ({ serverConfig }) => serverConfig?.providers ?? [],
  );
  const accounts: HomeLimitAccount[] = [
    ...collectLimitAccounts(presentations).map((account) => ({
      key: account.key,
      driver: account.driver,
      name: account.displayName,
      detail: [account.plan, account.sourceLabel].filter(Boolean).join(" · "),
      accentColor: account.accentColor,
      windows: windowsOf(account.driver, account.limits.windows),
      limits: account.limits,
      checkedAt: account.limits.checkedAt,
    })),
    ...collectHttpQuotaSources(presentations).flatMap((source) =>
      (source.quotaAccounts ?? []).map((account) => {
        const driver = providers.find(
          ({ instanceId }) => instanceId === account.providerInstanceId,
        )?.driver;
        return {
          key: `${source.key}:${account.id}`,
          driver: driver ?? null,
          name: account.label,
          detail: source.label,
          accentColor: undefined,
          windows: windowsOf(driver, account.windows),
          limits: null,
          checkedAt: source.checkedAt,
        };
      }),
    ),
  ];
  return accounts.sort(
    (left, right) =>
      Number(folded.includes(left.key)) - Number(folded.includes(right.key)) ||
      (lowestRemaining(left) ?? 101) - (lowestRemaining(right) ?? 101),
  );
}

export const homeThreadKey = (thread: Pick<Thread, "environmentId" | "id">) =>
  threadKey({ environmentId: thread.environmentId, threadId: thread.id });
