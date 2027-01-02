import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type { ServerConfig } from "@t3tools/contracts/server";
import { isHostPath, resolveWorkspaceFilePath } from "@t3tools/shared/path";
import * as Effect from "effect/Effect";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { readProviderConfigString } from "../providerSettingsForm.ts";
import { request } from "../rpc/client.ts";
import type { ContextWindowSnapshot } from "./contextWindow.ts";
import { createEnvironmentQueryAtomFamily } from "./runtime.ts";

export function codexConfigHome(
  config: ServerConfig | null,
  instanceId: ProviderInstanceId | null,
) {
  if (!config || !instanceId) return null;
  const provider = config.providers.find((entry) => entry.instanceId === instanceId);
  if (provider?.driver !== "codex") return null;
  const instance = config.settings.providerInstances[instanceId];
  // A shadow home only separates sign-in. Accounts share the main home's config.toml.
  const home =
    provider.runtimePaths?.homePath ??
    readProviderConfigString(instance?.config, "homePath").trim();
  if (home) return isHostPath(home) ? home : null;
  const variable = instance?.environment?.find((entry) => entry.name === "CODEX_HOME");
  if (!variable) return "~/.codex";
  if (variable.sensitive || variable.valueRedacted || typeof variable.value !== "string")
    return null;
  const path = variable.value.trim();
  return isHostPath(path) ? path : null;
}

async function readCompactLimit(contents: string) {
  const { parse } = await import("smol-toml");
  const config = parse(contents);
  // A body-only limit cannot be positioned on a full-context scale.
  if (config.model_auto_compact_token_limit_scope === "body_after_prefix") return null;
  const limit = config.model_auto_compact_token_limit;
  return typeof limit === "number" && Number.isSafeInteger(limit) && limit > 0 ? limit : null;
}

export function createCodexCompactLimitQuery<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  // Share only the threshold or a miss across threads. Never cache the config contents.
  return createEnvironmentQueryAtomFamily(runtime, {
    label: "environment-data:codex:auto-compact-threshold",
    staleTimeMs: 5 * 60_000,
    execute: (home: string) =>
      request(WS_METHODS.projectsReadFile, {
        cwd: home,
        relativePath: resolveWorkspaceFilePath("config.toml", home),
        allowMissing: true,
      }).pipe(
        Effect.flatMap((file) =>
          file.truncated || !file.contents
            ? Effect.succeed(null)
            : Effect.tryPromise({
                try: () => readCompactLimit(file.contents),
                catch: () => "InvalidCodexConfig" as const,
              }),
        ),
        Effect.orElseSucceed(() => null),
      ),
  });
}

// Codex lowers a configured limit to 90% of the raw window, which it does not report. At or below
// 90% of the smaller window it does report, the configured limit is surely the one in force.
const CODEX_CERTAIN_LIMIT_SHARE = 0.9;

/**
 * Measures the context against the point where the agent compacts it, or against the model's window
 * when that point is unknown, off, or does not fit in the window.
 */
export function contextMeter(usage: ContextWindowSnapshot, configured: number | null) {
  const usedTokens = Math.max(0, usage.usedTokens);
  const maxTokens = usage.maxTokens != null && usage.maxTokens > 0 ? usage.maxTokens : null;
  const reported = usage.autoCompactThreshold;
  const candidate =
    reported ??
    (configured !== null &&
    maxTokens !== null &&
    configured <= maxTokens * CODEX_CERTAIN_LIMIT_SHARE
      ? configured
      : null);
  const threshold =
    usage.compactsAutomatically !== false &&
    candidate !== null &&
    candidate > 0 &&
    (maxTokens === null || candidate <= maxTokens)
      ? candidate
      : null;
  const limit = threshold ?? maxTokens;
  const percentOf = (total: number | null) =>
    total === null ? null : Math.round((usedTokens / total) * 100);
  const used = percentOf(limit);
  return {
    usedTokens,
    maxTokens,
    threshold,
    limit,
    /** Percent of `limit`; above 100 while a compaction is overdue. */
    used,
    fill: used === null ? null : Math.min(100, used),
    windowUsed: percentOf(maxTokens),
    untilCompaction: threshold === null ? null : Math.max(0, threshold - usedTokens),
  };
}
