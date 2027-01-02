import { ProviderThreadId, RunId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ModelCapabilities } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerProvider } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@t3tools/contracts/settings";
import {
  CLAUDE_RESUME_COMPACTION_NEVER_ANSWER,
  formatClaudeResumeCompactionQuestion,
} from "@t3tools/shared/claudeCompaction";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { compactBeforeSendTokens, resolveClaudePromptCache } from "./contextWindow.ts";
import type { ThreadStructure } from "./models.ts";
import { v2Projection } from "./orchestrationV2TestFixtures.ts";

const claude = ProviderInstanceId.make("claudeAgent");
const claudeWork = ProviderInstanceId.make("claude_work");
const claudeOtherHome = ProviderInstanceId.make("claude_other_home");
const codex = ProviderInstanceId.make("codex");
const lastTurnAt = "2026-10-30T14:23:02.000Z";
const returnedAt = "2026-10-30T23:03:21.000Z";

function sendInput(
  overrides: {
    readonly usedTokens?: number;
    readonly promptCacheTtlMs?: number;
    readonly now?: string;
    readonly settings?: Partial<ServerSettings>;
    readonly source?: ProviderInstanceId;
    readonly selected?: ProviderInstanceId;
    readonly onlyEarlierConversationUsage?: boolean;
    readonly unstartedFork?: boolean;
    readonly slashCommands?: ReadonlyArray<string>;
    readonly dismissed?: boolean;
    readonly heldQueue?: boolean;
    readonly pendingRequest?: boolean;
    readonly onlyCompactMessages?: boolean;
    readonly promptOutsideWindow?: boolean;
    readonly text?: string;
    readonly threadIdle?: boolean;
    readonly rewound?: boolean;
  } = {},
) {
  const source = overrides.source ?? claude;
  const sourceSelection = {
    instanceId: source,
    model: source === codex ? "gpt-5.4" : "claude-opus-4-6",
  };
  const providers = [
    { instanceId: claude, driver: "claudeAgent", groupKey: "claude:~/.claude" },
    { instanceId: claudeWork, driver: "claudeAgent", groupKey: "claude:~/.claude" },
    { instanceId: claudeOtherHome, driver: "claudeAgent", groupKey: "claude:~/.claude-other" },
    { instanceId: codex, driver: "codex", groupKey: "codex:~/.codex" },
  ].map(({ instanceId, driver, groupKey }) => ({
    instanceId,
    driver: ProviderDriverKind.make(driver),
    continuation: { groupKey },
    slashCommands: (overrides.slashCommands ?? ["compact"]).map((name) => ({ name })),
  })) as unknown as ReadonlyArray<ServerProvider>;
  const providerThread = (id: string) => ({
    id: ProviderThreadId.make(id),
    driver: providers.find((provider) => provider.instanceId === source)!.driver,
    providerInstanceId: source,
    contextUsage: null,
    updatedAt: DateTime.makeUnsafe(lastTurnAt),
  });
  const visibleTurnItems =
    overrides.promptOutsideWindow === true
      ? [{ item: { type: "assistant_message", text: "Build fixed" } }]
      : [
          {
            item: {
              type: "user_message",
              runId: RunId.make("run-1"),
              text: overrides.onlyCompactMessages === true ? "/compact" : "Fix the build",
              attachments: [],
            },
          },
        ];
  const projection = {
    ...v2Projection,
    thread: {
      ...v2Projection.thread,
      providerInstanceId: source,
      modelSelection: sourceSelection,
      activeProviderThreadId: ProviderThreadId.make("provider-thread-current"),
    },
    providerThreads: [
      providerThread("provider-thread-earlier"),
      providerThread("provider-thread-current"),
    ],
    providerTurns: [
      {
        providerThreadId: ProviderThreadId.make(
          overrides.onlyEarlierConversationUsage === true
            ? "provider-thread-earlier"
            : "provider-thread-current",
        ),
        runAttemptId: "attempt-1",
        tokenUsage: {
          usedTokens: overrides.usedTokens ?? 293_611,
          updatedAt: lastTurnAt,
          ...(overrides.promptCacheTtlMs === undefined
            ? {}
            : { promptCacheTtlMs: overrides.promptCacheTtlMs }),
        },
      },
    ],
    runs: [
      {
        id: RunId.make("run-1"),
        ordinal: 1,
        providerInstanceId: source,
        modelSelection: sourceSelection,
        status: overrides.rewound === true ? "rolled_back" : "completed",
        startedAt: "2026-10-30T14:20:00.000Z",
        contextHandoffId: null,
      },
      ...(overrides.heldQueue === true
        ? [{ id: RunId.make("queued-run"), status: "queued", queueHeld: true, startedAt: null }]
        : []),
    ],
    attempts: [{ id: "attempt-1", runId: RunId.make("run-1") }],
    runtimeRequests: [
      ...(overrides.dismissed === true
        ? [
            {
              kind: "user_input",
              status: "resolved",
              answers: {
                [formatClaudeResumeCompactionQuestion({
                  ageMinutes: 90,
                  estimatedTokens: 250_000,
                })]: CLAUDE_RESUME_COMPACTION_NEVER_ANSWER,
              },
            },
          ]
        : []),
      ...(overrides.pendingRequest === true ? [{ kind: "approval", status: "pending" }] : []),
    ],
    visibleTurnItems,
  } as unknown as ThreadStructure;
  if (overrides.unstartedFork === true) {
    Object.assign(projection, {
      thread: {
        ...projection.thread,
        activeProviderThreadId: null,
        forkedFrom: { type: "run", threadId: "source-thread", runId: "source-run" },
      },
      runs: [],
      providerThreads: [],
      providerTurns: [],
      contextTransfers: [
        {
          type: "fork",
          targetThreadId: projection.thread.id,
          sourceThreadId: "source-thread",
          sourcePoint: { runId: "source-run" },
          sourceProviderInstanceId: source,
          status: "pending",
          sourceTokenUsage: { usedTokens: 293_611, updatedAt: lastTurnAt },
        },
      ],
    });
  }
  const selected = overrides.selected ?? claude;
  return {
    projection,
    visibleTurnItems: visibleTurnItems as never,
    selection: {
      instanceId: selected,
      model: selected === codex ? "gpt-5.4" : "claude-opus-4-6",
    },
    providers,
    settings: { ...DEFAULT_SERVER_SETTINGS, ...overrides.settings },
    text: overrides.text ?? "back again",
    threadIdle: overrides.threadIdle ?? true,
    now: overrides.now ?? returnedAt,
  };
}

describe("resolveClaudePromptCache", () => {
  const expiresAt = "2026-10-30T15:22:58.000Z";
  const reported = { expiresAtMs: Date.parse(expiresAt), ttlMs: 3_600_000 };
  const read = (
    overrides: {
      readonly usage?: object;
      readonly turn?: object;
      readonly laterTurn?: object;
      readonly instanceId?: ProviderInstanceId;
      readonly model?: string;
      readonly contextUpdatedAt?: string;
      readonly source?: ProviderInstanceId;
      readonly ranModel?: string;
      readonly ran?: ModelSelection["options"];
      readonly options?: ModelSelection["options"];
      readonly capabilities?: ModelCapabilities;
    } = {},
  ) => {
    const { projection } = sendInput(overrides.source ? { source: overrides.source } : {});
    const turn = {
      ...projection.providerTurns[0]!,
      ...overrides.turn,
      tokenUsage: {
        usedTokens: 10,
        updatedAt: lastTurnAt,
        promptCacheTtlMs: 3_600_000,
        promptCacheExpiresAt: expiresAt,
        ...overrides.usage,
      },
    };
    return resolveClaudePromptCache({
      projection: {
        ...projection,
        runs: projection.runs.map((run) => ({
          ...run,
          modelSelection: {
            ...run.modelSelection,
            ...(overrides.ranModel === undefined ? {} : { model: overrides.ranModel }),
            ...(overrides.ran === undefined ? {} : { options: overrides.ran }),
          },
        })),
        providerTurns: overrides.laterTurn
          ? [turn, { ...turn, tokenUsage: overrides.laterTurn as never }]
          : [turn],
      },
      contextWindow: { updatedAt: overrides.contextUpdatedAt ?? lastTurnAt },
      selection: {
        instanceId: overrides.instanceId ?? overrides.source ?? claude,
        model: overrides.model ?? "claude-opus-4-6",
        options: overrides.options,
      },
      capabilities: overrides.capabilities ?? null,
    });
  };
  const effort = (value: string) => [{ id: "effort", value }];
  const effortCapabilities: ModelCapabilities = {
    optionDescriptors: [
      {
        id: "effort",
        label: "Reasoning",
        type: "select",
        options: [
          { id: "low", label: "Low" },
          { id: "high", label: "High", isDefault: true },
        ],
      },
    ],
  };

  it("reads the reported expiry, which starts at the request and not at the last update", () => {
    expect(read()).toEqual(reported);
    expect(read({ model: "claude-opus-4-6[1m]" })).toEqual(reported);
  });

  it("is unknown without a trustworthy expiry for the next message", () => {
    const later = "2026-10-30T14:25:00.000Z";
    for (const [reason, overrides] of Object.entries({
      "no expiry, only a lifetime": { usage: { promptCacheExpiresAt: undefined } },
      "no lifetime": { usage: { promptCacheTtlMs: undefined } },
      "unreadable expiry": { usage: { promptCacheExpiresAt: "soon" } },
      "a later request without an expiry": {
        laterTurn: { usedTokens: 12, cachedInputTokens: 10, updatedAt: later },
        contextUpdatedAt: later,
      },
      "compacted since": { contextUpdatedAt: later },
      "another model selected": { model: "claude-haiku-4-5" },
      "Claude ran another model": { turn: { model: "claude-haiku-4-5" } },
      "another account selected": { instanceId: claudeWork },
      "another agent": { source: codex, model: "gpt-5.4" },
      "fast mode turned on": { options: [{ id: "fastMode", value: true }] },
      "fast mode turned off": {
        ran: [{ id: "fastMode", value: true }],
        options: [{ id: "fastMode", value: false }],
      },
      "thinking turned off": { options: [{ id: "thinking", value: false }] },
      "effort changed on an older model": { ran: effort("low"), options: effort("high") },
      "effort changed from the default on an older model": {
        options: effort("low"),
        capabilities: effortCapabilities,
      },
    })) {
      expect(read(overrides), reason).toBeNull();
    }
  });

  it("keeps the expiry when the options changed but not the cache", () => {
    for (const [reason, overrides] of Object.entries({
      "fast mode left off, then sent as off": { options: [{ id: "fastMode", value: false }] },
      "the default effort, then named": {
        options: effort("high"),
        capabilities: effortCapabilities,
      },
    })) {
      expect(read(overrides), reason).toEqual(reported);
    }
    for (const [model, keeps] of Object.entries({
      "claude-fable-5-2": true,
      "claude-opus-5-5": true,
      "claude-sonnet-5-5": true,
      "claude-haiku-5-5": true,
      "claude-opus-6": true,
      "claude-fable-5": false,
      "claude-opus-5": false,
      "claude-haiku-4-5-20251001": false,
      "gateway-model": false,
    })) {
      const cache = read({ model, ranModel: model, ran: effort("low"), options: effort("max") });
      expect(cache !== null, model).toBe(keeps);
    }
  });
});

describe("compactBeforeSendTokens", () => {
  it.each([
    { name: "a stale Claude thread over 200K", expected: true },
    { name: "within the fallback TTL", now: "2026-10-30T15:23:02.000Z", expected: false },
    { name: "under 200K", usedTokens: 150_000, expected: false },
    { name: "with idle compaction off", settings: { idleCompaction: "off" }, expected: false },
    { name: "on a Codex thread", source: codex, selected: codex, expected: false },
    {
      name: "after Claude's resume dialog was answered Don't ask again",
      dismissed: true,
      expected: false,
    },
    { name: "while the thread is working", threadIdle: false, expected: false },
    { name: "after the turn that filled it was rewound", rewound: true, expected: false },
  ] as const)("$name", ({ name: _name, expected, ...overrides }) => {
    expect(compactBeforeSendTokens(sendInput(overrides as Parameters<typeof sendInput>[0]))).toBe(
      expected ? 293_611 : null,
    );
  });
});
