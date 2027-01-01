import { useSortable } from "@dnd-kit/sortable";
import { useGT, useMessages } from "gt-react";
import { EllipsisIcon, GripVerticalIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import {
  HOME_OVERVIEW_CARDS,
  HOME_OVERVIEW_ROW_LIMITS,
  type HomeOverviewCardId,
  type HomeOverviewCardLayout,
  moveHomeOverviewCard,
  updateHomeOverview,
  withHomeOverviewItem,
} from "./homeOverviewPreferences";

/** How many rows one press of "Show more" adds, so a long list never mounts at once. */
const MORE_ROWS = 20;

export const homeCardLabel = (id: HomeOverviewCardId) =>
  HOME_OVERVIEW_CARDS.find((card) => card.id === id)!.label;

export function setHomeCardVisible(id: HomeOverviewCardId, visible: boolean) {
  updateHomeOverview((stored) => ({
    ...stored,
    hidden: withHomeOverviewItem(stored.hidden, id, !visible),
  }));
}

export function HomeOverviewCard(props: {
  readonly layout: HomeOverviewCardLayout;
  /** The shown cards around this one, for the menu's keyboard-friendly move. */
  readonly previous: HomeOverviewCardId | undefined;
  readonly next: HomeOverviewCardId | undefined;
  readonly count: number;
  readonly renderRow: (index: number) => ReactNode;
  readonly footer?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const { id, limit, wide } = props.layout;
  const label = m(homeCardLabel(id));
  const headingId = `home-overview-${id}`;
  // Choosing another row count folds the list back to it.
  const [more, setMore] = useState({ limit, rows: 0 });
  const extra = more.limit === limit ? more.rows : 0;
  const shown = Math.min(props.count, limit + extra);
  const sortable = useSortable({ id });
  return (
    <section
      ref={sortable.setNodeRef}
      aria-labelledby={headingId}
      data-home-card={id}
      className={cn(
        "relative flex min-w-0 flex-col rounded-xl border border-border/60 bg-card/40",
        wide && "@2xl/home:col-span-2",
        sortable.isDragging && "opacity-40",
        sortable.isOver && !sortable.isDragging && "ring-2 ring-primary/60",
      )}
    >
      <header className="group/header flex h-9 shrink-0 items-center gap-1 ps-1 pe-1.5">
        <button
          type="button"
          ref={sortable.setActivatorNodeRef}
          {...sortable.attributes}
          {...sortable.listeners}
          aria-label={gt`Move ${{ name: label }}`}
          className="flex h-6 w-4 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm text-muted-foreground/50 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:cursor-grabbing"
        >
          <GripVerticalIcon className="size-3" aria-hidden />
        </button>
        <h2 id={headingId} className="truncate text-xs font-medium text-foreground/80">
          {label}
        </h2>
        <span className="text-xs text-muted-foreground tabular-nums">{props.count}</span>
        <span className="ms-auto">
          <CardMenu
            layout={props.layout}
            label={label}
            previous={props.previous}
            next={props.next}
          />
        </span>
      </header>
      <ul className="divide-y divide-border/50 border-t border-border/50">
        {Array.from({ length: shown }, (_, index) => props.renderRow(index))}
      </ul>
      {props.count > limit ? (
        <div className="flex gap-1 border-t border-border/50 px-1.5 py-1">
          {shown < props.count ? (
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() => setMore({ limit, rows: extra + MORE_ROWS })}
            >
              {gt`Show more (${{ count: props.count - shown }})`}
            </Button>
          ) : null}
          {extra > 0 ? (
            <Button size="xs" variant="ghost-muted" onClick={() => setMore({ limit, rows: 0 })}>
              {gt`Show fewer`}
            </Button>
          ) : null}
        </div>
      ) : null}
      {props.footer}
    </section>
  );
}

function CardMenu(props: {
  readonly layout: HomeOverviewCardLayout;
  readonly label: string;
  readonly previous: HomeOverviewCardId | undefined;
  readonly next: HomeOverviewCardId | undefined;
}) {
  const gt = useGT();
  const { id, limit, wide } = props.layout;
  const moveTo = (target: HomeOverviewCardId | undefined) => {
    if (target) updateHomeOverview((stored) => moveHomeOverviewCard(stored, id, target));
  };
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Options for ${{ name: props.label }}`}
          />
        }
      >
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuGroup>
          <MenuGroupLabel>{gt({
            context: "how many rows a home page card shows",
          })`Rows`}</MenuGroupLabel>
          <MenuRadioGroup
            value={limit}
            onValueChange={(value: number) =>
              updateHomeOverview((stored) => ({
                ...stored,
                limits: { ...stored.limits, [id]: value },
              }))
            }
          >
            {HOME_OVERVIEW_ROW_LIMITS.map((option) => (
              <MenuRadioItem key={option} value={option}>
                {option}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuSeparator />
        <MenuCheckboxItem
          checked={wide}
          onCheckedChange={(checked) =>
            updateHomeOverview((stored) => ({
              ...stored,
              wide: withHomeOverviewItem(stored.wide, id, checked),
            }))
          }
        >
          {gt`Span two columns`}
        </MenuCheckboxItem>
        <MenuSeparator />
        <MenuItem disabled={!props.previous} onClick={() => moveTo(props.previous)}>
          {gt`Move earlier`}
        </MenuItem>
        <MenuItem disabled={!props.next} onClick={() => moveTo(props.next)}>
          {gt`Move later`}
        </MenuItem>
        <MenuSeparator />
        <MenuItem onClick={() => setHomeCardVisible(id, false)}>{gt`Hide card`}</MenuItem>
      </MenuPopup>
    </Menu>
  );
}
