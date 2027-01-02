import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { reportedScheduledRunStatus } from "@t3tools/contracts/scheduledTask";
import { useNavigate } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import { MoreHorizontalIcon, PlayIcon } from "lucide-react";
import { memo, useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { RelativeTime } from "../RelativeTime";
import { ScheduledRelativeLabel } from "../settings/ScheduledRelativeLabel";
import { scheduleLabel } from "../settings/scheduledTasksSettings.logic";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { HomeOverviewRow, HomePlace } from "./HomeOverviewRow";
import { type HomeScheduledTask, isScheduledRunUnderWay } from "./homeOverview.logic";

const RUN_STATUS = {
  never: { label: msg("Never run"), dot: "bg-muted-foreground/40" },
  running: {
    label: msg({ context: "scheduled task run status" })`Running`,
    dot: "bg-info",
  },
  queued: { label: msg({ context: "scheduled task run status" })`Queued`, dot: "bg-warning" },
  succeeded: { label: msg("Succeeded"), dot: "bg-success" },
  failed: {
    label: msg({ context: "scheduled task run status" })`Failed`,
    dot: "bg-destructive",
  },
};

export const HomeScheduleRow = memo(function HomeScheduleRow({
  item,
}: {
  readonly item: HomeScheduledTask;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const { environmentId, task, timeZone } = item;
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const canRun = useAtomValue(serverEnvironment.runScheduledTaskNow.permissionAtom(environmentId));
  const runTask = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    label: "home overview run now",
  });
  const [starting, setStarting] = useState(false);
  // Held after the reply too, since the list can report the run later than the reply does.
  const [requested, setRequested] = useState<string | null>(null);
  const underWay = starting || isScheduledRunUnderWay(task, requested);
  const status = reportedScheduledRunStatus(task);
  const runNow = async () => {
    if (underWay || !canRun) return;
    setRequested(task.updatedAt);
    setStarting(true);
    const result = await runTask({ environmentId, input: { id: task.id } });
    setStarting(false);
    if (result._tag !== "Failure") return;
    setRequested(null);
    if (isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not run automation`,
        description: thrownErrorMessage(error, m) ?? String(error),
      }),
    );
  };
  return (
    <HomeOverviewRow
      icon={<span aria-hidden className={cn("size-1.5 rounded-full", RUN_STATUS[status].dot)} />}
      title={task.title}
      onOpen={() =>
        void navigate({
          to: "/settings/scheduled-tasks",
          search: { environmentId, taskId: task.id },
        })
      }
      trailing={
        task.blockedByPolicy !== undefined ? (
          gt({ context: "scheduled task cannot run because of a policy" })`Blocked`
        ) : !task.enabled ? (
          <T context="automation state">paused</T>
        ) : task.nextRunAt === null ? undefined : (
          <T>
            next <ScheduledRelativeLabel value={task.nextRunAt} />
          </T>
        )
      }
      meta={
        <>
          <span className={status === "failed" ? "text-destructive-foreground" : undefined}>
            {m(RUN_STATUS[status].label)}
          </span>
          {task.lastRunAt === null ? null : (
            <>
              {" "}
              <RelativeTime timestamp={task.lastRunAt} />
            </>
          )}
          {" · "}
          {scheduleLabel(task.schedule, timestampFormat, timeZone, task.nextRunAt, m)}
          {" · "}
          <HomePlace environmentId={environmentId} projectId={task.projectId} />
        </>
      }
      detail={task.blockedByPolicy ?? (status === "failed" ? task.lastRunError : null)}
      actions={
        // Webhook tasks need a request from their URL.
        task.schedule.type === "webhook" ? null : (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Actions for ${{ title: task.title }}`}
                />
              }
            >
              <MoreHorizontalIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem disabled={!canRun || underWay} onClick={() => void runNow()}>
                <PlayIcon />
                <T>Run now</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
        )
      }
    />
  );
});

/** Which machines' tasks are missing above, so a failed read never passes for an empty list. */
export function HomeScheduleFooter(props: { readonly notices: ReadonlyArray<string> }) {
  if (props.notices.length === 0) return null;
  return (
    <div
      role="status"
      className="border-t border-border/50 px-3 py-1.5 text-xs text-muted-foreground"
    >
      {props.notices.map((notice) => (
        <p key={notice} className="py-0.5 break-words" dir="auto">
          {notice}
        </p>
      ))}
    </div>
  );
}
