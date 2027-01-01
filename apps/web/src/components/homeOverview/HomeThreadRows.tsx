import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { resolveThreadWorkingStartedAt } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { formatModelSelectionEffort } from "@t3tools/client-runtime/state/thread-execution";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { formatModelSlugName } from "@t3tools/shared/model";
import { msg, part, plural, T, useGT, useLocale, useMessages } from "gt-react";
import { ChevronDownIcon, FolderGit2Icon, GitBranchIcon } from "lucide-react";
import { memo, useState } from "react";

import { cn } from "../../lib/utils";
import { tickLiveDuration } from "../../lib/tickTextContent";
import { childThreadApprovalsAtom, environmentThreadDetails } from "../../state/threads";
import { formatWorktreePathForDisplay } from "../../worktreeCleanup";
import { ChildApproval, ChildThreadApprovals } from "../chat/ChildThreadApprovals";
import { getTriggerDisplayModelName } from "../chat/providerIconUtils";
import { markdownPlainText } from "../chat/timelineMinimapItems";
import { RelativeTime } from "../RelativeTime";
import { sidebarProviderEntriesAtom } from "../Sidebar";
import { resolveThreadStatusPill } from "../Sidebar.logic";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import {
  HomeOverviewRow,
  HomeRowAction,
  HomeThreadActions,
  useOpenHomeThread,
} from "./HomeOverviewRow";
import { type AttentionRow, latestActivity, runningWait } from "./homeOverview.logic";

type Thread = EnvironmentThreadShell;

const refOf = (thread: Thread) => scopeThreadRef(thread.environmentId, thread.id);

const latestActivityLine = (rows: Parameters<typeof latestActivity>[0]): string | null => {
  const text = latestActivity(rows);
  // Cut before parsing, since a reply can be long.
  return text === null ? null : markdownPlainText(text.slice(0, 1_000)).slice(0, 400) || null;
};

/**
 * The thread's latest line. Shells carry no message text, so this opens the thread's own stream,
 * and only while its row is unfolded.
 */
function LatestActivity({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const loaded = useAtomValue(environmentThreadDetails.threadAtom(threadRef), (it) => it !== null);
  const text = useAtomValue(
    environmentThreadDetails.visibleTurnItemsAtom(threadRef),
    latestActivityLine,
  );
  return (
    <p className="mt-1 line-clamp-4 ps-6 text-foreground/80" dir="auto">
      {text ?? (loaded ? <T>Nothing from the agent yet.</T> : <Spinner size="sm" />)}
    </p>
  );
}

function LatestActivityToggle(props: { readonly open: boolean; readonly onToggle: () => void }) {
  const gt = useGT();
  const label = props.open ? gt`Hide latest activity` : gt`Show latest activity`;
  return (
    <HomeRowAction label={label} expanded={props.open} onClick={props.onToggle}>
      <ChevronDownIcon className={props.open ? "size-3.5 rotate-180" : "size-3.5"} />
    </HomeRowAction>
  );
}

function StatusDot({ className }: { readonly className: string }) {
  return <span aria-hidden className={cn("size-1.5 rounded-full", className)} />;
}

const STOPPED = {
  limited: {
    label: msg("Usage limit reached"),
    colorClass: "text-warning-foreground",
    dotClass: "bg-warning",
  },
  interrupted: {
    label: msg("Interrupted"),
    colorClass: "text-warning-foreground",
    dotClass: "bg-warning",
  },
  failed: {
    label: msg("Failed"),
    colorClass: "text-destructive-foreground",
    dotClass: "bg-destructive",
  },
};

export const HomeAttentionRow = memo(function HomeAttentionRow({
  row,
  place,
}: {
  readonly row: AttentionRow;
  /** The thread's project, with its machine when there are several. */
  readonly place: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const openThread = useOpenHomeThread();
  const [unfolded, setUnfolded] = useState(false);
  const { thread, kind } = row;
  const status =
    kind === "failed" || kind === "limited" || kind === "interrupted"
      ? STOPPED[kind]
      : resolveThreadStatusPill({ thread });
  const stopped = kind === "failed" || kind === "limited" || kind === "interrupted";
  return (
    <HomeOverviewRow
      icon={<StatusDot className={status?.dotClass ?? "bg-muted-foreground"} />}
      title={thread.title}
      onOpen={() => openThread(refOf(thread))}
      trailing={row.since === null ? undefined : <RelativeTime timestamp={row.since} />}
      meta={
        <>
          {status ? <span className={status.colorClass}>{m(status.label)}</span> : null}
          {" · "}
          <bdi>{place}</bdi>
        </>
      }
      detail={stopped ? thread.runtime?.lastError : null}
      actions={
        <>
          {kind === "approval" ? (
            <Button
              size="xs"
              variant="ghost"
              aria-expanded={unfolded}
              aria-label={gt`Review the approval for ${{ title: thread.title }}`}
              onClick={() => setUnfolded(!unfolded)}
            >
              {gt({ context: "look at a pending approval" })`Review`}
            </Button>
          ) : (
            <LatestActivityToggle open={unfolded} onToggle={() => setUnfolded(!unfolded)} />
          )}
          <HomeThreadActions thread={thread} />
        </>
      }
    >
      {!unfolded ? null : kind === "approval" ? (
        <div className="relative z-10 mt-2 ps-6">
          <PendingApprovals threadRef={refOf(thread)} title={thread.title} />
        </div>
      ) : (
        <LatestActivity threadRef={refOf(thread)} />
      )}
    </HomeOverviewRow>
  );
});

/** Subscribes to one thread's requests, and only while its row is open for review. */
function PendingApprovals({
  threadRef,
  title,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly title: string;
}) {
  const openThread = useOpenHomeThread();
  const requests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(threadRef));
  const children = useAtomValue(childThreadApprovalsAtom(threadRef));
  const approvals = requests?.approvals ?? [];
  if (approvals.length === 0 && children.length === 0) {
    return requests === null ? (
      <span className="flex items-center gap-2">
        <Spinner size="sm" />
        <T>Loading the request…</T>
      </span>
    ) : (
      <T>Open the thread to answer this request.</T>
    );
  }
  const open = (
    threadId: ScopedThreadRef["threadId"],
    environmentId?: ScopedThreadRef["environmentId"],
  ) => openThread({ environmentId: environmentId ?? threadRef.environmentId, threadId });
  return (
    <div className="flex flex-col gap-2">
      {approvals.map((approval) => (
        <ChildApproval
          key={approval.requestId}
          entry={{ thread: threadRef, title, approval }}
          onOpenThread={open}
        />
      ))}
      <ChildThreadApprovals threadRef={threadRef} onOpenThread={open} />
    </div>
  );
}

function RunningWaitText({ thread }: { readonly thread: Thread }) {
  const gt = useGT();
  const m = useMessages();
  const wait = runningWait(thread);
  if (wait === null) return null;
  if (wait.kind === "checks") return gt`Waiting for checks on #${{ number: wait.number }}`;
  if (wait.kind === "background" && wait.count === 1 && wait.description) {
    return gt`Waiting for ${{ task: wait.description }}`;
  }
  if (wait.kind === "background") {
    return m(
      msg`${plural(
        { count: wait.count },
        {
          one: part`Waiting for ${{ count: wait.count }} background task`,
          other: part`Waiting for ${{ count: wait.count }} background tasks`,
        },
      )}`,
    );
  }
  return wait.count === 0
    ? gt`Waiting for another thread`
    : m(
        msg`${plural(
          { count: wait.count },
          {
            one: part`Waiting for ${{ count: wait.count }} subagent`,
            other: part`Waiting for ${{ count: wait.count }} subagents`,
          },
        )}`,
      );
}

export const HomeRunningRow = memo(function HomeRunningRow({
  thread,
  place,
}: {
  readonly thread: Thread;
  readonly place: string;
}) {
  const m = useMessages();
  const locale = useLocale();
  const openThread = useOpenHomeThread();
  const [unfolded, setUnfolded] = useState(false);
  const provider = useAtomValue(sidebarProviderEntriesAtom, (entries) =>
    entries.get(thread.environmentId)?.get(thread.modelSelection.instanceId),
  );
  const model = provider?.models.find(({ slug }) => slug === thread.modelSelection.model);
  const modelLabel = model
    ? getTriggerDisplayModelName(model, provider?.driverKind)
    : formatModelSlugName(thread.modelSelection.model);
  const effort = formatModelSelectionEffort(thread.modelSelection, provider?.models);
  const startedAt = resolveThreadWorkingStartedAt(thread);
  const status = resolveThreadStatusPill({ thread });
  const waiting = runningWait(thread) !== null;
  const worktree = thread.worktreePath ? formatWorktreePathForDisplay(thread.worktreePath) : null;
  const BranchIcon = worktree === null ? GitBranchIcon : FolderGit2Icon;
  const branch = thread.branch ?? worktree;
  return (
    <HomeOverviewRow
      icon={<StatusDot className={status?.dotClass ?? "bg-muted-foreground"} />}
      title={thread.title}
      onOpen={() => openThread(refOf(thread))}
      trailing={
        startedAt === null ? undefined : (
          <span ref={tickLiveDuration(Date.parse(startedAt), m, locale)} />
        )
      }
      meta={
        <>
          {status && !waiting ? (
            <>
              <span className={status.colorClass}>{m(status.label)}</span>
              {" · "}
            </>
          ) : null}
          {waiting ? (
            <span className="text-foreground/80">
              <RunningWaitText thread={thread} />
              {" · "}
            </span>
          ) : null}
          {effort ? `${modelLabel} ${effort}` : modelLabel}
          {" · "}
          <bdi>{place}</bdi>
          {branch ? (
            <span dir="ltr">
              {" · "}
              <BranchIcon aria-hidden className="inline size-3 align-[-0.125em]" /> {branch}
            </span>
          ) : null}
        </>
      }
      actions={<LatestActivityToggle open={unfolded} onToggle={() => setUnfolded(!unfolded)} />}
    >
      {unfolded ? <LatestActivity threadRef={refOf(thread)} /> : null}
    </HomeOverviewRow>
  );
});

export const HomeCompletedRow = memo(function HomeCompletedRow({
  thread,
  place,
}: {
  readonly thread: Thread;
  readonly place: string;
}) {
  const m = useMessages();
  const openThread = useOpenHomeThread();
  const [unfolded, setUnfolded] = useState(false);
  const status = resolveThreadStatusPill({ thread });
  const completedAt = thread.latestRun?.completedAt;
  return (
    <HomeOverviewRow
      icon={<StatusDot className={status?.dotClass ?? "bg-muted-foreground"} />}
      title={thread.title}
      onOpen={() => openThread(refOf(thread))}
      trailing={completedAt ? <RelativeTime timestamp={completedAt} /> : undefined}
      meta={
        <>
          {status ? (
            <>
              <span className={status.colorClass}>{m(status.label)}</span>
              {" · "}
            </>
          ) : null}
          <bdi>{place}</bdi>
        </>
      }
      actions={
        <>
          <LatestActivityToggle open={unfolded} onToggle={() => setUnfolded(!unfolded)} />
          <HomeThreadActions thread={thread} />
        </>
      }
    >
      {unfolded ? <LatestActivity threadRef={refOf(thread)} /> : null}
    </HomeOverviewRow>
  );
});
