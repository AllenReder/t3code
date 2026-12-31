import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";
import {
  buildPhysicalToLogicalProjectKeyMap,
  buildSidebarProjectPickerEntries,
  buildSidebarProjectSnapshots,
  filterSidebarProjectScopeKeysByEnvironment,
  resolveSidebarProjectScope,
  resolveSidebarNewThreadTarget,
} from "./sidebarProjectGrouping";
import type { Project } from "./types";

const primaryEnvironmentId = EnvironmentId.make("env-primary");
const remoteEnvironmentId = EnvironmentId.make("env-remote");
const repositoryIdentity = {
  canonicalKey: "github.com/example/shared-repo",
  locator: {
    source: "git-remote" as const,
    remoteName: "origin",
    remoteUrl: "https://github.com/example/shared-repo.git",
  },
};
const defaultGroupingSettings = {
  sidebarProjectGroupingMode: "repository" as const,
  sidebarProjectGroupingOverrides: {},
};

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: ProjectId.make("project-1"),
    environmentId: primaryEnvironmentId,
    title: "shared-repo",
    workspaceRoot: "/tmp/shared-repo",
    repositoryIdentity: null,
    defaultModelSelection: {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5-codex",
    },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
    ...overrides,
  };
}

describe("environment grouping", () => {
  it("reuses a grouping index only for the same project snapshot and grouping inputs", () => {
    const projects = [
      makeProject({ repositoryIdentity }),
      makeProject({ repositoryIdentity, environmentId: remoteEnvironmentId }),
    ];
    const input = { projects, settings: defaultGroupingSettings, primaryEnvironmentId };
    const initial = buildPhysicalToLogicalProjectKeyMap(input);
    expect(new Set(initial.values()).size).toBe(1);
    expect(buildPhysicalToLogicalProjectKeyMap({ ...input, settings: { ...input.settings } })).toBe(
      initial,
    );
    const split = buildPhysicalToLogicalProjectKeyMap({
      ...input,
      settings: { ...input.settings, sidebarProjectGroupingMode: "separate" },
    });
    expect(new Set(split.values()).size).toBe(2);
    expect(
      buildPhysicalToLogicalProjectKeyMap({ ...input, projects: projects.slice(0, 1) }).size,
    ).toBe(1);
    const current = buildPhysicalToLogicalProjectKeyMap(input);
    const differentOptions = {
      ...input,
      settings: { ...input.settings, sidebarProjectGroupingOverrides: {} },
    };
    const changed = buildPhysicalToLogicalProjectKeyMap(differentOptions);
    expect(changed).not.toBe(current);
    expect(
      buildPhysicalToLogicalProjectKeyMap({ ...differentOptions, primaryEnvironmentId: null }),
    ).not.toBe(changed);
  });

  it("keeps the project when switching hosts through an empty selection", () => {
    const input = {
      projects: [
        makeProject({ repositoryIdentity }),
        makeProject({ environmentId: remoteEnvironmentId, repositoryIdentity }),
      ],
      settings: defaultGroupingSettings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: () => null,
    };
    const environmentIds = [primaryEnvironmentId, remoteEnvironmentId];
    const groups = buildSidebarProjectSnapshots({
      ...input,
      excludedEnvironmentIds: new Set([remoteEnvironmentId]),
    });
    const keys = [groups[0]!.projectKey];
    const change = { groups, keys, environmentIds, settings: defaultGroupingSettings };
    expect(
      filterSidebarProjectScopeKeysByEnvironment({
        ...change,
        excludedEnvironmentIds: new Set([primaryEnvironmentId]),
      }),
    ).toEqual([]);
    const empty = new Set(environmentIds);
    const saved = filterSidebarProjectScopeKeysByEnvironment({
      ...change,
      excludedEnvironmentIds: empty,
    });
    expect(saved).toEqual(keys);
    const hidden = buildSidebarProjectSnapshots({ ...input, excludedEnvironmentIds: empty });
    const remoteOnly = new Set([primaryEnvironmentId]);
    const restored = filterSidebarProjectScopeKeysByEnvironment({
      ...change,
      groups: hidden,
      keys: saved,
      excludedEnvironmentIds: remoteOnly,
    });
    const scope = resolveSidebarProjectScope({
      groups: buildSidebarProjectSnapshots({ ...input, excludedEnvironmentIds: remoteOnly }),
      keys: restored,
      profiles: [],
    });
    expect(scope.projectScopeKeys).toEqual(keys);
    expect(scope.scopedProjectKeys).toEqual(new Set(["env-remote:project-1"]));
  });

  it("uses the project picker for several projects, archived-only lists and filtered environments", () => {
    const local = makeProject();
    const archived = makeProject({
      id: ProjectId.make("closed"),
      workspaceRoot: "/closed",
      archivedAt: "2026-01-01T00:00:00.000Z",
    });
    const other = makeProject({ id: ProjectId.make("other"), workspaceRoot: "/other" });
    const target = (projects: Project[], hasEnvironmentFilter = false) =>
      resolveSidebarNewThreadTarget({
        scope: resolveSidebarProjectScope({
          groups: buildSidebarProjectSnapshots({
            projects,
            settings: defaultGroupingSettings,
            primaryEnvironmentId,
            resolveEnvironmentLabel: () => null,
          }),
          profiles: [],
          keys: [],
        }),
        hasEnvironmentFilter,
        boringSidebarEnabled: false,
        viewed: null,
      });
    expect(target([local, other, archived])).toBe("picker");
    expect(target([archived])).toBe("picker");
    expect(target([local, archived])).toBe("current");
    expect(target([])).toBe("current");
    expect(target([], true)).toBe("picker");
  });

  it("starts in the one scoped project, preserving the viewed checkout only inside that scope", () => {
    const groups = buildSidebarProjectSnapshots({
      projects: [
        makeProject({ repositoryIdentity }),
        makeProject({ repositoryIdentity, environmentId: remoteEnvironmentId }),
      ],
      settings: defaultGroupingSettings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: () => null,
    });
    const target = (viewed: { environmentId: EnvironmentId; projectId: ProjectId } | null) =>
      resolveSidebarNewThreadTarget({
        scope: resolveSidebarProjectScope({ groups, profiles: [], keys: [groups[0]!.projectKey] }),
        hasEnvironmentFilter: false,
        boringSidebarEnabled: false,
        viewed,
      });
    const local = { environmentId: primaryEnvironmentId, projectId: ProjectId.make("project-1") };
    const remote = { ...local, environmentId: remoteEnvironmentId };
    expect(target({ ...local, projectId: ProjectId.make("different") })).toEqual(local);
    expect(target(null)).toEqual(local);
    expect(target(remote)).toEqual(remote);
  });

  it("keeps a profile on its chosen machine as a shared repository disappears and returns", () => {
    const local = makeProject({ repositoryIdentity });
    const remote = makeProject({ repositoryIdentity, environmentId: remoteEnvironmentId });
    const profile = {
      key: "profile/work",
      name: "Work",
      color: "blue" as const,
      projectKeys: ["env-remote:project-1"],
    };
    const scope = (projects: Project[]) =>
      resolveSidebarProjectScope({
        profiles: [profile],
        groups: buildSidebarProjectSnapshots({
          projects,
          settings: defaultGroupingSettings,
          primaryEnvironmentId,
          resolveEnvironmentLabel: () => null,
        }),
        keys: [profile.key],
        canClearMissingScope: true,
      });

    const target = (projects: Project[]) =>
      resolveSidebarNewThreadTarget({
        scope: scope(projects),
        hasEnvironmentFilter: true,
        boringSidebarEnabled: true,
        viewed: { environmentId: local.environmentId, projectId: local.id },
      });
    expect(scope([local]).scopedProjectKeys).toEqual(new Set());
    expect(target([local])).toBe("picker");
    expect(target([local, remote])).toEqual({
      environmentId: remoteEnvironmentId,
      projectId: remote.id,
    });
    const restored = scope([local, { ...remote, title: "Renamed" }]);
    expect(restored.scopedProjectKeys).toEqual(new Set(profile.projectKeys));
    expect(restored.projectGroups[0]?.environmentId).toBe(remoteEnvironmentId);
    expect(restored.projectGroups[0]?.memberProjectRefs).toEqual([
      { environmentId: remote.environmentId, projectId: remote.id },
    ]);
    const deleted = resolveSidebarProjectScope({
      profiles: [],
      groups: restored.pickable,
      keys: [profile.key],
    });
    expect(deleted.scopedProjectKeys).toBeNull();
    expect(deleted.editableKeys).toEqual([]);
  });

  it("dedupes stale project rows before logical grouping", () => {
    const staleWithoutRepositoryIdentity = makeProject({
      id: ProjectId.make("project-stale"),
      repositoryIdentity: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const canonical = makeProject({
      id: ProjectId.make("project-canonical"),
      repositoryIdentity,
      updatedAt: "2026-01-02T00:00:00.000Z",
    });
    const remote = makeProject({
      id: ProjectId.make("project-remote"),
      environmentId: remoteEnvironmentId,
      repositoryIdentity,
    });

    const snapshots = buildSidebarProjectSnapshots({
      projects: [staleWithoutRepositoryIdentity, canonical, remote],
      settings: defaultGroupingSettings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: (environmentId) =>
        environmentId === remoteEnvironmentId ? "remote" : "primary",
    });

    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]?.projectKey).toBe(repositoryIdentity.canonicalKey);
    expect(snapshots[0]?.memberProjects.map((project) => project.id)).toEqual([
      canonical.id,
      remote.id,
    ]);
    expect(snapshots[0]?.memberProjectRefs).toEqual([
      {
        environmentId: primaryEnvironmentId,
        projectId: staleWithoutRepositoryIdentity.id,
      },
      { environmentId: primaryEnvironmentId, projectId: canonical.id },
      { environmentId: remoteEnvironmentId, projectId: remote.id },
    ]);

    const [pickerEntry] = buildSidebarProjectPickerEntries({
      groups: snapshots,
      preferredProjectRef: {
        environmentId: primaryEnvironmentId,
        projectId: staleWithoutRepositoryIdentity.id,
      },
    });
    expect(pickerEntry?.isPreferred).toBe(true);
    expect(pickerEntry?.targetProject.id).toBe(canonical.id);
  });

  it("keeps the current environment when available and falls back otherwise", () => {
    const currentPrimary = makeProject({ repositoryIdentity });
    const currentRemote = makeProject({
      id: ProjectId.make("current-remote"),
      environmentId: remoteEnvironmentId,
      repositoryIdentity,
    });
    const destinationRepositoryIdentity = {
      canonicalKey: "github.com/example/destination",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "https://github.com/example/destination.git",
      },
    };
    const destinationPrimary = makeProject({
      id: ProjectId.make("destination-primary"),
      title: "destination",
      workspaceRoot: "/tmp/destination",
      repositoryIdentity: destinationRepositoryIdentity,
    });
    const destinationRemoteIdentity = {
      ...destinationRepositoryIdentity,
      rootPath: "/remote/destination",
    };
    const destinationRemoteSubfolder = makeProject({
      id: ProjectId.make("destination-remote-subfolder"),
      environmentId: remoteEnvironmentId,
      title: "destination-app",
      workspaceRoot: "/remote/destination/app",
      repositoryIdentity: destinationRemoteIdentity,
    });
    const destinationRemote = makeProject({
      id: ProjectId.make("destination-remote"),
      environmentId: remoteEnvironmentId,
      title: "destination",
      workspaceRoot: "/remote/destination",
      repositoryIdentity: destinationRemoteIdentity,
    });
    const fallbackPrimary = makeProject({
      id: ProjectId.make("fallback-primary"),
      title: "fallback",
      workspaceRoot: "/tmp/fallback",
    });
    const groups = buildSidebarProjectSnapshots({
      projects: [
        currentPrimary,
        currentRemote,
        destinationPrimary,
        destinationRemoteSubfolder,
        destinationRemote,
        fallbackPrimary,
      ],
      settings: defaultGroupingSettings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: () => null,
    });

    const entries = buildSidebarProjectPickerEntries({
      groups,
      preferredProjectRef: {
        environmentId: remoteEnvironmentId,
        projectId: currentRemote.id,
      },
    });
    const destination = entries.find(
      (entry) => entry.group.projectKey === destinationRepositoryIdentity.canonicalKey,
    );
    const fallback = entries.find((entry) => entry.group.displayName === "fallback");

    expect(destination?.targetProject).toMatchObject({
      environmentId: remoteEnvironmentId,
      id: destinationRemote.id,
    });
    expect(fallback?.targetProject).toMatchObject({
      environmentId: primaryEnvironmentId,
      id: fallbackPrimary.id,
    });
  });
});
