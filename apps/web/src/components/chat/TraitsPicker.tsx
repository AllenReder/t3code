import {
  buildTraitsTriggerDisplay,
  getDescriptorStringValue,
  getTraitSelectChange,
  replaceDescriptorCurrentValue,
  selectableProviderOptionChoices,
  isReasoningSelect,
} from "@t3tools/client-runtime/model-traits";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  ProviderOptionDescriptor,
  ProviderOptionSelection,
  SelectProviderOptionDescriptor,
} from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderModel } from "@t3tools/contracts/server";
import {
  buildProviderOptionSelectionsFromDescriptors,
  getProviderOptionCurrentLabel,
  getProviderOptionDescriptors,
  isClaudeUltrathinkPrompt,
  resolveSelectableModel,
} from "@t3tools/shared/model";
import { type M, msg, T, useMessages, type Msg } from "gt-react";
import { memo } from "react";
import { GaugeIcon } from "lucide-react";
import {
  Menu,
  MenuGroup,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator as MenuDivider,
  MenuTrigger,
} from "../ui/menu";
import { useComposerDraftStore, DraftId } from "../../composerDraftStore";
import { getProviderModelCapabilities, keepsUnavailableModelOptions } from "../../providerModels";
import type { MessageResolver } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { Badge } from "../ui/badge";
import { ComposerControl, ComposerControlIcon } from "./ComposerControl";
import { useComposerMenuState } from "./useComposerMenuState";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

type ProviderOptions = ReadonlyArray<ProviderOptionSelection>;

/**
 * All the picker reads from the prompt while rendering. Passing this instead of
 * the prompt keeps the picker from re-rendering on every keystroke.
 */
export type PromptUltrathink = "none" | "prefix" | "body";

export function readPromptUltrathink(prompt: string): PromptUltrathink {
  if (!isClaudeUltrathinkPrompt(prompt)) return "none";
  return isClaudeUltrathinkPrompt(prompt.replace(/^Ultrathink:\s*/i, "")) ? "body" : "prefix";
}

const SAVED_OPTION_LABELS: Readonly<Record<string, string | Msg>> = {
  agent: msg({ context: "model option name" })`Agent`,
  effort: msg({ context: "model option name" })`Effort`,
  reasoningEffort: msg("Reasoning effort"),
  variant: msg({ context: "model option name" })`Reasoning`,
};

function savedOptionLabel(id: string, resolve: MessageResolver): string {
  const saved = SAVED_OPTION_LABELS[id];
  return saved !== undefined
    ? resolve(saved)
    : id
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/^./, (character) => character.toUpperCase());
}

function buildUnavailableModelOptionDescriptors(
  selections: ProviderOptions | null | undefined,
  resolve: MessageResolver,
): ReadonlyArray<ProviderOptionDescriptor> {
  return (selections ?? []).map((selection) =>
    typeof selection.value === "boolean"
      ? {
          id: selection.id,
          label: savedOptionLabel(selection.id, resolve),
          type: "boolean" as const,
          currentValue: selection.value,
        }
      : {
          id: selection.id,
          label: savedOptionLabel(selection.id, resolve),
          type: "select" as const,
          options: [{ id: selection.value, label: selection.value }],
          currentValue: selection.value,
        },
  );
}

type TraitsPersistence =
  | {
      threadRef?: ScopedThreadRef;
      draftId?: DraftId;
      /** Runs after a change is written to the draft. */
      onDraftModelOptionsChange?: () => void;
      onModelOptionsChange?: never;
    }
  | {
      threadRef?: undefined;
      onDraftModelOptionsChange?: never;
      onModelOptionsChange: (nextOptions: ProviderOptions | undefined) => void;
    };

function DefaultBadge() {
  return (
    <Badge variant="outline" size="sm" className="min-w-0">
      <T context="the default option in a list">Default</T>
    </Badge>
  );
}

type ModelTraitsInput = {
  provider: ProviderDriverKind;
  instanceId?: ProviderInstanceId;
  models: ReadonlyArray<ServerProviderModel>;
  model: string | null | undefined;
  promptUltrathink?: PromptUltrathink | undefined;
  modelOptions?: ProviderOptions | null | undefined;
  reportedModelSelection?: ModelSelection | null | undefined;
  allowPromptInjectedEffort?: boolean;
  includePlanAgent?: boolean | undefined;
};

export type TraitsSelectionInput = ModelTraitsInput &
  TraitsPersistence & {
    /** Receives an edit of the live prompt; the picker never holds the prompt text itself. */
    onPromptEdit?: (edit: (prompt: string) => string) => void;
  };

function getSelectedTraits(input: ModelTraitsInput, resolve: MessageResolver) {
  const {
    provider,
    instanceId,
    models,
    model,
    modelOptions,
    reportedModelSelection,
    includePlanAgent,
    promptUltrathink = "none",
    allowPromptInjectedEffort = true,
  } = input;
  const modelSelection =
    instanceId && model ? { instanceId, model, options: modelOptions ?? [] } : null;
  const caps = getProviderModelCapabilities(models, model, provider, includePlanAgent);
  const modelIsUnavailable =
    keepsUnavailableModelOptions(provider, model) &&
    resolveSelectableModel(provider, model, models) === null;
  const descriptors = modelIsUnavailable
    ? buildUnavailableModelOptionDescriptors(
        includePlanAgent
          ? modelOptions
          : modelOptions?.filter((option) => option.id !== "agent" || option.value !== "plan"),
        resolve,
      )
    : getProviderOptionDescriptors({
        caps,
        selections: modelOptions,
      });
  const primarySelectDescriptor =
    descriptors.find((descriptor) => descriptor.type === "select") ?? null;
  const ultrathinkPromptControlled =
    allowPromptInjectedEffort &&
    (primarySelectDescriptor?.promptInjectedValues?.length ?? 0) > 0 &&
    promptUltrathink !== "none";
  const ultrathinkInBodyText = ultrathinkPromptControlled && promptUltrathink === "body";
  return {
    descriptors,
    primarySelectDescriptor,
    ultrathinkPromptControlled,
    ultrathinkInBodyText,
    modelIsUnavailable,
    modelSelection,
    selectValue: (descriptor: SelectProviderOptionDescriptor) =>
      ultrathinkPromptControlled && descriptor === primarySelectDescriptor
        ? "ultrathink"
        : (getDescriptorStringValue(descriptor, modelSelection, reportedModelSelection) ?? ""),
    currentLabel: (descriptor: ProviderOptionDescriptor) =>
      getProviderOptionCurrentLabel(descriptor, modelSelection, reportedModelSelection),
  };
}

/**
 * `modelOptions` must already carry the composer's implicit defaults (see
 * `withImplicitFastModeDefault`) so the persisted selection matches what the
 * picker would write.
 */
export function getReasoningTraitStep(
  input: {
    provider: ProviderDriverKind;
    instanceId: ProviderInstanceId;
    model: string;
    models: ReadonlyArray<ServerProviderModel>;
    modelOptions: ProviderOptions | undefined;
    reportedModelSelection: ModelSelection | null | undefined;
    prompt: string;
    includePlanAgent?: boolean | undefined;
    direction: 1 | -1;
  },
  m: M,
) {
  const selected = getSelectedTraits(
    { ...input, promptUltrathink: readPromptUltrathink(input.prompt) },
    m,
  );
  if (selected.modelIsUnavailable || selected.ultrathinkInBodyText) return null;
  const descriptor = selected.descriptors.find(isReasoningSelect);
  const choices = descriptor ? selectableProviderOptionChoices(descriptor) : [];
  if (!descriptor || choices.length < 2) return null;
  const current = selected.selectValue(descriptor);
  // Walk the full catalog order so a typed Ultrathink keeps its place, then land on a pickable level.
  const ordered = input.direction > 0 ? descriptor.options : descriptor.options.toReversed();
  const position =
    [current, getDescriptorStringValue(descriptor)]
      .map((value) => ordered.findIndex((option) => option.id === value))
      .find((index) => index >= 0) ?? -1;
  const next = [...ordered.slice(position + 1), ...ordered.slice(0, Math.max(position, 0))].find(
    (option) => choices.includes(option),
  );
  const change = next && getTraitSelectChange(selected, descriptor, input.prompt, next.id);
  return change?.modelOptions ? { prompt: change.prompt, modelOptions: change.modelOptions } : null;
}

/** The picker shows only visible traits. Edits must preserve the full selection. */
export function useTraitsSelection(
  input: TraitsSelectionInput | null,
  isVisible?: (option: ProviderOptionDescriptor) => boolean,
) {
  const setProviderModelOptions = useComposerDraftStore((store) => store.setProviderModelOptions);
  const resolve = useMessages();
  if (!input) return null;
  const { provider, instanceId, model, reportedModelSelection, onPromptEdit } = input;
  const updateModelOptions = (nextOptions: ProviderOptions | undefined) => {
    if ("onModelOptionsChange" in input) {
      input.onModelOptionsChange(nextOptions);
      return;
    }
    const threadTarget = input.threadRef ?? input.draftId;
    if (!threadTarget) {
      return;
    }
    setProviderModelOptions(threadTarget, provider, nextOptions, {
      ...(instanceId ? { instanceId } : {}),
      model,
      persistSticky: true,
    });
    input.onDraftModelOptionsChange?.();
  };
  const selected = getSelectedTraits(input, resolve);
  const descriptors = isVisible ? selected.descriptors.filter(isVisible) : selected.descriptors;
  const selectDescriptors = descriptors.filter((descriptor) => descriptor.type === "select");
  const booleanDescriptors = descriptors.filter((descriptor) => descriptor.type === "boolean");
  const contextWindowDescriptor =
    selectDescriptors.find((descriptor) => descriptor.id === "contextWindow") ?? null;
  const fastModeDescriptor =
    booleanDescriptors.find((descriptor) => descriptor.id === "fastMode") ?? null;
  const hasThinking = booleanDescriptors.some(({ id }) => id === "thinking");

  const trigger = buildTraitsTriggerDisplay(
    {
      descriptors,
      primarySelectDescriptorId: selected.primarySelectDescriptor?.id ?? null,
      ultrathinkPromptControlled: selected.ultrathinkPromptControlled,
      modelSelection: selected.modelSelection,
      reportedModelSelection,
    },
    resolve,
  );
  return {
    ...selected,
    descriptors,
    selectDescriptors,
    booleanDescriptors,
    contextWindowDescriptor,
    fastModeDescriptor,
    hasAnyControls:
      selectDescriptors.length > 0 ||
      hasThinking ||
      fastModeDescriptor !== null ||
      (selected.modelIsUnavailable && descriptors.length > 0),
    trigger,
    changeSelect: (descriptor: SelectProviderOptionDescriptor, value: string) => {
      // Whether a pick applies, and the options it writes, do not depend on the prompt text.
      const change = getTraitSelectChange(selected, descriptor, "", value);
      if (!change) return;
      onPromptEdit?.(
        (prompt) => getTraitSelectChange(selected, descriptor, prompt, value)?.prompt ?? prompt,
      );
      updateModelOptions(change.modelOptions);
    },
    changeBoolean: (descriptorId: string, value: boolean) => {
      updateModelOptions(
        buildProviderOptionSelectionsFromDescriptors(
          replaceDescriptorCurrentValue(selected.descriptors, descriptorId, value),
        ),
      );
    },
  };
}

export const ULTRATHINK_IN_BODY_NOTE = msg(
  'Your prompt contains "ultrathink" in the text. Remove it to change this option.',
);

export type TraitsSelection = NonNullable<ReturnType<typeof useTraitsSelection>>;

function TraitsMenuContent({
  traits,
  closeOnClick,
}: {
  traits: TraitsSelection;
  closeOnClick: boolean;
}) {
  const resolve = useMessages();
  const {
    descriptors,
    selectDescriptors,
    booleanDescriptors,
    primarySelectDescriptor,
    ultrathinkInBodyText,
    modelIsUnavailable,
  } = traits;

  if (modelIsUnavailable) {
    return (
      <>
        {descriptors.map((descriptor, index) => {
          const value = traits.currentLabel(descriptor);
          if (!value) return null;
          return (
            <div key={descriptor.id}>
              {index > 0 ? <MenuDivider /> : null}
              <MenuGroup>
                <div className="px-2 pt-1.5 pb-1 font-medium text-muted-foreground text-xs">
                  {descriptor.label}
                </div>
                <div className="px-2 pb-1.5 text-muted-foreground/80 text-xs">{value}</div>
              </MenuGroup>
            </div>
          );
        })}
      </>
    );
  }

  return (
    <>
      {selectDescriptors.map((descriptor, index) => (
        <div key={descriptor.id}>
          {index > 0 ? <MenuDivider /> : null}
          <MenuGroup>
            <div className="px-2 pt-1.5 pb-1 font-medium text-muted-foreground text-xs">
              {descriptor.label}
            </div>
            {ultrathinkInBodyText && descriptor.id === primarySelectDescriptor?.id ? (
              <div className="px-2 pb-1.5 text-muted-foreground/80 text-xs">
                {resolve(ULTRATHINK_IN_BODY_NOTE)}
              </div>
            ) : null}
            <MenuRadioGroup
              value={traits.selectValue(descriptor)}
              onValueChange={(value) => traits.changeSelect(descriptor, value)}
            >
              {selectableProviderOptionChoices(descriptor).map((option) => (
                <MenuRadioItem
                  key={option.id}
                  value={option.id}
                  hideIndicator
                  closeOnClick={closeOnClick}
                  disabled={ultrathinkInBodyText && descriptor.id === primarySelectDescriptor?.id}
                >
                  <span className="flex w-full min-w-0 flex-col">
                    <span className="flex min-w-0 items-center gap-1">
                      <span className="min-w-0 truncate">{option.label}</span>
                      {option.isDefault ? <DefaultBadge /> : null}
                    </span>
                    {option.description ? (
                      <span className="max-w-56 text-pretty text-muted-foreground/80 text-xs">
                        {option.description}
                      </span>
                    ) : null}
                  </span>
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuGroup>
        </div>
      ))}
      {booleanDescriptors.map((descriptor, index) => (
        <div key={descriptor.id}>
          {index > 0 || selectDescriptors.length > 0 ? <MenuDivider /> : null}
          <MenuGroup>
            <div className="px-2 py-1.5 font-medium text-muted-foreground text-xs">
              {descriptor.label}
            </div>
            <MenuRadioGroup
              value={descriptor.currentValue === true ? "on" : "off"}
              onValueChange={(value) => traits.changeBoolean(descriptor.id, value === "on")}
            >
              {(["on", "off"] as const).map((value) => (
                <MenuRadioItem key={value} value={value} hideIndicator closeOnClick={closeOnClick}>
                  <span className="flex w-full min-w-0 items-center justify-between gap-3">
                    <span>
                      {value === "on" ? (
                        <T context="toggle state">On</T>
                      ) : (
                        <T context="toggle state">Off</T>
                      )}
                    </span>
                  </span>
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuGroup>
        </div>
      ))}
    </>
  );
}

export const TraitsPicker = memo(function TraitsPicker({
  disabled = false,
  triggerClassName,
  closeOnClick = true,
  ...props
}: TraitsSelectionInput & {
  disabled?: boolean;
  triggerClassName?: string;
  closeOnClick?: boolean;
}) {
  const [isMenuOpen, setIsMenuOpen] = useComposerMenuState(disabled);
  const traits = useTraitsSelection(props);
  if (!traits?.hasAnyControls) return null;
  const triggerLabel = traits.trigger.label;
  const isCodexStyle = props.provider === "codex";

  return (
    <Menu
      open={isMenuOpen}
      onOpenChange={(open) => {
        setIsMenuOpen(open && !disabled);
      }}
    >
      <SharedTooltipTrigger
        render={
          <MenuTrigger
            render={
              <ComposerControl
                disabled={disabled}
                aria-label={triggerLabel}
                className={cn(
                  isCodexStyle
                    ? "min-w-0 max-w-40 shrink justify-start overflow-hidden whitespace-nowrap sm:max-w-48"
                    : "shrink-0 whitespace-nowrap",
                  triggerClassName,
                )}
              />
            }
          />
        }
        label={triggerLabel}
      >
        {isCodexStyle ? (
          <span className="flex min-w-0 w-full items-center gap-1.5">
            <ComposerControlIcon icon={GaugeIcon} />
            <span data-composer-control-label className="min-w-0 truncate">
              {triggerLabel}
            </span>
          </span>
        ) : (
          <>
            <ComposerControlIcon icon={GaugeIcon} />
            <span data-composer-control-label>{triggerLabel}</span>
          </>
        )}
      </SharedTooltipTrigger>
      <MenuPopup align="start">
        <TraitsMenuContent traits={traits} closeOnClick={closeOnClick} />
      </MenuPopup>
    </Menu>
  );
});
