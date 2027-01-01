import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { reportedScheduledRunStatus } from "@t3tools/contracts/scheduledTask";
import { useNavigate } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import { PlayIcon } from "lucide-react";
import { memo, useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { RelativeTime } from "../RelativeTime";
import { ScheduledRelativeLabel } from "../settings/ScheduledRelativeLabel";
import { scheduleLabel } from "../settings/scheduledTasksSettings.logic";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { HomeOverviewRow, HomeRowAction } from "./HomeOverviewRow";
import type { HomeScheduledTask } from "./homeOverview.logic";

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
  place,
}: {
  readonly item: HomeScheduledTask;
  readonly place: string;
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
  const status = reportedScheduledRunStatus(task);
  const runNow = async () => {
    setStarting(true);
    const result = await runTask({ environmentId, input: { id: task.id } });
    setStarting(false);
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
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
          <bdi>{place}</bdi>
        </>
      }
      detail={task.blockedByPolicy ?? (status === "failed" ? task.lastRunError : null)}
      actions={
        // Webhook tasks need a request from their URL.
        task.schedule.type === "webhook" ? null : (
          <HomeRowAction
            label={gt`Run ${{ title: task.title }} now`}
            disabled={!canRun || starting || task.lastRunStatus === "running"}
            onClick={() => void runNow()}
          >
            <PlayIcon />
          </HomeRowAction>
        )
      }
    />
  );
});
