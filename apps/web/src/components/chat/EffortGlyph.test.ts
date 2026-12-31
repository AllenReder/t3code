import { describe, expect, it } from "vite-plus/test";

import { effortChoices } from "./EffortGlyph";

const descriptor = (ids: ReadonlyArray<string>, promptInjectedValues?: ReadonlyArray<string>) => ({
  id: "effort",
  label: "Reasoning",
  type: "select" as const,
  options: ids.map((id) => ({ id, label: id[0]!.toUpperCase() + id.slice(1) })),
  ...(promptInjectedValues ? { promptInjectedValues } : {}),
});

describe("effortChoices", () => {
  const { glyphs: claude } = effortChoices(
    descriptor(
      ["low", "medium", "high", "xhigh", "max", "ultracode", "ultrathink"],
      ["ultrathink"],
    ),
  );
  const { glyphs: codex } = effortChoices(
    descriptor(["low", "medium", "high", "xhigh", "max", "ultra", "persistent"]),
  );
  const { glyphs: fx } = effortChoices(
    descriptor(["auto", "low", "medium", "high", "xhigh", "max"]),
  );

  it("counts Max on the bar scale and keeps workflow symbols separate", () => {
    for (const glyphs of [claude, codex, fx]) {
      expect(glyphs.get("xhigh")).toMatchObject({ count: 5, filled: 4 });
      expect(glyphs.get("max")).toMatchObject({ count: 5, filled: 5 });
    }
    expect(codex.get("ultra")).toEqual({ kind: "ultra" });
    expect(codex.get("persistent")).toEqual({ kind: "persistent" });
  });

  it("leaves automatic and prompt-controlled options as words", () => {
    expect(fx.has("auto")).toBe(false);
    expect(claude.has("ultrathink")).toBe(false);
  });
});
