import { expect, it } from "vite-plus/test";

import { contextMeter } from "./contextMeter.ts";
import type { ContextWindowSnapshot } from "./contextWindow.ts";

const snapshot = (usage: Partial<ContextWindowSnapshot>) =>
  ({
    usedTokens: 200_000,
    maxTokens: 1_000_000,
    compactsAutomatically: true,
    autoCompactThreshold: null,
    updatedAt: "2026-12-24T00:00:00.000Z",
    ...usage,
  }) as ContextWindowSnapshot;

it("measures against the compaction threshold only when it is known, on and fits the window", () => {
  const window = { limit: 1_000_000, threshold: null, used: 20, untilCompaction: null };
  for (const [name, usage, configured, expected] of [
    [
      "reported",
      { autoCompactThreshold: 400_000 },
      null,
      { limit: 400_000, used: 50, windowUsed: 20, untilCompaction: 200_000 },
    ],
    ["reported over configured", { autoCompactThreshold: 400_000 }, 500_000, { limit: 400_000 }],
    ["configured", {}, 800_000, { limit: 800_000, threshold: 800_000, used: 25 }],
    ["reported, equal to the window", { autoCompactThreshold: 1_000_000 }, null, { used: 20 }],
    ["unknown", {}, null, window],
    ["compaction off", { autoCompactThreshold: 400_000, compactsAutomatically: false }, 1, window],
    ["over the window", { autoCompactThreshold: 1_000_001 }, null, window],
    ["zero", { autoCompactThreshold: 0 }, null, window],
    ["configured where Codex may lower it", {}, 900_001, window],
    [
      "overdue",
      { usedTokens: 412_000, autoCompactThreshold: 400_000 },
      null,
      { used: 103, fill: 100, windowUsed: 41, untilCompaction: 0 },
    ],
    ["empty", { usedTokens: 0 }, null, { used: 0, fill: 0 }],
    [
      "threshold without a window",
      { maxTokens: null, autoCompactThreshold: 400_000 },
      null,
      { limit: 400_000, used: 50, maxTokens: null, windowUsed: null },
    ],
    [
      "configured without a window to check it against",
      { maxTokens: null },
      400_000,
      { limit: null, threshold: null, used: null, fill: null },
    ],
    ["zero window", { maxTokens: 0 }, null, { limit: null, maxTokens: null, used: null }],
  ] as const) {
    expect(contextMeter(snapshot(usage), configured), name).toMatchObject(expected);
  }
});
