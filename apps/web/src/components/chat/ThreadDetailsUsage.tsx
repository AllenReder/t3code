import { secondTick, toServerClock } from "@t3tools/client-runtime/clock";
import { nextPoolReset } from "@t3tools/client-runtime/state/usage";
import { useAtomValue } from "@effect/atom-react";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  type LimitPace,
  type LimitPoolMember,
  type LimitPoolWindow,
  paceOf,
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import { formatDuration, limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { msg, part, plural, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, LayersIcon, TimerIcon, TrendingUpIcon } from "lucide-react";
import { use, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useContextMeter } from "../../state/contextMeter";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { cn } from "../../lib/utils";
import { visibleClock } from "../../lib/visibleClock";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { providerClients } from "../settings/providerDriverMeta";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { UsageAccessDialog } from "../usage/UsageAccessDialog";
import { AccountChip, accountInitials } from "../usage/UsageLimitsPooled";
import { readUsagePagePreferences, saveUsagePagePreferences } from "../usage/usagePagePreferences";
import { HiddenThreadContext } from "./backgroundThread";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_CHEVRON_CLASS,
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS,
} from "./threadDetailsPanelStyles";
import {
  poolSources,
  resolveThreadDetailsLimits,
  resolveThreadHttpQuotas,
  threadQuotaPeriod,
} from "./ThreadDetailsUsage.logic";

const LegacyCollapsedLimitGroups = Schema.Array(Schema.String);
const isLegacyCollapsed = Schema.is(LegacyCollapsedLimitGroups);
const CollapsedLimitGroups = Schema.Union([
  LegacyCollapsedLimitGroups,
  Schema.Record(Schema.String, Schema.Boolean),
]);

const PACE_LABEL: Record<LimitPace, string> = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
};

export interface ThreadDetailsUsageInput {
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly model: string | null;
  readonly sources: UsageLimitSourceSnapshots;
}

export type UsageTone = "error" | "warning" | null;

function limitTone(left: number, ahead = false): UsageTone {
  if (left <= 10) return "error";
  if (left <= 20 || ahead) return "warning";
  return null;
}

function isCodexPro(plan: string | undefined) {
  return /^ChatGPT Pro\b/.test(plan ?? "");
}

function openUsageLimits() {
  saveUsagePagePreferences({ ...readUsagePagePreferences(), metric: "limits" });
}

export function ThreadDetailsUsage({
  environmentId,
  providerInstanceId,
  model,
  sources,
  cwd,
}: ThreadDetailsUsageInput & {
  readonly environmentId: EnvironmentId;
  readonly cwd: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const providers = resolveProvidersForCwd(
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS,
    cwd,
  );
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const limitsRef = useRef<HTMLDivElement>(null);
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const resolved = resolveThreadDetailsLimits(providerInstanceId, model, providers, sources, now);
  const quotas = resolveThreadHttpQuotas(providerInstanceId, sources);

  const provider = providers.find((entry) => entry.instanceId === providerInstanceId);
  const limits = resolved?.kind === "instance" ? resolved.limits : undefined;
  const notice = limits && limitsNotice(limits, m);
  const windows =
    resolved?.kind === "pool" ? resolved.windows : notice ? [] : (limits?.windows ?? []);
  const rows = [
    ...windows.map((window) => ({
      key: `${window.kind}:${window.id}`,
      window,
      accountLabel: undefined,
      driver: "members" in window ? window.members[0]?.account.driver : provider?.driver,
    })),
    ...quotas.map((quota) => ({ ...quota, driver: provider?.driver })),
  ];
  const groups = Object.entries(
    Arr.groupBy(rows, ({ driver, accountLabel }) => JSON.stringify([driver, accountLabel])),
  ).map(([key, group]) => {
    const { driver, accountLabel } = group[0];
    // HTTP quotas use the instance's icon but have their own window ids and no durations.
    const nativeDriver = accountLabel === undefined ? driver : undefined;
    const limits = group.map(({ key, window }) => ({
      key,
      reading: limitReading(window, now, showUsed),
      period: threadQuotaPeriod(nativeDriver, window),
    }));
    const general =
      nativeDriver === "claudeAgent"
        ? limits.filter(
            ({ reading: { window } }) => window.kind !== "weekly" || window.id === "seven_day",
          )
        : limits;
    // Keep the group's default state when only Antigravity's secondary buckets report.
    const collapsedByDefault = general.some(({ reading }) => reading.window.kind === "weekly");
    const overview =
      nativeDriver === "antigravity" ? general.filter(({ period }) => period !== null) : general;
    const weeklyLimits = overview.filter(({ reading }) => reading.window.kind === "weekly");
    return { key, group, limits, overview, weeklyLimits, collapsedByDefault };
  });
  const [saved, setCollapsed] = useLocalStorage(
    `t3code:thread-details:collapsed-limits:${JSON.stringify([environmentId, providerInstanceId])}`,
    {},
    CollapsedLimitGroups,
  );
  function collapsedGroups(value: typeof saved) {
    if (!isLegacyCollapsed(value)) return value;
    // The old array implicitly marked every other visible group as open.
    return Object.fromEntries([
      ...groups.map(({ key }) => [key, false] as const),
      ...value.map((key) => [key, true] as const),
    ]);
  }
  const collapsed = collapsedGroups(saved);
  if (!resolved && quotas.length === 0) return null;

  return (
    <div
      role="group"
      aria-label={gt`Usage limits`}
      data-thread-details-compact-rows={
        limits?.needsUsageAccess || rows.length === 0 ? true : undefined
      }
    >
      <div
        ref={limitsRef}
        className="grid grid-cols-[auto_minmax(3rem,1fr)_auto] gap-x-3 gap-y-1 text-xs"
      >
        {limits?.needsUsageAccess && providerInstanceId !== null ? (
          <UsageAccessRow
            environmentId={environmentId}
            instanceId={providerInstanceId}
            providers={providers}
          />
        ) : notice && quotas.length === 0 ? (
          <UsageRow
            label={gt({ context: "usage limits row label" })`Limits`}
            fill={null}
            tone={null}
            value={gt`Unavailable`}
            description={[notice]}
            tooltip={<span className="text-foreground">{notice}</span>}
            opensUsage
          />
        ) : null}
        {groups.map(({ key, group, limits, overview, weeklyLimits, collapsedByDefault }) => {
          const { driver, accountLabel, window: first } = group[0];
          const pool = "members" in first ? first : null;
          const label =
            (driver === provider?.driver && !pool && provider?.displayName?.trim()) ||
            (driver ? (providerClients.get(driver)?.label ?? driver) : gt`Usage limits`);
          const count = pool?.columns.length ?? 1;
          const weekly = weeklyLimits.find(({ period }) => period === "7d") ?? weeklyLimits[0];
          const summary = weekly ? [weekly] : overview.length > 3 ? overview.slice(0, 2) : overview;
          const overflow = (weekly ? weeklyLimits : overview).length - summary.length;
          const isCollapsed = collapsed[key] ?? collapsedByDefault;
          const fiveHour = overview.find(({ period }) => period === "5h")?.reading;
          const sevenDay = weekly?.period === "7d" ? weekly.reading : undefined;
          const headline =
            !sevenDay && summary.length === 1 && (weekly || fiveHour) ? summary[0] : undefined;
          const fullWeek =
            driver === "codex" &&
            !fiveHour &&
            !!sevenDay &&
            (sevenDay.pool
              ? sevenDay.pool.members.every(({ account }) => isCodexPro(account.plan))
              : isCodexPro(provider?.auth.label));
          return (
            <Collapsible
              key={key}
              open={!isCollapsed}
              onOpenChange={(open) =>
                setCollapsed((current) => ({ ...collapsedGroups(current), [key]: !open }))
              }
              className="col-span-3 min-w-0"
            >
              <CollapsibleTrigger render={<ThreadDetailsControl />} className="group/limits">
                {driver ? (
                  <ProviderInstanceIcon
                    driverKind={driver}
                    displayName={label}
                    iconClassName="size-4"
                  />
                ) : null}
                <span className="flex min-w-0 items-baseline gap-1.5">
                  <span className="truncate">{label}</span>
                  {headline ? (
                    <span
                      aria-hidden={headline.period !== null}
                      className="truncate text-xs font-normal text-muted-foreground group-aria-expanded/limits:hidden"
                    >
                      {headline.reading.window.label}
                    </span>
                  ) : null}
                  {accountLabel ? (
                    <span className="truncate text-xs font-normal text-muted-foreground">
                      {accountLabel}
                    </span>
                  ) : count > 1 ? (
                    <span className="hidden truncate text-xs font-normal text-muted-foreground group-aria-expanded/limits:inline">
                      {m(
                        msg`${plural(
                          { count },
                          {
                            one: part`${{ count }} account`,
                            other: part`${{ count }} accounts`,
                          },
                        )}`,
                      )}
                    </span>
                  ) : null}
                </span>
                <span className="ms-auto flex shrink-0 items-center gap-2">
                  {isCollapsed && (fiveHour || sevenDay) ? (
                    <QuotaRing
                      fiveHour={fiveHour}
                      sevenDay={sevenDay}
                      fullWeek={fullWeek}
                      family={driver === "antigravity" ? "Gemini" : undefined}
                      showUsed={showUsed}
                    />
                  ) : (
                    <span
                      className={cn(
                        "flex items-center text-xs tabular-nums group-aria-expanded/limits:hidden",
                        weekly ? "gap-1.5" : "gap-3",
                      )}
                    >
                      {summary.map(({ key, reading: { window, displayed, tone } }) => (
                        <span key={key} className={limitValueColor(tone)}>
                          {!weekly && <span className="sr-only">{window.label} </span>}
                          {displayed}%
                        </span>
                      ))}
                      {overflow > 0 ? (
                        <span className="text-muted-foreground">+{overflow}</span>
                      ) : null}
                      {summary.length === 0 ? (
                        <span className="text-muted-foreground">{gt`Unavailable`}</span>
                      ) : (
                        <span className="sr-only">
                          {showUsed
                            ? gt({ context: "consumed usage" })`Used`
                            : gt({ context: "remaining usage" })`Left`}
                        </span>
                      )}
                    </span>
                  )}
                  <ChevronDownIcon
                    aria-hidden
                    className={cn(
                      THREAD_DETAILS_PANEL_CHEVRON_CLASS,
                      "-rotate-90 transition-transform group-aria-expanded/limits:rotate-0 motion-reduce:transition-none rtl:group-aria-[expanded=false]/limits:rotate-90",
                    )}
                  />
                </span>
              </CollapsibleTrigger>
              <CollapsiblePanel>
                <div
                  className={cn(
                    "mx-px flex flex-wrap gap-x-1.5 gap-y-1 pe-2.5 pt-0.5",
                    driver ? "ps-9" : "ps-2.5",
                  )}
                >
                  {limits.flatMap(({ key, reading }) => {
                    const { weeklyMembers } = reading;
                    const props = { anchor: limitsRef, now, showUsed, accountLabel };
                    if (!weeklyMembers) {
                      return <LimitRow key={key} {...props} reading={reading} />;
                    }
                    return weeklyMembers.map((member) => (
                      <LimitRow
                        key={JSON.stringify([key, member.account.key])}
                        {...props}
                        member={member}
                        reading={limitReading(member.window, now, showUsed)}
                      />
                    ));
                  })}
                </div>
              </CollapsiblePanel>
            </Collapsible>
          );
        })}
      </div>
    </div>
  );
}

/** Limits that need T3 to read the agent's sign-in, which the user has not allowed yet. */
function UsageAccessRow({
  environmentId,
  instanceId,
  providers,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly providers: readonly ServerProvider[];
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const canAnswer = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const provider = providers.find((entry) => entry.instanceId === instanceId);
  if (provider === undefined) return null;
  return (
    <>
      <div className="col-span-3 grid h-6 grid-cols-subgrid items-center px-2.5">
        <span className="text-muted-foreground">
          {gt({ context: "usage limits row label" })`Limits`}
        </span>
        <span className="col-span-2 text-end">
          {canAnswer ? (
            <Button size="micro" variant="outline" onClick={() => setOpen(true)}>
              {gt({ context: "allow reading an agent's usage limits" })`Set up`}
            </Button>
          ) : (
            <span className="text-muted-foreground">{gt`Unavailable`}</span>
          )}
        </span>
      </div>
      {open ? (
        <UsageAccessDialog
          prompts={[
            {
              environmentId,
              environmentLabel: "",
              instanceId,
              driver: provider.driver,
            },
          ]}
          onOpenChange={setOpen}
        />
      ) : null}
    </>
  );
}

const USAGE_ROW_CLASS =
  "text-foreground/80 outline-none hover:text-foreground hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:data-popup-open:bg-white/[0.08]";

/** Whole seconds until a host-stamped time. Ticks only while on screen and above 0. */
function useSecondsUntil(environmentId: EnvironmentId, hostTimeMs: number): number {
  const clock = visibleClock(secondTick, useOwnerWindow());
  const hidden = use(HiddenThreadContext);
  const getSnapshot = () =>
    Math.max(
      0,
      Math.floor((hostTimeMs - toServerClock(environmentId, clock.getSnapshot())) / 1000),
    );
  const subscribe = (listener: () => void) => {
    if (hidden || getSnapshot() === 0) return () => {};
    const stop = clock.subscribe(() => {
      if (getSnapshot() === 0) stop();
      listener();
    });
    return stop;
  };
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

const USAGE_BAR_CLASS =
  "relative isolate flex min-h-8 items-center justify-between gap-1 rounded-md px-2 py-1";

function UsageFill({
  fill,
  tone,
  tick,
  className,
}: {
  readonly fill: number;
  readonly tone: UsageTone | "success";
  readonly tick: number | null;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-[inherit] bg-foreground/[0.035] dark:bg-foreground/[0.055]",
        className,
      )}
    >
      <span
        className={cn(
          "absolute inset-y-0 start-0",
          tone === "error"
            ? "bg-error/15"
            : tone === "warning"
              ? "bg-warning/15"
              : tone === "success"
                ? "bg-success/15"
                : "bg-foreground/10",
        )}
        style={{ width: `${fill}%` }}
      />
      {tick !== null ? (
        <span
          className="absolute inset-y-0 w-px border-y-5 border-foreground/50"
          style={{ insetInlineStart: `clamp(3px, ${tick}%, calc(100% - 4px))` }}
        />
      ) : null}
    </span>
  );
}

const METER_ROW_CLASS = cn(
  USAGE_ROW_CLASS,
  THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS,
  // Matches the panel rows' box (transparent side borders included) so hover edges line up.
  "group/meter flex cursor-default items-center rounded-lg border-x border-transparent text-xs",
);

const METER_FILL_CLASS =
  "group-hover/meter:bg-foreground/[0.02] dark:group-hover/meter:bg-foreground/[0.03]";

/** Counts down in its own component, so the tick renders this row and not the card around it. */
export function ThreadDetailsPromptCache({
  environmentId,
  expiresAtMs,
  ttlMs,
}: {
  readonly environmentId: EnvironmentId;
  readonly expiresAtMs: number;
  readonly ttlMs: number | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const secondsLeft = useSecondsUntil(environmentId, expiresAtMs);
  const expired = secondsLeft === 0;
  const fill = ttlMs === null ? null : Math.min(100, (secondsLeft * 100_000) / ttlMs);
  const tone = expired || fill === null ? null : limitTone(fill);
  const time = formatUpcomingTimestamp(
    DateTime.formatIso(DateTime.makeUnsafe(expiresAtMs - toServerClock(environmentId, 0))),
    timestampFormat,
    undefined,
    undefined,
    m,
  );
  const title = expired
    ? gt`Prompt cache expired at ${{ time }}`
    : gt`Prompt cache expires at ${{ time }}`;
  const detail = expired
    ? gt`The next message sends the whole conversation again without the cache.`
    : gt`Each request to Claude renews it.`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <div
            role="img"
            tabIndex={0}
            // Names the time and not the countdown, which would change the name every second.
            aria-label={`${title}. ${detail}`}
            className={METER_ROW_CLASS}
          />
        }
      >
        <TimerIcon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
        <span className={cn(USAGE_BAR_CLASS, "min-w-0 flex-1")}>
          {fill !== null ? (
            <UsageFill
              fill={fill}
              tone={tone ?? "success"}
              tick={null}
              className={METER_FILL_CLASS}
            />
          ) : null}
          <span className="truncate">{gt({
            context: "Claude prompt cache row label",
          })`Prompt cache`}</span>
          <span
            className={cn(
              "ms-auto shrink-0 font-medium tabular-nums",
              expired ? "text-muted-foreground" : limitValueColor(tone),
              tone && "light:brightness-85",
            )}
          >
            {expired
              ? gt({ context: "prompt cache state" })`Expired`
              : `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`}
          </span>
        </span>
      </TooltipTrigger>
      <TooltipPopup side="left" sideOffset={26} describesTrigger={false}>
        <div className="flex max-w-60 flex-col gap-0.5">
          <span className="text-foreground">{title}</span>
          <span className="text-muted-foreground">{detail}</span>
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}

export function ThreadDetailsContext({
  environmentId,
  providerInstanceId,
  usage,
}: {
  readonly environmentId: EnvironmentId;
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly usage: ContextWindowSnapshot;
}) {
  const { maxTokens, used, threshold, tick, pressure } = useContextMeter(
    environmentId,
    providerInstanceId,
    usage,
  );
  const tone = pressure === null ? null : limitTone(100 - pressure);
  const { inputTokens = null, cachedInputTokens = null, outputTokens = null } = usage;
  const gt = useGT();
  const locale = useFormattingLocale();
  const usedTokens = formatContextWindowTokens(usage.usedTokens, locale);
  const windowTokens = maxTokens === null ? null : formatContextWindowTokens(maxTokens, locale);
  const title =
    used !== null ? gt`Context: ${{ used }}% used` : gt`Context: ${{ usedTokens }} tokens used`;
  // NVDA splits browse mode lines at 100 characters, so the spoken details stay shorter than the tooltip.
  const description = [
    windowTokens !== null ? gt`${{ used: usedTokens }} of ${{ max: windowTokens }} tokens` : null,
    inputTokens !== null
      ? gt`Input: ${{ tokens: formatContextWindowTokens(inputTokens, locale) }}`
      : null,
    inputTokens !== null && cachedInputTokens !== null && cachedInputTokens > 0
      ? gt({
          context: "input tokens read from the cache",
        })`Cached: ${{ tokens: formatContextWindowTokens(cachedInputTokens, locale) }}`
      : null,
    outputTokens !== null
      ? gt`Output: ${{ tokens: formatContextWindowTokens(outputTokens, locale) }}`
      : null,
    threshold !== null
      ? gt({
          context: "token count at which the context is compacted automatically",
        })`Compacts at ${{ tokens: formatContextWindowTokens(threshold, locale) }}`
      : null,
  ].filter((detail) => detail !== null);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <div
            role="img"
            tabIndex={0}
            aria-label={[title, ...description].join(". ")}
            className={METER_ROW_CLASS}
          />
        }
      >
        <LayersIcon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
        <span className={cn(USAGE_BAR_CLASS, "min-w-0 flex-1 flex-wrap gap-y-0")}>
          {used !== null ? (
            <UsageFill fill={used} tone={tone} tick={tick} className={METER_FILL_CLASS} />
          ) : null}
          <span className="truncate">{gt({
            context: "context window row label",
          })`Context`}</span>
          <span className="ms-auto inline-flex shrink-0 items-center gap-2 font-medium tabular-nums">
            <span dir="ltr">
              {windowTokens !== null ? `${usedTokens} / ${windowTokens}` : usedTokens}
            </span>
            {used !== null ? (
              <span className={cn(limitValueColor(tone), tone && "light:brightness-85")}>
                {used}%
              </span>
            ) : null}
          </span>
        </span>
      </TooltipTrigger>
      <TooltipPopup side="left" sideOffset={26} describesTrigger={false}>
        <div className="flex flex-col gap-0.5">
          <span className="text-foreground">{title}</span>
          {maxTokens !== null ? (
            <span className="text-muted-foreground">
              {gt`${{ used: usage.usedTokens.toLocaleString(locale) }} of ${{ max: maxTokens.toLocaleString(locale) }} tokens`}
            </span>
          ) : null}
          {inputTokens !== null ? (
            <span className="text-muted-foreground">
              {cachedInputTokens !== null && cachedInputTokens > 0
                ? gt`Input: ${{ tokens: inputTokens.toLocaleString(locale) }}, ${{ cached: cachedInputTokens.toLocaleString(locale) }} cached`
                : gt`Input: ${{ tokens: inputTokens.toLocaleString(locale) }}`}
            </span>
          ) : null}
          {outputTokens !== null ? (
            <span className="text-muted-foreground">
              {gt`Output: ${{ tokens: outputTokens.toLocaleString(locale) }}`}
            </span>
          ) : null}
          {threshold !== null ? (
            <span className="text-muted-foreground">
              {gt`Compacts automatically at about ${{ tokens: threshold.toLocaleString(locale) }} tokens.`}
            </span>
          ) : null}
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}

function limitReading(
  window: ServerProviderUsageWindow | LimitPoolWindow,
  now: number,
  showUsed: boolean,
) {
  const pool = "members" in window ? window : null;
  const weeklyMembers =
    pool?.kind === "weekly" && pool.columns.length > 1
      ? pool.columns.filter((column) => column.window !== null)
      : null;
  let left = pool ? pool.remainingPercent : remainingPercent(window);
  if (weeklyMembers) {
    // The Usage page weights some plans by capacity. Here each reporting account counts once.
    const used = weeklyMembers.reduce((sum, member) => sum + member.window.usedPercent, 0);
    left = Math.round(100 - used / weeklyMembers.length);
  }
  const displayed = usageLimitDisplayPercent(left, showUsed);
  const pace = pool ? pool.pace : paceOf(window, now);
  const timeLeft = pool ? pool.paceRemainingPercent : paceRemainingPercent(window, now);
  const next = pool && nextPoolReset(pool, now);
  // A pooled limit can be ahead on average but refill before it runs out.
  const untilReset = pool ? next && paceRemainingPercent(next.member.window, now) : timeLeft;
  const ahead =
    pace === "ahead" && left > 0 && untilReset !== null && left < untilReset && untilReset < 100;
  const tone = limitTone(left, ahead);
  return { window, pool, weeklyMembers, left, displayed, pace, timeLeft, next, ahead, tone };
}

function limitValueColor(tone: UsageTone) {
  return tone === "error"
    ? "text-error-foreground"
    : tone === "warning"
      ? "text-warning-foreground"
      : "text-foreground";
}

function QuotaRing({
  fiveHour,
  sevenDay,
  fullWeek,
  family,
  showUsed,
}: {
  readonly fiveHour: ReturnType<typeof limitReading> | undefined;
  readonly sevenDay: ReturnType<typeof limitReading> | undefined;
  readonly fullWeek: boolean;
  readonly family: string | undefined;
  readonly showUsed: boolean;
}) {
  const gt = useGT();
  const gap = 30; // Includes the round caps on both sides of the gap.
  function arc(reading: ReturnType<typeof limitReading>, label: string, upper: boolean) {
    const value = showUsed
      ? gt`${{ label }}: ${{ used: reading.displayed }}% used`
      : gt`${{ label }}: ${{ left: reading.displayed }}% left`;
    return { reading, value, upper };
  }
  const arcs = [
    fiveHour && arc(fiveHour, gt`${{ hours: 5 }}h`, true),
    sevenDay && arc(sevenDay, gt`${{ days: 7 }}d`, false),
  ].filter((item) => item !== undefined);
  const ring = (
    <svg
      aria-hidden
      viewBox="-10 -10 20 20"
      className="size-4.5 overflow-visible"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
    >
      {arcs.map((item) => {
        const { reading, upper } = item;
        const sweep = fullWeek ? 360 : (upper ? 120 : 240) - gap;
        const track = `${sweep} 360`;
        const progress = reading.displayed > 0 ? `${(sweep * reading.displayed) / 100} 360` : null;
        // Mirror the lower arc so both allowances recede from the right.
        const rotation = fullWeek ? -90 : (upper ? -150 : -30) + gap / 2;
        return (
          <g key={reading.window.id} className="group/arc">
            {/* Fixed hit areas keep the boundary still as the strokes move. */}
            <TooltipTrigger
              payload={item}
              delay={0}
              render={
                <rect
                  className="pointer-events-auto"
                  fill="transparent"
                  stroke="none"
                  x="-14"
                  width="28"
                  y={fullWeek || upper ? -14 : -4}
                  height={fullWeek ? 28 : upper ? 10 : 18}
                />
              }
            />
            <g
              className={cn(
                limitValueColor(reading.tone),
                "origin-[0_0] transition-transform duration-150 ease-out group-hover/arc:scale-115 motion-reduce:transition-none",
                !fullWeek &&
                  (upper ? "group-hover/arc:-translate-y-px" : "group-hover/arc:translate-y-px"),
              )}
            >
              <g transform={`scale(${upper ? 1 : -1} 1) rotate(${rotation})`}>
                <circle
                  r="8"
                  pathLength="360"
                  strokeDasharray={progress ?? track}
                  strokeWidth={progress ? 4 : 1}
                  className="opacity-0 blur-xs transition-opacity duration-150 ease-out group-hover/arc:opacity-40 motion-reduce:transition-none dark:group-hover/arc:opacity-80"
                />
                <circle
                  r="8"
                  pathLength="360"
                  strokeDasharray={track}
                  className="text-foreground/20"
                />
                {progress ? <circle r="8" pathLength="360" strokeDasharray={progress} /> : null}
              </g>
            </g>
          </g>
        );
      })}
    </svg>
  );
  return (
    <>
      <span className="sr-only">
        {[family, ...arcs.map(({ value }) => value)].filter(Boolean).join(". ")}
      </span>
      <Tooltip<(typeof arcs)[number]>>
        {({ payload }) => (
          <>
            {ring}
            <TooltipPopup
              side={payload?.upper || fullWeek ? "top" : "bottom"}
              describesTrigger={false}
            >
              {family ? `${family} · ` : null}
              {payload?.value}
            </TooltipPopup>
          </>
        )}
      </Tooltip>
    </>
  );
}

function LimitRow({
  anchor,
  reading,
  member,
  now,
  accountLabel,
  showUsed,
}: {
  readonly anchor: RefObject<HTMLDivElement | null>;
  readonly reading: ReturnType<typeof limitReading>;
  readonly member?: LimitPoolMember;
  readonly now: number;
  readonly accountLabel: string | undefined;
  readonly showUsed: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const { window, pool, left, displayed, pace, timeLeft, next, ahead, tone } = reading;
  const accounts = pool?.members.length ?? 1;
  const from = member ? poolSources({ members: [member] }) : pool && poolSources(pool);
  const name = member?.account.displayName ?? member?.account.email;
  const chip = name?.includes("@") ? name : null;
  const identity = chip ? gt`Account ${{ initials: accountInitials(chip) }}` : name;
  const sourceLabels = from
    ? [...from.hubs, ...(from.signedIn ? [gt`Signed-in accounts`] : [])]
    : [];
  const tick = timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed);
  const resetsAt = "members" in window ? next?.member.window.resetsAt : window.resetsAt;
  const resetAt = resetsAt ? Date.parse(resetsAt) : Number.NaN;
  const reset =
    resetsAt && resetAt > now
      ? {
          duration: formatDuration(resetAt - now, m),
          time: formatUpcomingTimestamp(resetsAt, timestampFormat, now, undefined, m),
        }
      : null;
  const timing = [
    pace && timeLeft !== null
      ? `${m(PACE_LABEL[pace])} · ${gt`${{ timeLeft }}% of the window left`}`
      : null,
    reset
      ? accounts > 1 && next
        ? gt`+${{ percent: next.restoresPercent }}% in ${{ duration: reset.duration }} · ${{ time: reset.time }}`
        : gt`Resets in ${{ duration: reset.duration }} · ${{ time: reset.time }}`
      : null,
    sourceLabels.length > 0 ? gt`From ${{ sources: sourceLabels.join(", ") }}` : null,
  ].filter((detail) => detail !== null);
  const account = identity || accountLabel;
  const details = account ? [account, ...timing] : timing;
  const title = showUsed
    ? accounts > 1
      ? gt`${{ label: window.label }}: ${{ used: displayed }}% used across ${{ accounts }} accounts`
      : gt`${{ label: window.label }}: ${{ used: displayed }}% used`
    : accounts > 1
      ? gt`${{ label: window.label }}: ${{ left }}% left across ${{ accounts }} accounts`
      : gt`${{ label: window.label }}: ${{ left }}% left`;
  const ariaValue = showUsed ? gt`${{ used: displayed }}% used` : gt`${{ left }}% left`;
  const wide = member !== undefined || window.label.length > 9 || window.label.includes("·");
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            to="/usage"
            onClick={openUsageLimits}
            // A description is only read on focus, so NVDA browse mode would skip these details.
            aria-label={[
              accounts > 1 ? title : gt`${{ label: window.label }}: ${{ value: ariaValue }}`,
              ...timing,
              ...(account ? [account] : []),
            ].join(". ")}
            className={cn(
              USAGE_ROW_CLASS,
              USAGE_BAR_CLASS,
              "min-w-[45%] grow active:bg-black/[0.06] dark:active:bg-white/[0.12]",
              wide && "basis-full",
            )}
          />
        }
      >
        <UsageFill fill={displayed} tone={tone} tick={tick} />
        <span className="flex min-w-0 items-center gap-1.5 wrap-anywhere">
          {window.label}
          {chip ? (
            <AccountChip email={chip} />
          ) : name ? (
            <span className="truncate text-muted-foreground">{name}</span>
          ) : null}
        </span>
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-0.5 font-medium tabular-nums",
            limitValueColor(tone),
            tone && "light:brightness-85",
          )}
        >
          {ahead ? <TrendingUpIcon className="size-3" aria-hidden /> : null}
          {displayed}%
        </span>
      </TooltipTrigger>
      <TooltipPopup anchor={anchor} side="left" sideOffset={16} describesTrigger={false}>
        <div className="flex flex-col gap-0.5 text-muted-foreground">
          <span className="text-foreground">{title}</span>
          {details.map((detail) => (
            <span key={detail}>{detail}</span>
          ))}
          <span>{gt`Open usage`}</span>
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}

/** One label, hairline, and value row; the whole row opens the details tooltip. With `opensUsage` it links to the usage page. */
export function UsageRow({
  label,
  fill,
  tone,
  value,
  ariaValue = value,
  description = [],
  tooltip,
  opensUsage = false,
}: {
  readonly label: string;
  /** Bar fill from 0 to 100. Null hides the bar. */
  readonly fill: number | null;
  readonly tone: UsageTone;
  readonly value: string;
  readonly ariaValue?: string;
  /** Tooltip details a screen reader reads after the value, as part of the row's name. */
  readonly description?: readonly string[];
  readonly tooltip: ReactNode;
  readonly opensUsage?: boolean;
}) {
  const gt = useGT();
  // A description is only read on focus, so NVDA browse mode would skip these details.
  const rowProps = {
    "aria-label": [gt`${{ label }}: ${{ value: ariaValue }}`, ...description].join(". "),
    className: cn(
      "col-span-3 grid h-6 grid-cols-subgrid items-center rounded-lg px-2.5 outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:data-popup-open:bg-white/[0.08]",
      opensUsage
        ? "group cursor-pointer active:bg-black/[0.06] dark:active:bg-white/[0.12]"
        : "cursor-default",
    ),
  };
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          opensUsage ? (
            <Link to="/usage" onClick={openUsageLimits} {...rowProps} />
          ) : (
            // Without a role, NVDA browse mode ignores the label and reads the visible text.
            <div role="img" tabIndex={0} {...rowProps} />
          )
        }
      >
        <span className="max-w-28 truncate text-muted-foreground group-hover:text-foreground">
          {label}
        </span>
        {fill !== null ? (
          <span className="relative h-[3px] rounded-full bg-muted-foreground/30 dark:bg-muted-foreground/20 forced-colors:outline">
            {fill > 0 ? (
              <span
                className={cn(
                  "absolute inset-y-0 left-0 rounded-full",
                  "forced-colors:bg-[Highlight]",
                  tone === "error"
                    ? "bg-error"
                    : tone === "warning"
                      ? "bg-warning"
                      : "bg-muted-foreground",
                )}
                style={{ width: `max(${fill}%, 6px)` }}
              />
            ) : null}
          </span>
        ) : null}
        <span
          className={cn(
            // Text-only rows span the bar column so they never widen the shared value column.
            "text-end font-medium whitespace-nowrap tabular-nums",
            fill === null && "col-span-2",
            tone
              ? limitValueColor(tone)
              : fill === null
                ? "text-muted-foreground"
                : "text-foreground/80",
          )}
        >
          {value}
        </span>
      </TooltipTrigger>
      {/* Rows sit 8px inside the card; clear its edge instead of overlapping it. */}
      <TooltipPopup side="left" sideOffset={16} describesTrigger={description.length === 0}>
        <div className="flex flex-col gap-0.5">
          {tooltip}
          {opensUsage ? <span className="text-muted-foreground">{gt`Open usage`}</span> : null}
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}
