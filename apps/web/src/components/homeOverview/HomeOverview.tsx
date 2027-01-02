import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon, EyeOffIcon, SlidersHorizontalIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { createPortal } from "react-dom";

import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { useSidebarProfiles } from "../../sidebarProfiles";
import { useUiStateStore } from "../../uiStateStore";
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
import { usePortalContainer } from "../ui/portal-container";
import { HomeOverviewCard, homeCardLabel, setHomeCardVisible } from "./HomeOverviewCard";
import { HomePullRequestRow } from "./HomePullRequestRow";
import { HomeQuotaFooter, HomeQuotaRow } from "./HomeQuotaRow";
import { HomeScheduleFooter, HomeScheduleRow } from "./HomeScheduleRow";
import { HomeAttentionRow, HomeCompletedRow, HomeRunningRow } from "./HomeThreadRows";
import { homeThreadKey } from "./homeOverview.logic";
import {
  type HomeOverviewCardId,
  type HomeOverviewLayout,
  type HomeOverviewScope,
  isDefaultHomeOverviewLayout,
  moveHomeOverviewCard,
  resetHomeOverviewCards,
  updateHomeOverview,
  useHomeOverviewLayout,
} from "./homeOverviewPreferences";
import { useHomeOverviewData } from "./useHomeOverviewData";

interface CardContent {
  readonly count: number;
  readonly renderRow: (index: number) => ReactNode;
  readonly footer?: ReactNode;
  /** Something could not be read, which the footer explains; a card then shows without rows. */
  readonly incomplete?: boolean;
}

/** The new-thread page's cards, below the composer. Mounted only while they are on show. */
export default function HomeOverview(props: {
  readonly projectRef: ScopedProjectRef;
  /** The overview was just brought back by its button, which is gone. */
  readonly takesFocus: boolean;
  readonly onHide: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const layout = useHomeOverviewLayout();
  const data = useHomeOverviewData(layout, props.projectRef);
  const disconnected = data.schedulesDisconnected
    ? gt`Not connected: ${{ environments: data.schedulesDisconnected }}`
    : null;

  const content: Record<HomeOverviewCardId, CardContent> = {
    attention: {
      count: data.attention.length,
      renderRow: (index) => {
        const row = data.attention[index]!;
        return <HomeAttentionRow key={homeThreadKey(row.thread)} row={row} />;
      },
    },
    quota: {
      count: data.accounts.length,
      renderRow: (index) => {
        const account = data.accounts[index]!;
        return (
          <HomeQuotaRow
            key={account.key}
            account={account}
            folded={layout.foldedAccounts.includes(account.key)}
          />
        );
      },
      footer: <HomeQuotaFooter checkedAt={data.limitsCheckedAt} notices={data.limitNotices} />,
      incomplete: data.limitNotices.length > 0,
    },
    running: {
      count: data.running.length,
      renderRow: (index) => {
        const thread = data.running[index]!;
        return <HomeRunningRow key={homeThreadKey(thread)} thread={thread} />;
      },
    },
    completed: {
      count: data.completed.length,
      renderRow: (index) => {
        const thread = data.completed[index]!;
        return <HomeCompletedRow key={homeThreadKey(thread)} thread={thread} />;
      },
    },
    pullRequests: {
      count: data.pullRequests.length,
      renderRow: (index) => {
        const pullRequest = data.pullRequests[index]!;
        return <HomePullRequestRow key={pullRequest.key} pullRequest={pullRequest} />;
      },
    },
    schedules: {
      count: data.schedules.length,
      renderRow: (index) => {
        const item = data.schedules[index]!;
        return <HomeScheduleRow key={item.key} item={item} />;
      },
      footer: (
        <HomeScheduleFooter
          notices={[
            ...(data.schedulesFailed
              ? [gt`Could not load scheduled tasks: ${{ environments: data.schedulesFailed }}`]
              : []),
            ...(disconnected ? [disconnected] : []),
          ]}
        />
      ),
      incomplete: data.schedulesFailed !== "",
    },
  };
  const isEmpty = (id: HomeOverviewCardId) =>
    content[id].count === 0 && content[id].incomplete !== true;
  const isLoading = (id: HomeOverviewCardId) => id === "schedules" && data.schedulesLoading;
  const shown = layout.cards.filter(({ id, visible }) => visible && !isEmpty(id));

  return (
    <div
      {...workspaceAreaProps("home-overview", 3, gt`Work overview`)}
      className="@container/home mx-auto flex w-full max-w-6xl flex-col gap-2 px-3 outline-none"
    >
      <div className="flex flex-wrap items-center gap-1">
        <ScopeMenu scope={layout.scope} />
        <span className="ms-auto flex items-center gap-1">
          <CustomizeMenu layout={layout} isEmpty={isEmpty} isLoading={isLoading} />
          <Button
            size="xs"
            variant="ghost-muted"
            autoFocus={props.takesFocus}
            onClick={props.onHide}
          >
            <EyeOffIcon />
            {gt`Hide overview`}
          </Button>
        </span>
      </div>
      {shown.length === 0 ? (
        data.ready ? (
          <div className="px-2 py-2 text-xs text-muted-foreground" role="status">
            <p>
              {!layout.cards.some(({ visible }) => visible)
                ? gt`All cards are hidden. Choose which to show with Customize.`
                : data.schedulesLoading
                  ? gt`Loading scheduled tasks…`
                  : gt`Nothing to show right now. Cards appear here when they have something in them.`}
            </p>
            {disconnected ? <p>{disconnected}</p> : null}
          </div>
        ) : null
      ) : (
        <CardGrid ids={shown.map(({ id }) => id)} label={(id) => m(homeCardLabel(id))}>
          {shown.map((card, index) => (
            <HomeOverviewCard
              key={card.id}
              layout={card}
              previous={shown[index - 1]?.id}
              next={shown[index + 1]?.id}
              count={content[card.id].count}
              renderRow={content[card.id].renderRow}
              footer={content[card.id].footer}
            />
          ))}
        </CardGrid>
      )}
    </div>
  );
}

function ScopeMenu(props: { readonly scope: HomeOverviewScope }) {
  const gt = useGT();
  const selected = useUiStateStore((state) => state.sidebarProjectScopeKeys);
  const { profiles } = useSidebarProfiles();
  const profile = selected.length === 1 ? profiles.find(({ key }) => key === selected[0]) : null;
  const labels: Record<HomeOverviewScope, string> = {
    all: gt`All projects`,
    sidebar: profile ? gt`Sidebar profile: ${{ name: profile.name }}` : gt`Same as sidebar`,
    project: gt`Current project`,
  };
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="xs"
            variant="ghost-muted"
            aria-label={gt`Projects shown: ${{ scope: labels[props.scope] }}`}
          />
        }
      >
        {labels[props.scope]}
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="start">
        <MenuRadioGroup
          value={props.scope}
          onValueChange={(scope: HomeOverviewScope) =>
            updateHomeOverview((stored) => ({ ...stored, scope }))
          }
        >
          <MenuRadioItem value="all">{labels.all}</MenuRadioItem>
          <MenuRadioItem value="sidebar">{labels.sidebar}</MenuRadioItem>
          <MenuRadioItem value="project">{labels.project}</MenuRadioItem>
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

function CustomizeMenu(props: {
  readonly layout: HomeOverviewLayout;
  readonly isEmpty: (id: HomeOverviewCardId) => boolean;
  readonly isLoading: (id: HomeOverviewCardId) => boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <Menu>
      <MenuTrigger render={<Button size="xs" variant="ghost-muted" />}>
        <SlidersHorizontalIcon />
        {gt`Customize`}
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuGroup>
          <MenuGroupLabel>{gt({ context: "the cards on the home page" })`Cards`}</MenuGroupLabel>
          {props.layout.cards.map(({ id, visible }) => (
            <MenuCheckboxItem
              key={id}
              checked={visible}
              onCheckedChange={(checked) => setHomeCardVisible(id, checked)}
            >
              <span className="flex items-center gap-4">
                {m(homeCardLabel(id))}
                {visible && props.isEmpty(id) ? (
                  <span className="ms-auto text-xs text-muted-foreground">
                    {props.isLoading(id)
                      ? gt`Loading…`
                      : gt({ context: "home card with no rows, so it is not shown" })`Empty`}
                  </span>
                ) : null}
              </span>
            </MenuCheckboxItem>
          ))}
        </MenuGroup>
        <MenuSeparator />
        <MenuItem
          disabled={isDefaultHomeOverviewLayout(props.layout)}
          onClick={() => updateHomeOverview(resetHomeOverviewCards)}
        >
          {gt`Restore default layout`}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function CardGrid(props: {
  readonly ids: ReadonlyArray<HomeOverviewCardId>;
  readonly label: (id: HomeOverviewCardId) => string;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const portalContainer = usePortalContainer();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const [dragged, setDragged] = useState<HomeOverviewCardId | null>(null);
  const name = (id: string | number) => props.label(id as HomeOverviewCardId);
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    setDragged(null);
    if (over === null || active.id === over.id) return;
    updateHomeOverview((stored) =>
      moveHomeOverviewCard(stored, active.id as HomeOverviewCardId, over.id as HomeOverviewCardId),
    );
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      accessibility={{
        screenReaderInstructions: {
          draggable: gt`To pick up a card, press Space or Enter. Use the arrow keys to move it, Space or Enter to drop it, and Escape to cancel.`,
        },
        announcements: {
          onDragStart: ({ active }) => gt`Picked up ${{ item: name(active.id) }}.`,
          onDragOver: ({ active, over }) =>
            over === null
              ? undefined
              : over.id === active.id
                ? gt`${{ item: name(active.id) }} is back in its place.`
                : gt`${{ item: name(active.id) }} is over ${{ target: name(over.id) }}.`,
          onDragMove: () => undefined,
          onDragEnd: ({ active, over }) =>
            over === null || over.id === active.id
              ? gt`Put ${{ item: name(active.id) }} back.`
              : gt`Dropped ${{ item: name(active.id) }} at ${{ target: name(over.id) }}.`,
          onDragCancel: ({ active }) => gt`Put ${{ item: name(active.id) }} back.`,
        },
      }}
      onDragStart={({ active }) => setDragged(active.id as HomeOverviewCardId)}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setDragged(null)}
    >
      {/* Cards differ in size, so they stay put while one is dragged and its target is outlined. */}
      <SortableContext items={[...props.ids]} strategy={() => null}>
        <div className="grid grid-cols-1 gap-3 @2xl/home:grid-cols-2 @5xl/home:grid-cols-3">
          {props.children}
        </div>
      </SortableContext>
      {createPortal(
        <DragOverlay dropAnimation={null} zIndex={100}>
          {dragged ? (
            <div className="w-fit rounded-md border border-border/65 bg-popover px-3 py-1.5 text-xs font-medium shadow-md">
              {props.label(dragged)}
            </div>
          ) : null}
        </DragOverlay>,
        portalContainer ?? document.body,
      )}
    </DndContext>
  );
}
