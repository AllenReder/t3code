import { useAtomValue } from "@effect/atom-react";
import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { selectUsageLimits } from "@t3tools/client-runtime/state/usage";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { collectLimitNotices } from "@t3tools/shared/usageLimitsCopy";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useMessages } from "gt-react";

import { useClientSettings } from "../../hooks/useSettings";
import {
  buildSidebarProjectSnapshots,
  resolveSidebarProjectScope,
} from "../../sidebarProjectGrouping";
import { useSidebarProfiles } from "../../sidebarProfiles";
import { useAllEnvironmentProjectSnapshotsReady } from "../../state/entities";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import {
  useConnectedEnvironmentIds,
  useEnvironmentIdentities,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { environmentProjects } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { environmentThreadShells } from "../../state/threads";
import { useUiStateStore } from "../../uiStateStore";
import {
  sidebarThreadWithVisit,
  useSidebarLocalVisits,
  useSnoozeWakeClock,
} from "../Sidebar.logic";
import {
  classifyHomeThreads,
  collectHomeLimitAccounts,
  collectHomePullRequests,
  collectHomeScheduledTasks,
} from "./homeOverview.logic";
import type {
  HomeOverviewCardId,
  HomeOverviewLayout,
  HomeOverviewScope,
} from "./homeOverviewPreferences";

const NO_THREADS: ReadonlyArray<EnvironmentThreadShell> = [];
const NO_THREADS_ATOM: typeof environmentThreadShells.navigationThreadShellsAtom =
  Atom.make(NO_THREADS);
const NO_PRESENTATIONS_ATOM: typeof environmentPresentations.presentationsWithProvidersAtom =
  Atom.make(new Map());

const NO_PROJECTS_ATOM: typeof environmentProjects.projectsAtom = Atom.make([]);

const scheduledTasksAtom = environmentAtomList(
  "web-home-overview:scheduled-tasks",
  (environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const result = get(serverEnvironment.scheduledTasksLive({ environmentId, input: {} }));
      const list = AsyncResult.getOrElse(result, () => null);
      return {
        environmentId,
        tasks: list?.tasks ?? [],
        timeZone: list?.timeZone,
        state: AsyncResult.isFailure(result) ? "failed" : list === null ? "loading" : "loaded",
      } as const;
    }),
);

/** The project keys each scope covers; null covers everything, and then nothing is grouped. */
function useHomeScope(scope: HomeOverviewScope, projectRef: ScopedProjectRef) {
  const projects = useAtomValue(
    scope === "all" ? NO_PROJECTS_ATOM : environmentProjects.projectsAtom,
  );
  const scopeKeys = useUiStateStore((state) => state.sidebarProjectScopeKeys);
  const excludedIds = useUiStateStore((state) => state.sidebarExcludedEnvironmentIds);
  const { profiles } = useSidebarProfiles();
  const settings = useClientSettings(selectProjectGroupingSettings);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const snapshotsReady = useAllEnvironmentProjectSnapshotsReady();
  const configsReady = useAtomValue(environmentProjects.projectConfigsReadyAtom);
  const excluded = new Set(excludedIds);
  const groups = buildSidebarProjectSnapshots({
    projects,
    excludedEnvironmentIds: scope === "sidebar" ? excluded : undefined,
    groupScratchProjects: true,
    settings,
    primaryEnvironmentId,
    resolveEnvironmentLabel: () => null,
  });
  let refs: ReadonlyArray<ScopedProjectRef> | null = null;
  if (scope === "project") {
    // One project can have checkouts on several machines; its group holds them all.
    const current = scopedProjectKey(projectRef);
    refs = groups.find((group) =>
      group.memberProjectRefs.some((ref) => scopedProjectKey(ref) === current),
    )?.memberProjectRefs ?? [projectRef];
  } else if (scope === "sidebar") {
    refs =
      resolveSidebarProjectScope({
        groups,
        keys: scopeKeys,
        profiles,
        settings,
        canClearMissingScope: snapshotsReady && configsReady,
      }).projectRefs ??
      (excluded.size > 0 ? groups.flatMap((group) => group.memberProjectRefs) : null);
  }
  return {
    keys: refs && new Set(refs.map(scopedProjectKey)),
    environmentIds: refs && new Set(refs.map((ref) => ref.environmentId)),
    ready: snapshotsReady,
  };
}

/**
 * Everything the shown cards list. A hidden card's data is not read at all, and a shown card with
 * nothing in it is left to the caller to drop, so the data lives here rather than in the cards.
 */
export function useHomeOverviewData(layout: HomeOverviewLayout, projectRef: ScopedProjectRef) {
  const m = useMessages();
  const shows = (...ids: ReadonlyArray<HomeOverviewCardId>) =>
    layout.cards.some((card) => card.visible && ids.includes(card.id));
  const scope = useHomeScope(layout.scope, projectRef);

  const listed = useAtomValue(
    shows("attention", "running", "completed", "pullRequests")
      ? environmentThreadShells.navigationThreadShellsAtom
      : NO_THREADS_ATOM,
  );
  const sorted = shows("attention", "running", "completed") ? listed : NO_THREADS;
  const localVisits = useSidebarLocalVisits(sorted);
  const now = new Date(useSnoozeWakeClock(sorted)).toISOString();
  const threads = classifyHomeThreads(
    localVisits ? sorted.map((thread) => sidebarThreadWithVisit(thread, localVisits)) : sorted,
    { scope: scope.keys, now },
  );
  const pullRequests = shows("pullRequests") ? collectHomePullRequests(listed, scope.keys) : [];

  const connectedIds = useConnectedEnvironmentIds();
  const machines = useEnvironmentIdentities();
  const schedules = useAtomValue(
    scheduledTasksAtom(shows("schedules") ? environmentIdsKey([...connectedIds]) : ""),
  );
  /** The machines in scope whose tasks are missing from the list, by why. */
  const machinesWhere = (missing: (environmentId: EnvironmentId) => boolean) =>
    machines
      .filter(
        ({ environmentId }) =>
          shows("schedules") &&
          (scope.environmentIds?.has(environmentId) ?? true) &&
          missing(environmentId),
      )
      .map(({ label }) => label)
      .join(", ");
  const schedulesIn = (state: (typeof schedules)[number]["state"]) =>
    machinesWhere((id) =>
      schedules.some((entry) => entry.environmentId === id && entry.state === state),
    );

  const environments = useAtomValue(
    shows("quota")
      ? environmentPresentations.presentationsWithProvidersAtom
      : NO_PRESENTATIONS_ATOM,
  );
  const limits = selectUsageLimits(environments, null).presentations;
  const accounts = collectHomeLimitAccounts(limits, layout.foldedAccounts);
  return {
    ...threads,
    pullRequests,
    schedules: collectHomeScheduledTasks(schedules, scope.keys),
    schedulesLoading: schedulesIn("loading") !== "",
    schedulesFailed: schedulesIn("failed"),
    schedulesDisconnected: machinesWhere((id) => !connectedIds.includes(id)),
    accounts,
    limitNotices: collectLimitNotices(limits, m),
    /** The oldest reading shown, so the card never looks fresher than it is. */
    limitsCheckedAt: accounts.map(({ checkedAt }) => checkedAt).toSorted()[0] ?? null,
    ready: scope.ready,
  };
}
