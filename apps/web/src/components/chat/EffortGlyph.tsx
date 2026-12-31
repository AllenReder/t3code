import type { SelectProviderOptionDescriptor } from "@t3tools/contracts/model";
import { DEFAULT_VARIANT_CHOICE_ID, selectableProviderOptionChoices } from "@t3tools/shared/model";
import { ZapIcon } from "lucide-react";
import { useId } from "react";

import { cn } from "~/lib/utils";
import type { ComposerControlSize } from "./ComposerControl";

const GLYPH_HEIGHT_SM = 14;
const GLYPH_HEIGHT_XS = 12;
// Bars stop this far above the box's bottom, which puts their flat base on the text baseline.
const BASELINE_INSET = 2;

type Glyph =
  | { kind: "ultra" | "persistent" }
  | { kind: "bars"; level: string; count: number; filled: number };

// Older servers offer the Ultracode workflow as a level. It keeps its name.
const TEXT_LEVELS = new Set(["ultracode", "default", "auto", DEFAULT_VARIANT_CHOICE_ID]);
const OFF_LEVELS = new Set(["off", "none"]);
// More bars than this no longer fit the glyph's height in whole pixels.
const MAX_BARS = 7;

const SPECTRUM = ["#ff6b6b", "#f59e0b", "#22c55e", "#3b82f6", "#ec4899"];
const SPECTRUM_TEXT =
  "bg-(image:--ultrathink-spectrum) bg-clip-text text-transparent forced-colors:bg-none forced-colors:text-current";

const LEVEL_COLORS = new Map([
  ["minimal", "text-effort-low"],
  ["low", "text-effort-low"],
  ["medium", "text-effort-medium"],
  ["high", "text-effort-high"],
  ["xhigh", "text-effort-xhigh"],
  ["max", "text-effort-max"],
  ["ultracode", "text-effort-xhigh"],
]);

export function effortColor(level: string) {
  return LEVEL_COLORS.get(level);
}

export function effortTextColor(level: string) {
  if (level === "ultra" || level === "ultrathink") return SPECTRUM_TEXT;
  if (level === "persistent") {
    return "bg-linear-to-r from-effort-medium to-effort-xhigh bg-clip-text text-transparent forced-colors:bg-none forced-colors:text-current";
  }
  return effortColor(level);
}

export function effortChoices(descriptor: SelectProviderOptionDescriptor) {
  const choices = selectableProviderOptionChoices(descriptor);
  const glyphs = new Map<string, Glyph>();
  const levels: string[] = [];
  for (const { id } of choices) {
    if (id === "persistent" || id === "ultra") glyphs.set(id, { kind: id });
    else if (!TEXT_LEVELS.has(id)) levels.push(id);
  }

  if (levels.length < 2 || levels.length > MAX_BARS) return { choices, glyphs };
  // ACP agents may list levels high to low; an off level last marks that order.
  if (OFF_LEVELS.has(levels.at(-1)!)) levels.reverse();
  const startsAtOff = OFF_LEVELS.has(levels[0]!);
  const count = startsAtOff ? levels.length - 1 : levels.length;
  for (const [index, level] of levels.entries()) {
    glyphs.set(level, { kind: "bars", level, count, filled: startsAtOff ? index : index + 1 });
  }
  return { choices, glyphs };
}

/** Bar heights that rise by one whole-pixel step, from about half height up to `maxBar`. */
function effortBarHeights(count: number, maxBar: number): number[] {
  // Rounding each bar separately mixes 1px and 2px steps, so round the step once.
  const step = Math.max(1, Math.round(maxBar / 2 / Math.max(count - 1, 1)));
  return Array.from({ length: count }, (_, index) => maxBar - (count - 1 - index) * step);
}

function PersistentGlyph({ active }: { active: boolean }) {
  const gradient = useId();
  return (
    <svg
      aria-hidden="true"
      data-composer-effort-glyph
      data-composer-control-icon
      className="size-4 shrink-0 text-current"
      viewBox="0 0 24 14"
      fill="none"
    >
      <defs>
        <linearGradient id={gradient}>
          <stop className="text-effort-medium" stopColor="currentColor" />
          <stop className="text-effort-xhigh" offset="1" stopColor="currentColor" />
        </linearGradient>
      </defs>
      <path
        d="M12 7C9 3.7 7.8 2 6 2a5 5 0 0 0 0 10C10 12 14 2 18 2a5 5 0 0 1 0 10C16.2 12 15 10.3 12 7Z"
        stroke={active ? `url(#${gradient})` : "currentColor"}
        strokeWidth="2"
      />
    </svg>
  );
}

export function EffortGlyph({
  glyph,
  active = true,
  size,
}: {
  glyph: Glyph;
  active?: boolean;
  size: ComposerControlSize;
}) {
  if (glyph.kind === "persistent") return <PersistentGlyph active={active} />;
  const height = size === "xs" ? GLYPH_HEIGHT_XS : GLYPH_HEIGHT_SM;
  const step = size === "xs" ? 3 : 4;
  const count = glyph.kind === "bars" ? glyph.count : SPECTRUM.length;
  const tone = active && glyph.kind === "bars" ? effortColor(glyph.level) : undefined;
  const width = step * (count - 1) + 2;
  const maxBar = height - BASELINE_INSET;
  return (
    <svg
      aria-hidden="true"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      // Inline size: the composer control CSS forces unsized SVGs to 16px.
      style={{ width, height }}
      className="shrink-0 text-current"
      data-composer-effort-glyph
      data-composer-control-icon
    >
      {effortBarHeights(count, maxBar).map((barHeight, index) => {
        const filled = glyph.kind !== "bars" || index < glyph.filled;
        return (
          <rect
            key={barHeight}
            x={index * step}
            y={maxBar - barHeight}
            width={2}
            height={barHeight}
            rx={0.5}
            className={filled ? tone : undefined}
            fill={active && glyph.kind === "ultra" ? SPECTRUM[index] : "currentColor"}
            opacity={filled ? 1 : 0.3}
          />
        );
      })}
    </svg>
  );
}

/** One bolt for Fast. Ultrafast adds an outlined echo behind it, cut away by the surface color. */
export function FastBolt(props: { ultra: boolean; active: boolean }) {
  const tone = props.active ? "text-effort-max" : "text-current";
  if (!props.ultra) {
    return (
      <ZapIcon
        aria-hidden="true"
        data-composer-control-icon
        className={cn("size-3 fill-current", tone)}
      />
    );
  }
  return (
    <span aria-hidden="true" className="relative h-3 w-3.75 shrink-0">
      <ZapIcon className={cn("absolute top-0 left-0.75 size-3", tone)} />
      <ZapIcon
        strokeWidth={4}
        className={cn(
          "absolute top-0 left-0 size-3 fill-current stroke-(--chat-composer-glass-surface) [paint-order:stroke]",
          tone,
        )}
      />
    </span>
  );
}
