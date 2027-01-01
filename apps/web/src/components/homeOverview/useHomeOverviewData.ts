import { useAtomValue } from "@effect/atom-react";
import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import { selectUsageLimits } from "@t3tools/client-runtime/state/usage";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { collectLimitNotices } from "@t3tools/shared/usageLimitsCopy";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useMessages } from "gt-react";

import { useClientSettings } from "../../hooks/useSettings";
import { useSidebarProjectGroups } from "../../hooks/useSidebarProjectGroups";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import { resolveSidebarProjectScope } from "../../sidebarProjectGrouping";
import { useSidebarProfiles } from "../../sidebarProfiles";
import { useAllEnvironmentProjectSnapshotsReady, useProjects } from "../../state/entities";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { useConnectedEnvironmentIds, useEnvironmentIdentities } from "../../state/environments";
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

const NO_THREADS_ATOM: typeof environmentThreadShells.navigationThreadShellsAtom = Atom.make([]);
const NO_PRESENTATIONS_ATOM: typeof environmentPresentations.presentationsWithProvidersAtom =
  Atom.make(new Map());

const scheduledTasksAtom = environmentAtomList(
  "web-home-overview:scheduled-tasks",
  (environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const result = get(serverEnvironment.scheduledTasksLive({ environmentId, input: {} }));
      const list = AsyncResult.getOrElse(result, () => null);
      return { environmentId, tasks: list?.tasks ?? [], timeZone: list?.timeZone };
    }),
);

/** The project keys each scope covers; null covers everything. */
function useHomeScope(scope: HomeOverviewScope, projectRef: ScopedProjectRef | null) {
  const scopeKeys = useUiStateStore((state) => state.sidebarProjectScopeKeys);
  const excludedIds = useUiStateStore((state) => state.sidebarExcludedEnvironmentIds);
  const excluded = new Set(excludedIds);
  const groups = useSidebarProjectGroups(scope === "sidebar" ? excluded : undefined);
  const { profiles } = useSidebarProfiles();
  const settings = useClientSettings(selectProjectGroupingSettings);
  const snapshotsReady = useAllEnvironmentProjectSnapshotsReady();
  const configsReady = useAtomValue(environmentProjects.projectConfigsReadyAtom);
  const sidebar = resolveSidebarProjectScope({
    groups,
    keys: scopeKeys,
    profiles,
    settings,
    canClearMissingScope: snapshotsReady && configsReady,
  });
  const keysOf = (refs: ReadonlyArray<ScopedProjectRef>) => new Set(refs.map(scopedProjectKey));
  let keys: ReadonlySet<string> | null = null;
  if (scope === "project" && projectRef !== null) {
    // One project can have checkouts on several machines; its group holds them all.
    const current = scopedProjectKey(projectRef);
    const group = groups.find((candidate) =>
      candidate.memberProjectRefs.some((ref) => scopedProjectKey(ref) === current),
    );
    keys = keysOf(group?.memberProjectRefs ?? [projectRef]);
  } else if (scope === "sidebar") {
    keys =
      sidebar.scopedProjectKeys ??
      (excluded.size > 0 ? keysOf(groups.flatMap((group) => group.memberProjectRefs)) : null);
  }
  return { keys, profileName: sidebar.profile?.name ?? null, ready: snapshotsReady };
}

/** Names a row's project, and its machine when more than one is known. */
function usePlaceLabel() {
  const environments = useEnvironmentIdentities();
  const projects = new Map(
    useProjects().map((project) => [`${project.environmentId}:${project.id}`, project.title]),
  );
  const machines = new Map(environments.map((entry) => [entry.environmentId, entry.label]));
  return (environmentId: EnvironmentId, projectId: string) => {
    const project = projects.get(`${environmentId}:${projectId}`);
    const machine = machines.size > 1 ? machines.get(environmentId) : undefined;
    return [project, machine].filter(Boolean).join(" · ");
  };
}

/**
 * Everything the shown cards list. A hidden card's data is not read at all, and a shown card with
 * nothing in it is left to the caller to drop, so the data lives here rather than in the cards.
 */
export function useHomeOverviewData(
  layout: HomeOverviewLayout,
  projectRef: ScopedProjectRef | null,
) {
  const m = useMessages();
  const shows = (...ids: ReadonlyArray<HomeOverviewCardId>) =>
    layout.cards.some((card) => card.visible && ids.includes(card.id));
  const scope = useHomeScope(layout.scope, projectRef);

  const listed = useAtomValue(
    shows("attention", "running", "completed", "pullRequests")
      ? environmentThreadShells.navigationThreadShellsAtom
      : NO_THREADS_ATOM,
  );
  const localVisits = useSidebarLocalVisits(listed);
  const now = new Date(useSnoozeWakeClock(listed)).toISOString();
  const threads = classifyHomeThreads(
    localVisits ? listed.map((thread) => sidebarThreadWithVisit(thread, localVisits)) : listed,
    { scope: scope.keys, now },
  );
  const pullRequests = shows("pullRequests") ? collectHomePullRequests(listed, scope.keys) : [];

  const connectedIds = useConnectedEnvironmentIds();
  const schedules = useAtomValue(
    scheduledTasksAtom(shows("schedules") ? environmentIdsKey([...connectedIds]) : ""),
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
    accounts,
    limitNotices: collectLimitNotices(limits, m),
    /** The oldest reading shown, so the card never looks fresher than it is. */
    limitsCheckedAt: accounts.map(({ checkedAt }) => checkedAt).toSorted()[0] ?? null,
    profileName: scope.profileName,
    ready: scope.ready,
    placeOf: usePlaceLabel(),
  };
}
