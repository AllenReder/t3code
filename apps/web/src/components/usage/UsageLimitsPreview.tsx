import { nextPoolReset, previewLimitPools } from "@t3tools/client-runtime/state/usage";
import {
  collectLimitAccounts,
  type LimitPool,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useUsageLimits } from "../../state/usage";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { Button } from "../ui/button";
import { RefreshIcon } from "../ui/refresh-icon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { barColor, UsageLimitBar, useUsageLimitBar } from "./UsageLimitBar";

function PoolRow({
  window,
  color,
  now,
}: {
  readonly window: LimitPoolWindow;
  readonly color: string;
  readonly now: number;
}) {
  const m = useMessages();
  const bar = useUsageLimitBar(window.remainingPercent, window.paceRemainingPercent);
  const nextReset = nextPoolReset(window, now);
  return (
    <div className="col-span-full grid grid-cols-subgrid items-baseline gap-y-1">
      <span className="col-start-1 min-w-0 truncate text-xs text-muted-foreground">
        {window.label}
      </span>
      {nextReset ? (
        <span className="col-start-2 pl-2 text-right text-2xs tabular-nums text-muted-foreground">
          {formatDuration(nextReset.at - now, m)}
        </span>
      ) : null}
      <span className="col-start-3 pl-1.5 text-right text-xs font-medium tabular-nums text-foreground">
        {bar.displayed}%
      </span>
      <div className="col-span-full h-1.5">
        <UsageLimitBar bar={bar} color={color} />
      </div>
    </div>
  );
}

function PoolPreview({ pool, now }: { readonly pool: LimitPool; readonly now: number }) {
  const label = providerClients.get(pool.driver)?.label ?? String(pool.driver);
  const color = barColor(pool.driver);
  return (
    <section className="col-span-full grid grid-cols-subgrid gap-y-2">
      <h3 className="col-span-full flex items-center gap-1.5 text-xs font-medium text-foreground">
        <ProviderInstanceIcon
          driverKind={pool.driver}
          displayName={label}
          indicatorBackground="var(--popover)"
          className="size-4"
          iconClassName="size-3 text-foreground/80"
        />
        {label}
      </h3>
      <div className="col-span-full grid grid-cols-subgrid gap-y-1.5">
        {pool.windows.map((window) => (
          <PoolRow key={`${window.kind}:${window.id}`} window={window} color={color} now={now} />
        ))}
      </div>
    </section>
  );
}

export function UsageLimitsPreview() {
  const { presentations, connectedIds, refreshLimits } = useUsageLimits();
  const [refreshing, setRefreshing] = useState(false);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const pools = previewLimitPools(collectLimitAccounts(presentations), now);
  const gt = useGT();

  const refresh = () => {
    if (refreshing) return;
    setRefreshing(true);
    void refreshLimits().finally(() => setRefreshing(false));
  };

  return (
    <div className="grid max-h-(--available-height) w-72 max-w-[calc(100vw-2rem)] grid-cols-[minmax(0,1fr)_auto_auto] gap-y-3 overflow-y-auto p-3">
      <div className="col-span-full flex items-center justify-between gap-3">
        <span className="text-xs font-medium text-foreground">
          <T>Usage</T>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="text-2xs text-muted-foreground">
            <T>All providers</T>
          </span>
          <SharedTooltipTrigger
            render={
              <Button
                aria-label={gt`Refresh limits`}
                aria-busy={refreshing}
                disabled={refreshing || connectedIds.length === 0}
                onClick={refresh}
                size="icon-micro"
                variant="ghost-muted"
              />
            }
            label={gt`Refresh limits`}
          >
            <RefreshIcon refreshing={refreshing} />
          </SharedTooltipTrigger>
        </span>
      </div>
      {pools.length === 0 ? (
        <p className="col-span-full text-xs text-muted-foreground">
          <T>No provider on the selected environments reports subscription limits.</T>
        </p>
      ) : (
        pools.map((pool) => <PoolPreview key={pool.driver} pool={pool} now={now} />)
      )}
    </div>
  );
}
