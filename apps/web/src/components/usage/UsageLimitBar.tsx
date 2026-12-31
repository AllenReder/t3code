import type { ServerProvider } from "@t3tools/contracts/server";
import { usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";

import { useClientSettings } from "../../hooks/useSettings";
import { PROVIDER_PRESENTATION } from "./usageProviders";

export function barColor(driver: ServerProvider["driver"]): string {
  const presentation = Object.values(PROVIDER_PRESENTATION).find(
    (entry) => entry.driverKind === driver,
  );
  return presentation?.color ?? "var(--foreground)";
}

// The tick sits in a transparent gap cut from the bar, clamped so it stays inside at 0% and 100%.
// The gap is a clip-path slot rather than a mask: a mask composites its layer and re-antialiases
// the bar's rounded ends, and the polygon reaches 1px past the box so only the slot edges clip.
function paceMarkStyles(timeLeft: number | null) {
  if (timeLeft === null) return null;
  const at = `clamp(3px, ${timeLeft}%, calc(100% - 3px))`;
  const [left, right] = [`calc(${at} - 3px)`, `calc(${at} + 3px)`];
  const [near, far] = ["-1px", "calc(100% + 1px)"];
  return {
    tick: { left: at },
    gap: {
      clipPath: `polygon(${near} ${near}, ${left} ${near}, ${left} ${far}, ${right} ${far}, ${right} ${near}, ${far} ${near}, ${far} ${far}, ${near} ${far})`,
    },
  };
}

export function useUsageLimitBar(remaining: number, timeLeft: number | null) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  const pacePercent = timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed);
  return { displayed, showUsed, pacePercent, paceMark: paceMarkStyles(pacePercent) };
}

export function UsageLimitBar({
  bar,
  color,
}: {
  readonly bar: ReturnType<typeof useUsageLimitBar>;
  readonly color: string;
}) {
  const { displayed, paceMark } = bar;
  return (
    <div
      aria-hidden
      dir="ltr"
      className="@container/limit-bar relative flex size-full items-center"
    >
      <div
        className="h-full max-h-3 w-full rounded-full bg-muted @max-[6px]/limit-bar:[clip-path:none]!"
        style={paceMark?.gap}
      >
        <div
          className="h-full rounded-full"
          style={{ width: `${displayed}%`, backgroundColor: color }}
        />
      </div>
      {paceMark ? (
        <span
          className="absolute h-full max-h-4 w-0.5 -translate-x-1/2 rounded-full bg-foreground @max-[6px]/limit-bar:hidden"
          style={paceMark.tick}
        />
      ) : null}
    </div>
  );
}
