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

export function contextMeter(usage: ContextWindowSnapshot, configured: number | null) {
  const maxTokens = usage.maxTokens != null && usage.maxTokens > 0 ? usage.maxTokens : null;
  const used = usage.usedPercentage === null ? null : Math.round(usage.usedPercentage);
  const reported = usage.autoCompactThreshold ?? null;
  const threshold = reported ?? configured;
  // Fill tracks the whole window. Warnings track the first limit the thread will hit.
  if (maxTokens !== null && threshold !== null && threshold < maxTokens) {
    return {
      maxTokens,
      used,
      threshold,
      tick: (threshold / maxTokens) * 100,
      pressure: (usage.usedTokens / threshold) * 100,
    };
  }
  return { maxTokens, used, threshold: reported, tick: null, pressure: used };
}
