import {
  isReasoningControl,
  selectableProviderOptionChoices,
  serviceTierSpeed,
} from "@t3tools/client-runtime/model-traits";
import type {
  BooleanProviderOptionDescriptor,
  ProviderOptionChoice,
  ProviderOptionDescriptor,
  SelectProviderOptionDescriptor,
} from "@t3tools/contracts/model";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { EffortDisplay } from "@t3tools/contracts/settings";
import { msg, T, useGT, useMessages } from "gt-react";
import { ChevronRightIcon, ChevronUpIcon, WorkflowIcon } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";

import type { MessageResolver } from "~/i18n/messages";
import { surfaceShortcutKey } from "~/lib/surfaceShortcutKey";
import { cn } from "~/lib/utils";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuTrigger,
} from "../ui/menu";
import { Switch } from "../ui/switch";
import type { ComposerControlSize } from "./ComposerControl";
import { ComposerPermissionsSection, type RuntimeModeOption } from "./ComposerFooterControls";
import { composerFloatingLayerProps, focusCheckedPermission } from "./composerEventScope";
import { effortColor, EffortGlyph, FastBolt, effortChoices } from "./EffortGlyph";
import { GlideThumb } from "./GlideThumb";
import {
  type TraitsSelection,
  type TraitsSelectionInput,
  ULTRATHINK_IN_BODY_NOTE,
  useTraitsSelection,
} from "./TraitsPicker";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

function effortControl(
  descriptor: ProviderOptionDescriptor,
  traits: TraitsSelection,
  resolve: MessageResolver,
) {
  const { label } = descriptor;
  if (descriptor.type === "boolean") {
    const on = descriptor.currentValue === true;
    const choices: ReadonlyArray<ProviderOptionChoice> = [
      { id: "on", label: resolve(msg({ context: "option state" })`On`) },
      { id: "off", label: resolve(msg({ context: "option state" })`Off`) },
    ];
    return {
      label,
      value: on ? "on" : "off",
      word: on ? resolve(msg`${{ option: label }} On`) : resolve(msg`${{ option: label }} Off`),
      choices,
      glyphs: null,
      locked: false,
      pick: (value: string) => traits.changeBoolean(descriptor.id, value === "on"),
    };
  }
  const value = traits.selectValue(descriptor);
  return {
    label,
    value,
    word:
      value === "ultrathink"
        ? "Ultrathink"
        : (traits.currentLabel(descriptor) ?? (descriptor.id === "thinking" ? label : null)),
    ...effortChoices(descriptor),
    locked: descriptor === traits.primarySelectDescriptor && traits.ultrathinkInBodyText,
    pick: (next: string) => traits.changeSelect(descriptor, next),
  };
}

/** The trigger, effort strip and footer share one selection, including prompt-controlled values. */
export function useComposerModelOptions(input: TraitsSelectionInput | null) {
  const traits = useTraitsSelection(input, (option) => option.id !== "cyberAccessProgram");
  const resolve = useMessages();
  if (!traits) return null;

  const { selectDescriptors, booleanDescriptors, fastModeDescriptor } = traits;
  const tier = selectDescriptors.find(({ id }) => id === "serviceTier");
  const ultracode = booleanDescriptors.find(({ id }) => id === "ultracode");
  const options = [...selectDescriptors, ...booleanDescriptors].filter(
    (option) => option !== tier && option !== fastModeDescriptor && option !== ultracode,
  );
  const effort = options.find(isReasoningControl);
  return {
    traits,
    effort: effort ? effortControl(effort, traits, resolve) : null,
    others: options.filter((option) => option !== effort),
    speed: tier ?? fastModeDescriptor,
    ultracode,
  };
}

type ModelOptions = NonNullable<ReturnType<typeof useComposerModelOptions>>;

export function describeComposerEffort(
  options: ModelOptions | null,
  effortDisplay: EffortDisplay,
  size: ComposerControlSize,
): { suffix: ReactNode; detail: string | null } {
  if (!options?.traits.hasAnyControls) return { suffix: null, detail: null };
  const { traits, effort } = options;
  const { trigger: display, contextWindowDescriptor } = traits;
  const glyph = effortDisplay === "bars" ? effort?.glyphs?.get(effort.value) : null;
  const word = glyph ? null : effort?.word;
  const contextWindow = contextWindowDescriptor && traits.currentLabel(contextWindowDescriptor);
  if (!word && !glyph && !display.speedIcon && !display.ultracode && !contextWindow)
    return { suffix: null, detail: display.label };
  return {
    detail: display.label,
    suffix: (
      <span
        className={cn(
          "flex shrink-0 items-center gap-1.5 text-muted-foreground group-hover/model-trigger:text-foreground group-data-pressed/model-trigger:text-foreground group-data-popup-open/model-trigger:text-foreground",
          // A word space after the model name: the regular trigger's gap is wider than one.
          size === "sm" && "-ms-0.5",
        )}
      >
        {word ? (
          <span
            data-composer-control-label
            className={cn("max-w-24 truncate", effortColor(effort?.value))}
          >
            {word}
          </span>
        ) : glyph ? (
          <EffortGlyph glyph={glyph} size={size} />
        ) : null}
        {display.speedIcon ? <FastBolt ultra={display.speedIcon === "ultrafast"} active /> : null}
        {display.ultracode ? (
          <WorkflowIcon
            aria-hidden="true"
            data-composer-control-icon
            className={cn("size-3", effortColor("ultracode"))}
          />
        ) : null}
        {contextWindow ? (
          <span
            // A label, so icon-only footers drop it; compacted rows drop it before the model.
            data-composer-control-label
            data-composer-secondary-trait
            className="max-w-24 truncate text-xs"
          >
            {contextWindow}
          </span>
        ) : null}
      </span>
    ),
  };
}

function moveBetweenRows(event: KeyboardEvent<HTMLElement>) {
  // An option's side menu is a React child here, but it moves through its own items.
  const scope = event.currentTarget;
  if (!scope.contains(event.target as Node)) return;
  if (event.ctrlKey || event.altKey || event.metaKey || event.nativeEvent.isComposing) return;
  const active = scope.ownerDocument.activeElement;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    // The whole strip counts as one row, even when typeahead focused an unchecked level.
    const rows = Array.from(
      scope.querySelectorAll<HTMLElement>("[data-effort-row]:not(:disabled)"),
    );
    const index = active?.hasAttribute("data-effort-level")
      ? 0
      : rows.findIndex((row) => row === active);
    if (index === 0 && event.key === "ArrowUp") return;
    event.preventDefault();
    event.stopPropagation();
    rows[index + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
    return;
  }

  const step = event.key === "ArrowLeft" || event.key === "ArrowRight";
  const jump = event.key === "Home" || event.key === "End";
  if (!step && !jump && (event.key.length !== 1 || event.key.trim() === "")) return;
  const levels = Array.from(
    scope.querySelectorAll<HTMLButtonElement>("[data-effort-level]:not(:disabled)"),
  );
  const index = levels.findIndex((level) => level === active);
  if (step || jump) {
    if (index < 0) return;
    event.preventDefault();
    event.stopPropagation();
    const forward = (event.key === "ArrowRight") !== scope.matches(":dir(rtl)");
    const next = jump
      ? levels.at(event.key === "Home" ? 0 : -1)
      : levels[index + (forward ? 1 : -1)];
    next?.focus();
    next?.click();
    return;
  }
  // The typed letter goes first, so a translated level is found by its own first letter.
  const nextLevel = (key: string) =>
    [...levels.slice(index + 1), ...levels.slice(0, index + 1)].find((level) =>
      level.dataset.effortLevel?.toLowerCase().startsWith(key.toLowerCase()),
    );
  const next =
    nextLevel(event.key) ?? nextLevel(surfaceShortcutKey(event.nativeEvent) ?? event.key);
  if (!next) return;
  event.preventDefault();
  event.stopPropagation();
  next.focus();
}

function ModelOptionRows({ options }: { options: ModelOptions }) {
  const { traits, effort, others } = options;
  if (traits.modelIsUnavailable) {
    return (
      <>
        {traits.descriptors.map((descriptor) => {
          const value = traits.currentLabel(descriptor);
          return value ? (
            <div key={descriptor.id}>
              <div className="px-2 pt-1.5 pb-1 font-medium text-muted-foreground text-xs">
                {descriptor.label}
              </div>
              <div className="px-2 pb-1.5 text-muted-foreground/80 text-xs">{value}</div>
            </div>
          ) : null;
        })}
      </>
    );
  }
  if (!effort && others.length === 0) return <NoEffortRow />;
  return (
    <>
      {effort ? <EffortSegments effort={effort} /> : null}
      {others.length > 0 ? (
        <div
          className={cn("flex flex-col gap-0.5", effort && "mt-1 border-t border-border/70 pt-1")}
        >
          {others.map((descriptor, index) => {
            const tabStop = (!effort || effort.locked) && index === 0;
            return descriptor.type === "boolean" ? (
              <OptionSwitchRow
                key={descriptor.id}
                descriptor={descriptor}
                traits={traits}
                tabStop={tabStop}
              />
            ) : (
              <OptionMenuRow
                key={descriptor.id}
                descriptor={descriptor}
                traits={traits}
                tabStop={tabStop}
              />
            );
          })}
        </div>
      ) : null}
    </>
  );
}

function EffortSegments({ effort }: { effort: ReturnType<typeof effortControl> }) {
  const gt = useGT();
  const messages = useMessages();
  const { choices, value, glyphs, locked } = effort;
  // An "Ultrathink:" prefix selects a level the strip does not offer.
  const selectedIndex = choices.findIndex((choice) => choice.id === value);
  const defaultLabel = gt({ context: "marks the default option" })`Default`;
  return (
    <>
      {locked ? (
        <div className="px-1 pb-1.5 text-muted-foreground/80 text-xs">
          {messages(ULTRATHINK_IN_BODY_NOTE)}
        </div>
      ) : null}
      <div
        role="radiogroup"
        aria-label={effort.label}
        aria-orientation="horizontal"
        data-glide-scope
        className="relative isolate flex shrink-0 overflow-x-auto rounded-lg bg-input/40 p-0.5"
      >
        <GlideThumb
          axis="x"
          className="rounded-md bg-background shadow-xs/10 ring-1 ring-foreground/5 ring-inset dark:bg-foreground/10"
        />
        {choices.map((choice, index) => {
          const selected = index === selectedIndex;
          const tabStop = index === Math.max(0, selectedIndex);
          const glyph = glyphs?.get(choice.id);
          const label = choice.id === "xhigh" ? "XHigh" : choice.label;
          return (
            <SharedTooltipTrigger
              key={choice.id}
              label={
                <>
                  {choice.label}
                  {choice.isDefault ? ` · ${defaultLabel}` : null}
                  {choice.description ? <span className="block">{choice.description}</span> : null}
                </>
              }
              className="max-w-56"
              render={
                <button
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-description={choice.isDefault ? defaultLabel : undefined}
                  disabled={locked}
                  data-glide-chosen={selected ? choice.id : undefined}
                  data-effort-row={tabStop || undefined}
                  data-effort-level={label}
                  tabIndex={tabStop ? 0 : -1}
                  className={cn(
                    "@container relative flex min-w-11.5 flex-1 cursor-pointer items-center rounded-md font-medium text-muted-foreground outline-none",
                    "hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-not-allowed disabled:opacity-64 aria-checked:text-foreground forced-colors:aria-checked:outline-2 forced-colors:aria-checked:outline-solid forced-colors:aria-checked:-outline-offset-2",
                    index > 0 &&
                      "before:absolute before:start-0 before:h-3 before:w-px before:rounded-full before:bg-foreground/15 motion-safe:before:transition-opacity",
                    index > 0 && (selected || index === selectedIndex + 1) && "before:opacity-0",
                  )}
                  onClick={() => effort.pick(choice.id)}
                />
              }
            >
              <span className="grid h-10 w-full grid-cols-1 grid-rows-2 place-items-center justify-center py-0.5 @min-[5rem]:flex @min-[5rem]:h-7 @min-[5rem]:gap-0.75">
                {glyph ? <EffortGlyph glyph={glyph} active={selected} size="xs" /> : null}
                <span className="max-w-full truncate text-2xs only:row-span-full @max-[3.125rem]:tracking-tighter @max-[3.5rem]:text-3xs @min-[6rem]:text-xs">
                  {label}
                </span>
              </span>
            </SharedTooltipTrigger>
          );
        })}
      </div>
    </>
  );
}

const OPTION_ROW =
  "flex h-8 w-full shrink-0 cursor-pointer items-center gap-2 rounded-sm px-1 text-left text-sm text-foreground outline-none hover:bg-foreground/[0.09] focus-visible:bg-foreground/[0.09]";

function OptionRowText(props: { label: string; value: string }) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <span className="min-w-0 flex-1 truncate">{props.label}</span>
      <span className="max-w-[60%] truncate text-muted-foreground">{props.value}</span>
    </span>
  );
}

function OptionMenuRow(props: {
  descriptor: SelectProviderOptionDescriptor;
  traits: TraitsSelection;
  tabStop: boolean;
}) {
  const gt = useGT();
  const { descriptor, traits } = props;
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const choices = selectableProviderOptionChoices(descriptor);
  const value = traits.selectValue(descriptor);
  const current = choices.find((choice) => choice.id === value)?.label ?? "";
  return (
    <Menu
      open={open}
      // A modal menu would cover the picker, so the next click there would only close it.
      modal={false}
      onOpenChange={setOpen}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) return;
        const checked = popupRef.current?.querySelector<HTMLElement>(
          '[role="menuitemradio"][aria-checked="true"]',
        );
        checked?.focus({ preventScroll: true });
        checked?.scrollIntoView({ block: "nearest" });
      }}
    >
      {/* No hover opening: an opened menu takes focus, which would steal typing from search. */}
      <MenuTrigger
        render={
          <button
            ref={triggerRef}
            type="button"
            data-effort-row
            tabIndex={props.tabStop ? 0 : -1}
            aria-label={`${descriptor.label}: ${current}`}
            className={cn(OPTION_ROW, "data-popup-open:bg-foreground/[0.09]")}
            onKeyDown={(event) => {
              if (event.key !== "ArrowRight") return;
              event.preventDefault();
              event.stopPropagation();
              setOpen(true);
            }}
          />
        }
      >
        <OptionRowText label={descriptor.label} value={current} />
        <ChevronRightIcon
          aria-hidden="true"
          className="-me-1 size-3.5 shrink-0 text-muted-foreground"
        />
      </MenuTrigger>
      <MenuPopup
        ref={popupRef}
        side="right"
        align="start"
        sideOffset={6}
        // On narrow screens the menu can open below or above the picker.
        collisionAvoidance={{ fallbackAxisSide: "end" }}
        className="max-w-72"
        data-model-picker-option-menu
        {...composerFloatingLayerProps}
        onBlur={(event) => {
          // Base UI skips focus-out dismissal when a shortcut moves focus programmatically.
          // Check the positioner, not the popup, so Tab through its focus guards still works.
          const container = event.currentTarget.parentElement ?? event.currentTarget;
          if (
            event.relatedTarget instanceof Node &&
            !container.contains(event.relatedTarget) &&
            !triggerRef.current?.contains(event.relatedTarget)
          ) {
            setOpen(false);
          }
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft") return;
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }}
      >
        <MenuRadioGroup
          aria-label={descriptor.label}
          value={value}
          onValueChange={(next: string) => {
            if (next !== value) traits.changeSelect(descriptor, next);
          }}
        >
          {choices.map((choice) => (
            <MenuRadioItem key={choice.id} value={choice.id} closeOnClick>
              <span className="flex items-center gap-3">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span dir="auto" className="truncate">
                    {choice.label}
                  </span>
                  {choice.description ? (
                    <span dir="auto" className="line-clamp-2 text-muted-foreground text-xs">
                      {choice.description}
                    </span>
                  ) : null}
                </span>
                {choice.isDefault ? (
                  <span className="text-muted-foreground/70 text-xs">
                    {gt({ context: "marks the default option" })`Default`}
                  </span>
                ) : null}
                <MenuRadioItemIndicator />
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

/** A two-state option toggles in place; a menu would add a click for nothing. */
function OptionSwitchRow(props: {
  descriptor: BooleanProviderOptionDescriptor;
  traits: TraitsSelection;
  tabStop: boolean;
}) {
  const gt = useGT();
  const { descriptor, traits } = props;
  const checked = descriptor.currentValue === true;
  return (
    <label className={cn(OPTION_ROW, "has-focus-visible:bg-foreground/[0.09]")}>
      <OptionRowText
        label={descriptor.label}
        value={checked ? gt({ context: "option state" })`On` : gt({ context: "option state" })`Off`}
      />
      <Switch
        size="sm"
        checked={checked}
        onCheckedChange={(next) => traits.changeBoolean(descriptor.id, next)}
        aria-label={descriptor.label}
        data-effort-row
        tabIndex={props.tabStop ? 0 : -1}
      />
    </label>
  );
}

function NoEffortRow() {
  return (
    <div className="flex h-8 items-center px-2 text-muted-foreground text-sm">
      <T>No effort levels</T>
    </div>
  );
}

export function ComposerModelOptions({
  options,
  modelLabel,
}: {
  options: ModelOptions | null;
  modelLabel: string;
}) {
  const gt = useGT();
  return (
    <>
      <div className="flex shrink-0 items-center gap-2 px-3 pt-2 pb-1.5 text-xs">
        <span dir="auto" className="max-w-2/3 shrink-0 truncate font-medium text-foreground">
          {options?.effort?.label ??
            (options?.others.length
              ? gt({ context: "heading for model options" })`Options`
              : gt({ context: "heading for reasoning effort levels" })`Effort`)}
        </span>
        {options?.traits.modelIsUnavailable ? null : (
          <span className="ms-auto min-w-0 truncate text-muted-foreground">{modelLabel}</span>
        )}
      </div>
      <div
        className="flex min-h-0 flex-col gap-0.5 overflow-y-auto overscroll-contain px-2 pb-2"
        // Capture, so Up and Down on an option row move rows instead of opening its menu.
        onKeyDownCapture={moveBetweenRows}
      >
        {options ? <ModelOptionRows options={options} /> : <NoEffortRow />}
      </div>
    </>
  );
}

const FOOTER_SEGMENT =
  "flex h-6 cursor-pointer items-center justify-center gap-1 px-2 text-muted-foreground text-xs outline-none first:rounded-l-md last:rounded-r-md hover:text-foreground data-checked:bg-input/72 data-checked:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset forced-colors:data-checked:outline-2 forced-colors:data-checked:outline-solid forced-colors:data-checked:-outline-offset-2 forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-dashed forced-colors:focus-visible:-outline-offset-2 forced-colors:data-checked:focus-visible:outline-4 forced-colors:data-checked:focus-visible:outline-double forced-colors:data-checked:focus-visible:-outline-offset-4";

function FooterToggle(props: {
  pressed: boolean;
  onToggle: (pressed: boolean) => void;
  description?: string | undefined;
  children: ReactNode;
}) {
  const button = (
    <button
      type="button"
      aria-pressed={props.pressed}
      data-checked={props.pressed || undefined}
      className={FOOTER_SEGMENT}
      onClick={() => props.onToggle(!props.pressed)}
    >
      {props.children}
    </button>
  );
  return (
    <div className="flex rounded-lg bg-input/40 p-0.5">
      {props.description ? (
        <SharedTooltipTrigger render={button} label={props.description} />
      ) : (
        button
      )}
    </div>
  );
}

function SpeedControl({
  traits,
  speed,
}: {
  traits: TraitsSelection;
  speed: ProviderOptionDescriptor;
}) {
  const gt = useGT();
  if (speed.type === "boolean") {
    const pressed = speed.currentValue === true;
    return (
      <FooterToggle pressed={pressed} onToggle={(next) => traits.changeBoolean(speed.id, next)}>
        <FastBolt ultra={false} active={pressed} />
        {gt({ context: "response speed" })`Fast`}
      </FooterToggle>
    );
  }

  const choices = selectableProviderOptionChoices(speed);
  const selected = traits.selectValue(speed);
  const fast = choices.find((choice) => serviceTierSpeed(choice) === "fast");
  if (choices.length === 2 && fast && choices.some(({ id }) => id === "default")) {
    const pressed = selected === fast.id;
    return (
      <FooterToggle
        pressed={pressed}
        description={fast.description}
        onToggle={(next) => traits.changeSelect(speed, next ? fast.id : "default")}
      >
        <FastBolt ultra={false} active={pressed} />
        {fast.label}
      </FooterToggle>
    );
  }

  return (
    <div role="radiogroup" aria-label={speed.label} className="flex rounded-lg bg-input/40 p-0.5">
      {choices.map((choice) => {
        const checked = choice.id === selected;
        const tier = serviceTierSpeed(choice);
        const button = (
          <button
            key={choice.id}
            type="button"
            role="radio"
            aria-checked={checked}
            data-checked={checked || undefined}
            className={FOOTER_SEGMENT}
            onClick={() => traits.changeSelect(speed, choice.id)}
          >
            {tier ? <FastBolt ultra={tier === "ultrafast"} active={checked} /> : null}
            {choice.label}
          </button>
        );
        return choice.description ? (
          <SharedTooltipTrigger key={choice.id} render={button} label={choice.description} />
        ) : (
          button
        );
      })}
    </div>
  );
}

/** Permissions change rarely, so the footer names the mode and nests the choice in a menu. */
function PermissionsMenu(props: {
  runtimeMode: RuntimeMode;
  options: ReadonlyArray<RuntimeModeOption>;
  onChange: (mode: RuntimeMode) => void;
}) {
  const gt = useGT();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const current = props.options.find((option) => option.mode === props.runtimeMode);
  if (!current) return null;
  const CurrentIcon = current.icon;
  return (
    <Menu
      open={menuOpen}
      onOpenChange={setMenuOpen}
      onOpenChangeComplete={(open) => {
        if (open) focusCheckedPermission(triggerRef.current);
      }}
    >
      <MenuTrigger
        render={
          <button
            ref={triggerRef}
            type="button"
            data-composer-permissions-trigger
            aria-label={gt`Permissions: ${{ mode: current.label }}`}
            className="ms-auto flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-muted-foreground text-xs outline-none hover:bg-foreground/[0.09] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:bg-foreground/[0.09] data-popup-open:text-foreground"
          />
        }
      >
        <CurrentIcon aria-hidden="true" className="size-3.5" />
        {current.label}
        <ChevronUpIcon aria-hidden="true" className="size-3" />
      </MenuTrigger>
      <MenuPopup
        side="top"
        align="end"
        {...composerFloatingLayerProps}
        onBlur={(event) => {
          // Base UI skips focus-out dismissal when focus returns to the pre-open trigger.
          if (
            event.relatedTarget instanceof Node &&
            !event.currentTarget.contains(event.relatedTarget) &&
            !triggerRef.current?.contains(event.relatedTarget)
          ) {
            setMenuOpen(false);
          }
        }}
        onKeyDown={(event) => {
          const modified = event.shiftKey || event.altKey || event.ctrlKey || event.metaKey;
          if (event.key !== "Tab" || modified) return;
          // Tab past the last footer item hits the popover's guard and focuses its trigger.
          event.preventDefault();
          setMenuOpen(false);
          triggerRef.current?.focus();
        }}
      >
        <ComposerPermissionsSection
          runtimeMode={props.runtimeMode}
          runtimeModeOptions={props.options}
          onRuntimeModeChange={props.onChange}
        />
      </MenuPopup>
    </Menu>
  );
}

/** The model picker's footer: speed stays one click away, permissions sit one menu deeper. */
export function ComposerPickerFooter(props: {
  options: ModelOptions | null;
  runtimeMode: RuntimeMode;
  runtimeModeOptions: ReadonlyArray<RuntimeModeOption>;
  onRuntimeModeChange: (mode: RuntimeMode) => void;
}) {
  const options = props.options?.traits.modelIsUnavailable ? null : props.options;
  const ultracode = options?.ultracode;
  const ultracodeOn = ultracode?.currentValue === true;
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border/70 bg-muted/40 px-3 py-2">
      {options?.speed ? <SpeedControl traits={options.traits} speed={options.speed} /> : null}
      {options && ultracode ? (
        <FooterToggle
          pressed={ultracodeOn}
          onToggle={(next) => options.traits.changeBoolean(ultracode.id, next)}
        >
          <WorkflowIcon
            aria-hidden="true"
            className={cn("size-3", ultracodeOn && effortColor("ultracode"))}
          />
          {ultracode.label}
        </FooterToggle>
      ) : null}
      <PermissionsMenu
        runtimeMode={props.runtimeMode}
        options={props.runtimeModeOptions}
        onChange={props.onRuntimeModeChange}
      />
    </div>
  );
}
