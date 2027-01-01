import { mergeProps } from "@base-ui/react/merge-props";
import { Select as SelectPrimitive } from "@base-ui/react/select";
import { useRender } from "@base-ui/react/use-render";
import type { ComponentProps, ComponentType, SVGProps } from "react";

import { cn } from "~/lib/utils";

export type ComposerControlSize = "sm" | "xs";

function composerControlClassName(size: ComposerControlSize, className?: string) {
  return cn(
    "relative inline-flex shrink-0 cursor-pointer select-none items-center justify-center whitespace-nowrap rounded-(--control-radius) border border-transparent text-base outline-none hover:bg-accent data-pressed:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-64 data-disabled:pointer-events-none data-disabled:opacity-64 pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 [&:active:not([aria-haspopup])]:scale-[0.97] [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg]:-mx-0.5 [&_svg[data-composer-control-icon]]:mx-0",
    "[&_:is([data-composer-control-label],[data-chat-provider-model-picker-label])]:[text-box:trim-both_cap_alphabetic] supports-[text-box:trim-both_cap_alphabetic]:[&_:is([data-composer-control-label],[data-chat-provider-model-picker-label])]:py-1.5",
    size === "xs"
      ? "h-7 gap-1 px-1.75 font-normal text-foreground/70 text-sm hover:text-foreground dark:text-muted-foreground sm:h-6 sm:text-xs [&_svg:not([class*='size-'])]:size-4 sm:[&_svg:not([class*='size-'])]:size-3.5 [&_svg]:mx-0 [&_svg[data-composer-control-chevron]]:ms-0 [&_svg[data-composer-control-chevron]]:-me-1"
      : "h-7 gap-1.5 px-2 font-medium text-foreground/80 [&_svg:not([class*='text-'])]:text-muted-foreground hover:text-foreground sm:text-sm [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4",
    "aria-pressed:bg-accent aria-pressed:text-accent-foreground aria-pressed:hover:bg-accent/80",
    className,
  );
}

type ComposerControlProps = useRender.ComponentProps<"button"> & {
  size?: ComposerControlSize;
};

export function ComposerControl({
  className,
  size = "sm",
  render,
  ...props
}: ComposerControlProps) {
  const defaultProps = {
    className: composerControlClassName(size, className),
    type: render ? undefined : ("button" as const),
  };
  return useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(defaultProps, props),
    render,
  });
}

export function ComposerControlIcon({
  icon: Icon,
  className,
  opticalSize = "default",
  size = "sm",
}: {
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  className?: string | undefined;
  opticalSize?: "default" | "large";
  size?: ComposerControlSize;
}) {
  return (
    <Icon
      aria-hidden="true"
      className={cn(
        "shrink-0",
        size === "xs" ? "size-3" : opticalSize === "large" ? "size-4.5" : "size-4",
        className,
      )}
      data-composer-control-icon
    />
  );
}

const contextPill = [
  "inline-flex h-7 min-w-0 items-center gap-1 rounded-full border border-transparent px-3 font-normal text-sm has-[[data-composer-label]]:gap-1.5 sm:text-xs",
  "group-data-overlap/composer-context:border-foreground/7 group-data-overlap/composer-context:bg-card!",
  "group-data-[compact]/composer-context:has-[[data-composer-label]]:gap-0 group-data-[compact]/composer-context:has-[[data-composer-label]]:px-3.5",
];

const contextTrigger = [
  contextPill,
  "group-data-overlap/composer-context:[&:is(:disabled,[data-disabled])]:opacity-100",
  "group-data-overlap/composer-context:[&:is(:disabled,[data-disabled])>*]:opacity-64",
  "sm:h-7 hover:bg-transparent data-pressed:bg-transparent",
  "from-foreground/10 to-foreground/10 hover:bg-linear-to-r data-pressed:bg-linear-to-r",
];

export function ComposerContextControl({
  className,
  ...props
}: Omit<ComposerControlProps, "size">) {
  return (
    <ComposerControl
      data-composer-context-control
      size="xs"
      className={cn(contextTrigger, className)}
      {...props}
    />
  );
}

export function ComposerContextSelect({
  className,
  ...props
}: Omit<SelectPrimitive.Trigger.Props, "className"> & { className?: string }) {
  return (
    <SelectPrimitive.Trigger
      data-composer-context-control
      className={composerControlClassName("xs", cn(contextTrigger, className))}
      {...props}
    />
  );
}

export function ComposerContextStatus({ className, ...props }: ComponentProps<"span">) {
  return <span data-composer-context-control className={cn(contextPill, className)} {...props} />;
}
