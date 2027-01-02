import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { canSnooze } from "@t3tools/client-runtime/state/thread-settled";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { CheckIcon } from "lucide-react";
import { type MouseEvent, type ReactNode, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { usePrimarySettings } from "../../hooks/useSettings";
import { useThreadActions } from "../../hooks/useThreadActions";
import { useProject } from "../../state/entities";
import { useEnvironmentIdentities } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { textDirection } from "../../textDirection";
import { buildThreadRouteParams } from "../../threadRoutes";
import { SnoozeMenuButton } from "../sidebar/SidebarThreadRow";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { stackedThreadToast, toastManager } from "../ui/toast";

export function useOpenHomeThread() {
  const navigate = useNavigate();
  return (ref: ScopedThreadRef) =>
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
}

/** A row's project, and its machine when more than one is known. */
export function HomePlace(props: ScopedProjectRef) {
  const project = useProject(props);
  const machines = useEnvironmentIdentities();
  const machine =
    machines.length > 1
      ? machines.find(({ environmentId }) => environmentId === props.environmentId)?.label
      : undefined;
  return <bdi>{[project?.title, machine].filter(Boolean).join(" · ")}</bdi>;
}

/** One line of a card. The title opens the row's subject, and the whole row is its target. */
export function HomeOverviewRow(props: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly onOpen: (event: MouseEvent<HTMLElement>) => void;
  readonly trailing?: ReactNode;
  readonly actions?: ReactNode;
  /** Short facts about the row, separated by the caller. */
  readonly meta?: ReactNode;
  readonly detail?: string | null | undefined;
  readonly children?: ReactNode;
}) {
  return (
    <li className="relative px-3 py-2 text-xs text-muted-foreground [contain-intrinsic-block-size:auto_40px] [content-visibility:auto] hover:bg-foreground/[0.025]">
      <div className="flex min-h-6 items-center gap-2">
        <span className="inline-flex size-4 shrink-0 items-center justify-center">
          {props.icon}
        </span>
        <button
          type="button"
          dir={textDirection(props.title)}
          onClick={props.onOpen}
          className="min-w-0 flex-1 cursor-pointer truncate text-start text-sm text-foreground outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
        >
          {props.title}
        </button>
        {props.trailing === undefined ? null : (
          <span className="shrink-0 tabular-nums">{props.trailing}</span>
        )}
        {props.actions ? (
          <span className="relative z-10 -me-1.5 flex h-6 shrink-0 items-stretch">
            {props.actions}
          </span>
        ) : null}
      </div>
      {props.meta ? <div className="truncate ps-6">{props.meta}</div> : null}
      {props.detail ? (
        <p className="mt-0.5 line-clamp-2 ps-6 text-muted-foreground/80" dir="auto">
          {props.detail}
        </p>
      ) : null}
      {props.children}
    </li>
  );
}

export function HomeRowAction(props: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly expanded?: boolean;
  readonly onClick: (event: MouseEvent<HTMLElement>) => void;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={props.label}
          aria-expanded={props.expanded}
          disabled={props.disabled}
          onClick={props.onClick}
        />
      }
      label={props.label}
    >
      {props.children}
    </SharedTooltipTrigger>
  );
}

/** Snooze and settle, with the sidebar's menu, rules and undo notice. */
export function HomeThreadActions({ thread }: { readonly thread: EnvironmentThreadShell }) {
  const gt = useGT();
  const messages = useMessages();
  const { settleThread, snoozeThread } = useThreadActions();
  const canOperate = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const snoozable = canSnooze(thread, { now: `${useNowMinute()}:00.000Z` });
  if (!canOperate) return null;

  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const run = async (
    action: ReturnType<typeof settleThread> | ReturnType<typeof snoozeThread>,
    failureTitle: string,
  ) => {
    setBusy(true);
    const result = await action;
    setBusy(false);
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: failureTitle,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), messages) ?? gt`An error occurred.`,
      }),
    );
  };
  return (
    <>
      {snoozable ? (
        <SnoozeMenuButton
          open={snoozeOpen}
          onOpenChange={setSnoozeOpen}
          onSnooze={(preset) =>
            void run(snoozeThread(ref, preset.snoozedUntil), gt`Failed to snooze thread`)
          }
          timestampFormat={timestampFormat}
          environmentId={thread.environmentId}
          onDismissWoke={null}
        />
      ) : null}
      <HomeRowAction
        label={gt`Settle thread`}
        disabled={busy}
        onClick={() => void run(settleThread(ref), gt`Failed to settle thread`)}
      >
        <CheckIcon />
      </HomeRowAction>
    </>
  );
}
