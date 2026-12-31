import { useAtomValue } from "@effect/atom-react";
import {
  codexConfigHome,
  contextMeter,
  createCodexCompactLimitQuery,
} from "@t3tools/client-runtime/state/context-meter";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { AuthFilesystemReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQueryData } from "./query";
import { serverEnvironment } from "./server";
import { useEnvironmentScope } from "./session";

const codexCompactLimit = createCodexCompactLimitQuery(connectionAtomRuntime);

export function useContextMeter(
  environmentId: EnvironmentId,
  providerInstanceId: ProviderInstanceId | null,
  usage: ContextWindowSnapshot,
) {
  const needsConfig =
    usage.usedPercentage !== null &&
    usage.autoCompactThreshold == null &&
    usage.compactsAutomatically !== false;
  const home = useAtomValue(
    serverEnvironment.configValueAtom(needsConfig ? environmentId : null),
    (config) => codexConfigHome(config, providerInstanceId),
  );
  const canRead = useEnvironmentScope(home ? environmentId : null, AuthFilesystemReadScope);
  const configured = useEnvironmentQueryData(
    home && canRead ? codexCompactLimit({ environmentId, input: home }) : null,
  );
  return contextMeter(usage, configured);
}
