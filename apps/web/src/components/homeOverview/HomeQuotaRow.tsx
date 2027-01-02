import {
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import { formatResetsIn, limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon, GaugeIcon, RefreshCwIcon } from "lucide-react";
import { memo, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { useUsageLimits } from "../../state/usage";
import { RelativeTime } from "../RelativeTime";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { barColor, UsageLimitBar, useUsageLimitBar } from "../usage/UsageLimitBar";
import { HomeRowAction } from "./HomeOverviewRow";
import { type HomeLimitAccount, lowestRemaining } from "./homeOverview.logic";
import { updateHomeOverview, withHomeOverviewItem } from "./homeOverviewPreferences";

const LOW_PERCENT = 20;

const toneOf = (left: number) =>
  left <= LOW_PERCENT / 2
    ? "text-error-foreground"
    : left <= LOW_PERCENT
      ? "text-warning-foreground"
      : "text-foreground/80";

/** A window's share, as used or as left, whichever the user reads limits by. */
function LimitPercent({ left }: { readonly left: number }) {
  const gt = useGT();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const percent = usageLimitDisplayPercent(left, showUsed);
  return showUsed ? gt`${{ used: percent }}% used` : gt`${{ remaining: percent }}% left`;
}

function WindowRow({
  window,
  color,
  now,
}: {
  readonly window: ServerProviderUsageWindow;
  readonly color: string;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const left = remainingPercent(window);
  const bar = useUsageLimitBar(left, paceRemainingPercent(window, now));
  return (
    <>
      <span className="truncate" dir="auto">
        {window.label}
      </span>
      <span className="h-1.5 min-w-8">
        <UsageLimitBar bar={bar} color={color} />
      </span>
      <span className={cn("text-end tabular-nums", toneOf(left))}>
        <LimitPercent left={left} />
      </span>
      <span className="text-end tabular-nums">
        {formatResetsIn(window, now, m) ?? gt`Reset time unknown`}
      </span>
    </>
  );
}

export const HomeQuotaRow = memo(function HomeQuotaRow({
  account,
  folded,
}: {
  readonly account: HomeLimitAccount;
  readonly folded: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const { windows, driver } = account;
  const left = lowestRemaining(account);
  const name = account.name ?? (driver && (providerClients.get(driver)?.label ?? driver)) ?? "";
  const notice = account.limits && limitsNotice(account.limits, m);
  return (
    <li className="px-3 py-2 text-xs text-muted-foreground">
      <button
        type="button"
        aria-expanded={!folded}
        onClick={() =>
          updateHomeOverview((stored) => ({
            ...stored,
            foldedAccounts: withHomeOverviewItem(stored.foldedAccounts, account.key, !folded),
          }))
        }
        className="group/account flex min-h-6 w-full cursor-pointer items-center gap-2 rounded-sm text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {driver === null ? (
          <GaugeIcon aria-hidden className="size-4 shrink-0" />
        ) : (
          <ProviderInstanceIcon
            driverKind={driver}
            displayName={name}
            accentColor={account.accentColor}
            iconClassName="size-4"
          />
        )}
        <span className="truncate text-sm text-foreground" dir="auto">
          {name}
        </span>
        {account.detail ? (
          <span className="min-w-0 truncate" dir="auto">
            {account.detail}
          </span>
        ) : null}
        <span className="ms-auto flex shrink-0 items-center gap-1.5">
          {left !== null && left <= LOW_PERCENT ? (
            <span className={toneOf(left)}>
              {left === 0
                ? gt({ context: "provider limit used up" })`Used up`
                : gt({ context: "little of a provider limit is left" })`Running low`}
            </span>
          ) : folded && left !== null ? (
            <span className="tabular-nums">
              <LimitPercent left={left} />
            </span>
          ) : null}
          <ChevronDownIcon
            aria-hidden
            className="size-3.5 -rotate-90 group-aria-expanded/account:rotate-0 rtl:rotate-90 rtl:group-aria-expanded/account:rotate-0"
          />
        </span>
      </button>
      {folded ? null : windows.length > 0 ? (
        <div className="mt-1 grid grid-cols-[minmax(0,auto)_minmax(2rem,1fr)_auto_auto] items-center gap-x-3 gap-y-1 ps-6">
          {windows.map((window) => (
            <WindowRow
              key={`${window.kind}:${window.id}`}
              window={window}
              color={driver === null ? "var(--foreground)" : barColor(driver)}
              now={now}
            />
          ))}
        </div>
      ) : (
        <p className="ps-6">{notice ?? gt`No limits reported.`}</p>
      )}
    </li>
  );
});

/** What the numbers cover and how old they are, with the same refresh as the Usage page. */
export function HomeQuotaFooter(props: {
  readonly checkedAt: string | null;
  readonly notices: ReadonlyArray<string>;
}) {
  const gt = useGT();
  const { refreshLimits, connectedIds } = useUsageLimits();
  const [refreshing, setRefreshing] = useState(false);
  return (
    <div className="border-t border-border/50 px-3 py-1.5 text-xs text-muted-foreground">
      {props.notices.map((notice) => (
        <p key={notice} className="truncate py-0.5" dir="auto">
          {notice}
        </p>
      ))}
      <div className="flex min-h-6 items-center gap-2">
        <span className="min-w-0 flex-1 truncate">
          {gt`All accounts, not filtered by project`}
          {props.checkedAt === null ? null : (
            <>
              {" · "}
              <RelativeTime timestamp={props.checkedAt} />
            </>
          )}
        </span>
        <span className="-me-1.5">
          <HomeRowAction
            label={gt`Refresh limits`}
            disabled={refreshing || connectedIds.length === 0}
            onClick={async () => {
              setRefreshing(true);
              await refreshLimits();
              setRefreshing(false);
            }}
          >
            <RefreshCwIcon />
          </HomeRowAction>
        </span>
      </div>
    </div>
  );
}
