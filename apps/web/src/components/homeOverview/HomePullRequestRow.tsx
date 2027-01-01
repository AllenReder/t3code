import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type Msg, msg, useGT, useMessages } from "gt-react";
import { MessageSquareIcon } from "lucide-react";
import { memo, type MouseEvent } from "react";

import { useOpenLink } from "../../browser/useOpenLink";
import { useOpenChangeRequestLink } from "../../lib/openPullRequestLink";
import { cn } from "../../lib/utils";
import {
  PullRequestReviewDecisionGlyph,
  PullRequestStateGlyph,
  pullRequestChecksStatePresentation,
} from "../pullRequest/pullRequestPresentation";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { HomeOverviewRow, HomeRowAction, useOpenHomeThread } from "./HomeOverviewRow";
import type { HomePullRequest, PullRequestReadiness } from "./homeOverview.logic";

const WARNING = "text-warning-foreground";
const DANGER = "text-destructive-foreground";

const READINESS: Record<PullRequestReadiness, { label: string | Msg; className?: string }> = {
  conflicting: { label: msg("Has conflicts"), className: DANGER },
  "changes-requested": { label: msg("Changes requested"), className: WARNING },
  failing: { label: msg("Checks failing"), className: DANGER },
  ready: {
    label: msg("Ready to merge"),
    className: "text-success-foreground",
  },
  behind: { label: msg("Needs a rebase"), className: WARNING },
  "review-required": { label: msg("Awaiting review") },
  pending: { label: msg("Checks running") },
  open: { label: msg("Mergeability unknown") },
  draft: { label: msg({ context: "pull request state" })`Draft` },
  unsynced: { label: msg("Status not read yet") },
};

export const HomePullRequestRow = memo(function HomePullRequestRow({
  pullRequest,
}: {
  readonly pullRequest: HomePullRequest;
}) {
  const gt = useGT();
  const m = useMessages();
  const openThread = useOpenHomeThread();
  const openChangeRequest = useOpenChangeRequestLink();
  const { link, thread, readiness } = pullRequest;
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const openLink = useOpenLink(threadRef);
  const { snapshot } = link;
  const checks = snapshot?.checksState
    ? pullRequestChecksStatePresentation(snapshot.checksState, m)
    : null;
  const open = (event: MouseEvent<HTMLElement>) => {
    if (openChangeRequest(event, link.url, undefined, thread.environmentId)) return;
    void openLink(link.url, { event }).catch((cause: unknown) => console.error(cause));
  };
  return (
    <HomeOverviewRow
      icon={
        snapshot ? (
          <PullRequestStateGlyph state={snapshot.state} isDraft={snapshot.isDraft} />
        ) : (
          <PullRequestGlyph.pullRequest aria-hidden className="size-4" />
        )
      }
      title={snapshot?.title ?? thread.title}
      onOpen={open}
      trailing={
        <span className="relative z-10 flex items-center gap-1.5">
          {checks ? (
            <SharedTooltipTrigger render={<span className="inline-flex" />} label={checks.label}>
              <checks.Icon
                role="img"
                aria-label={checks.label}
                className={cn("size-3.5", checks.toneClassName)}
              />
            </SharedTooltipTrigger>
          ) : null}
          {snapshot?.reviewDecision ? (
            <PullRequestReviewDecisionGlyph decision={snapshot.reviewDecision} />
          ) : null}
        </span>
      }
      meta={
        <>
          <span className={READINESS[readiness].className}>{m(READINESS[readiness].label)}</span>
          {" · "}
          <span dir="ltr">
            {link.repository}#{link.number}
          </span>
        </>
      }
      actions={
        <HomeRowAction
          label={gt`Open thread ${{ title: thread.title }}`}
          onClick={() => openThread(threadRef)}
        >
          <MessageSquareIcon />
        </HomeRowAction>
      }
    />
  );
});
