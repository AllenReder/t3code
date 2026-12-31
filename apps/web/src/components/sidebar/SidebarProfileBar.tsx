import {
  scopedProjectKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { useGT } from "gt-react";
import { LayoutGridIcon, PencilIcon, PlusIcon } from "lucide-react";
import { useState, type RefObject } from "react";

import { cn } from "~/lib/utils";
import type { SidebarProfileDraft, useSidebarProfiles } from "~/sidebarProfiles";
import {
  pickableProjectMembers,
  profileProjectKey,
  type SidebarProjectScope,
} from "~/sidebarProjectGrouping";
import { useUiStateStore } from "~/uiStateStore";
import { ProjectMonogram } from "../ProjectMonogram";
import { resolveSidebarFolderDot, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { GlideThumb } from "../chat/GlideThumb";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarProfileEditor } from "./SidebarProfileEditor";
import { useProfileSwipe } from "./useProfileSwipe";

const statuses = ["attention", "failed", "unread", "working"] as const;
const badgeColors = {
  attention: "bg-warning",
  failed: "bg-error",
  unread: "bg-success",
  working: "bg-info",
};
const emptyCounts = () => ({ attention: 0, failed: 0, unread: 0, working: 0 });
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

interface ProfileActivity {
  threads: readonly EnvironmentThreadShell[];
  delegatedUnderParent: ReadonlySet<string>;
  now: string;
}

function activityByProject(
  threads: ProfileActivity["threads"],
  delegatedUnderParent: ReadonlySet<string>,
  now: string,
  visits: Readonly<Record<string, string>> | null,
) {
  const projects = new Map<string, ReturnType<typeof emptyCounts>>();
  if (!visits) return projects;
  for (const thread of filterVisibleThreadListThreads(threads, { delegatedUnderParent })) {
    if (thread.settledOverride === "settled" || effectiveSnoozed(thread, { now })) continue;
    const local = visits[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))];
    const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, local);
    const row =
      lastVisitedAt === (thread.lastVisitedAt ?? undefined) ? thread : { ...thread, lastVisitedAt };
    const kind = resolveSidebarFolderDot([row]);
    if (!kind) continue;
    const key = scopedProjectKey(thread);
    const counts = projects.get(key) ?? emptyCounts();
    counts[kind]++;
    projects.set(key, counts);
  }
  return projects;
}

function revealSelectedIcon(button: HTMLButtonElement | null) {
  button?.scrollIntoView({ inline: "nearest", block: "nearest" });
}

export function SidebarProfileBar(
  props: ProfileActivity & {
    profileStore: ReturnType<typeof useSidebarProfiles>;
    scope: SidebarProjectScope;
    onScopeChange: (keys: readonly string[]) => void;
    contentRef: RefObject<HTMLDivElement | null>;
    disabled: boolean;
  },
) {
  const gt = useGT();
  const { profileStore, scope, onScopeChange, contentRef, disabled } = props;
  const { profiles } = profileStore;
  const { profile: active, scopedProjectKeys } = scope;
  const [editor, setEditor] = useState<SidebarProfileDraft | null>(null);
  const allLabel = gt`All projects`;
  const labels = {
    attention: gt`Needs you`,
    failed: gt({ context: "thread status" })`Failed`,
    unread: gt({ context: "thread status" })`Done`,
    working: gt({ context: "thread status" })`Working`,
  };
  const visits = useUiStateStore((state) =>
    profiles.length ? state.threadLastVisitedAtById : null,
  );
  const activity = activityByProject(props.threads, props.delegatedUnderParent, props.now, visits);
  const available =
    profiles.length > 0
      ? new Set(
          scope.pickable.flatMap((group) => pickableProjectMembers(group).map(profileProjectKey)),
        )
      : null;
  const entries = [null, ...profiles].map((profile) => {
    const selected = profile ? profile.key === active?.key : scopedProjectKeys === null;
    const counts = emptyCounts();
    for (const key of profile?.projectKeys ?? activity.keys()) {
      if (profile ? !available?.has(key) : scopedProjectKeys?.has(key)) continue;
      const project = activity.get(key);
      if (!project) continue;
      for (const status of statuses) counts[status] += project[status];
    }
    const present = statuses.filter((status) => counts[status] > 0);
    return {
      profile,
      name: profile?.name ?? allLabel,
      selected,
      badge: selected ? null : present[0],
      summary: present.map((status) => `${labels[status]} ${counts[status]}`).join(" · "),
    };
  });
  const { bar, hint, select } = useProfileSwipe({
    contentRef,
    entries,
    onScopeChange,
    disabled: disabled || editor !== null,
  });

  return (
    <div
      ref={bar}
      role="group"
      aria-label={gt`Sidebar profiles`}
      className="relative flex shrink-0 items-center gap-1 px-2 pt-1"
    >
      <span
        ref={hint}
        role="status"
        className="pointer-events-none absolute bottom-full left-1/2 z-10 max-w-[90%] -translate-x-1/2 truncate rounded-full border bg-popover px-3 py-1 text-xs font-medium text-popover-foreground opacity-0 shadow-sm"
        dir="auto"
      />
      <div
        data-glide-scope
        className="relative isolate flex min-w-0 gap-0.5 overflow-x-auto overscroll-x-contain [scrollbar-width:none]"
      >
        <GlideThumb
          axis="x"
          className="rounded-lg bg-sidebar-row-active ring-1 ring-sidebar-border ring-inset forced-colors:outline-2 forced-colors:-outline-offset-2"
        />
        {entries.map(({ profile, name, selected, badge, summary }, i) => (
          <SharedTooltipTrigger
            key={profile?.key ?? "all"}
            label={
              <span className="flex max-w-64 flex-col gap-0.5">
                <bdi className="wrap-anywhere font-medium">{name}</bdi>
                {summary && <span>{summary}</span>}
              </span>
            }
            render={
              <button
                type="button"
                ref={selected ? revealSelectedIcon : undefined}
                data-glide-chosen={selected ? (profile?.key ?? "all") : undefined}
                aria-pressed={selected}
                aria-label={name}
                aria-description={summary || undefined}
                disabled={disabled}
                className="relative grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-sidebar-muted-foreground not-aria-pressed:hover:bg-sidebar-row-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:text-sidebar-foreground"
                onClick={() => {
                  if (!selected) select(i);
                }}
                onDoubleClick={() => {
                  if (profile) setEditor(profile);
                }}
                onContextMenu={(event) => {
                  if (!profile) return;
                  event.preventDefault();
                  setEditor(profile);
                }}
              />
            }
          >
            {profile ? (
              <ProjectMonogram
                text={graphemes.segment(name).containing(0)?.segment.toUpperCase() ?? ""}
                color={profile.color}
                className="size-5"
              />
            ) : (
              <LayoutGridIcon className="size-4" aria-hidden />
            )}
            {badge && (
              <span
                aria-hidden
                className={cn(
                  "absolute top-0.5 right-0.5 size-2 rounded-full ring-2 ring-sidebar",
                  badgeColors[badge],
                )}
              />
            )}
          </SharedTooltipTrigger>
        ))}
      </div>
      <SharedTooltipTrigger
        label={gt`New sidebar profile`}
        render={
          <Button
            variant="ghost-muted"
            size="icon-sm"
            aria-label={gt`New sidebar profile`}
            disabled={disabled}
            onClick={() =>
              setEditor({
                name: "",
                color: "blue",
                projectKeys: [...(scopedProjectKeys ?? [])],
              })
            }
          />
        }
      >
        <PlusIcon aria-hidden />
      </SharedTooltipTrigger>
      {active && (
        <SharedTooltipTrigger
          label={gt`Edit sidebar profile`}
          render={
            <Button
              className="ml-auto"
              variant="ghost-muted"
              size="icon-sm"
              aria-label={gt`Edit sidebar profile`}
              disabled={disabled}
              onClick={() => setEditor(active)}
            />
          }
        >
          <PencilIcon aria-hidden />
        </SharedTooltipTrigger>
      )}
      {editor && (
        <SidebarProfileEditor
          initial={editor}
          onClose={() => setEditor(null)}
          onSave={(draft) => {
            const key = profileStore.save(draft);
            if (!draft.key || key === active?.key) onScopeChange([key]);
            setEditor(null);
          }}
          onDelete={(key) => {
            if (key === active?.key) onScopeChange([]);
            profileStore.remove(key);
            setEditor(null);
          }}
        />
      )}
    </div>
  );
}
