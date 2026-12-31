import { type ComponentProps, use, useLayoutEffect, useState } from "react";
import { ChatCanvasTimelineContext } from "./ChatCanvasContext";

import { observeIntersection } from "~/lib/observeIntersection";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

function Shell({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="composer-shell"
      className={cn(
        "@container/composer-surface group/composer-surface chat-composer-layout relative isolate mx-auto w-full max-w-(--chat-content-max-width)",
        "[--chat-composer-drawer-inset:1.375rem] [--chat-composer-glass-surface:var(--card)] [--chat-composer-outline:rgb(0_0_0/8%)] [--chat-composer-contrast-outline:color-mix(in_srgb,var(--chat-composer-outline),var(--foreground)_var(--appearance-contrast-border-boost))]",
        "dark:[--chat-composer-glass-surface:var(--surface-raised)] dark:[--chat-composer-highlight:rgb(255_255_255/3%)] dark:[--chat-composer-outline:color-mix(in_srgb,var(--color-white)_5%,transparent)]",
        "[html[data-theme-id]_&]:[--chat-composer-glass-surface:var(--app-theme-surface-raised)] [html[data-theme-id]_&]:[--chat-composer-outline:var(--app-theme-toolbar-border)]",
        "dark:[html[data-theme-id]:not([data-theme-id=t3-chat])_&]:[--chat-composer-highlight:color-mix(in_srgb,var(--app-theme-input)_12%,transparent)] dark:[html[data-theme-id]:not([data-theme-id=t3-chat])_&]:[--chat-composer-outline:color-mix(in_srgb,var(--app-theme-input)_30%,var(--background))]",
        "dark:[html[data-theme-id=t3-chat]_&]:[--chat-composer-highlight:color-mix(in_srgb,#432d48_12%,transparent)] dark:[html[data-theme-id=t3-chat]_&]:[--chat-composer-outline:#241e28]",
        className,
      )}
      {...props}
    />
  );
}

const outlineClasses =
  "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border-(length:--composer-frame-width) after:border-(--chat-composer-contrast-outline) dark:after:inset-shadow-2xs dark:after:inset-shadow-(color:--chat-composer-highlight)";

function Host({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="composer-host"
      className={cn(
        "relative z-10 w-full rounded-(--composer-radius) shadow-composer after:z-1 dark:shadow-none",
        "before:pointer-events-none before:absolute before:inset-0 before:-z-1 before:rounded-[inherit] before:bg-(--chat-composer-glass-surface)/(--glass-opacity) before:glass-backdrop",
        "not-supports-[((backdrop-filter:blur(1px))_or_(-webkit-backdrop-filter:blur(1px)))]:before:bg-(--chat-composer-glass-surface)",
        outlineClasses,
        "group-has-data-[composer-banner-surface=attached]/composer-surface:shadow-none group-has-data-[composer-banner-surface=attached]/composer-surface:before:hidden group-has-data-[composer-banner-surface=attached]/composer-surface:after:hidden",
        className,
      )}
      {...props}
    />
  );
}

export function composerMainSurfaceClassName(className?: string) {
  return cn(
    "group relative z-10 rounded-(--composer-radius) p-(--composer-frame-width)",
    outlineClasses,
    "after:z-20 after:hidden group-has-data-[composer-banner-surface=attached]/composer-surface:after:block",
    "group-has-data-[composer-banner-surface=attached]/composer-surface:bg-(--chat-composer-glass-surface)/(--glass-opacity) group-has-data-[composer-banner-surface=attached]/composer-surface:glass-backdrop",
    "group-has-data-[composer-banner-surface=attached]/composer-surface:shadow-composer dark:group-has-data-[composer-banner-surface=attached]/composer-surface:shadow-none",
    "not-supports-[((backdrop-filter:blur(1px))_or_(-webkit-backdrop-filter:blur(1px)))]:group-has-data-[composer-banner-surface=attached]/composer-surface:bg-(--chat-composer-glass-surface)",
    "group-has-data-[composer-banner-surface=attached]/composer-surface:**:data-[chat-composer-mobile-collapsed=true]:min-h-[calc(1rem+1px)]",
    className,
  );
}

function ContextStrip({ className, children, ...props }: ComponentProps<"div">) {
  const canvas = use(ChatCanvasTimelineContext);
  const root = canvas?.timelineElement;
  const end = canvas?.timelineEnd;
  const [inset, setInset] = useState(0);
  const [endBelowStrip, setEndBelowStrip] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the last message clears the strip when the end spacer enters the viewport above it
  useLayoutEffect(() => {
    if (!root || !end || !inset) return;
    return observeIntersection(
      end,
      ({ boundingClientRect, rootBounds }) => {
        setEndBelowStrip(rootBounds !== null && boundingClientRect.top > rootBounds.bottom);
      },
      {
        root,
        rootMargin: `0px 0px ${-inset}px 0px`,
      },
    );
  }, [root, end, inset]);

  const overlap = Boolean(root && end && endBelowStrip);
  return (
    <div
      data-slot="composer-context-strip"
      data-overlap={overlap || undefined}
      className={cn(
        "group/composer-context relative isolate flex w-full items-center gap-1 overflow-x-clip px-1 pt-2 font-normal text-foreground/70 text-xs dark:text-muted-foreground",
        className,
      )}
      {...props}
    >
      <div
        aria-hidden
        ref={(element) => {
          if (!element) return;
          return observeResize(element, () => setInset(element.offsetHeight));
        }}
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 -bottom-(--composer-bottom-inset) -z-1",
          overlap &&
            "bg-background before:absolute before:inset-x-0 before:bottom-full before:h-6 before:bg-linear-to-t before:from-background before:to-transparent",
        )}
      />
      {children}
    </div>
  );
}

export const ComposerSurface = { Shell, Host, ContextStrip };
