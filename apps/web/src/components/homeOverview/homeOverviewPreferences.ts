import { arrayMove } from "@dnd-kit/sortable";
import { msg, type Msg } from "gt-react";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  useLocalStorage,
  writeLocalStorageValue,
} from "../../hooks/useLocalStorage";

// Ids are stored on the device, so never rename one.
export const HOME_OVERVIEW_CARDS = [
  {
    id: "attention",
    label: msg({ context: "home card: threads waiting for the user" })`Needs attention`,
  },
  { id: "quota", label: msg("Provider limits") },
  { id: "running", label: msg({ context: "home card: threads at work now" })`Running` },
  { id: "completed", label: msg("Recently completed") },
  { id: "pullRequests", label: msg("Pull requests") },
  { id: "schedules", label: msg("Scheduled tasks") },
] as const satisfies ReadonlyArray<{ readonly id: string; readonly label: string | Msg }>;

export type HomeOverviewCardId = (typeof HOME_OVERVIEW_CARDS)[number]["id"];

export const HOME_OVERVIEW_ROW_LIMITS = [3, 5, 8, 12] as const;
const DEFAULT_ROW_LIMIT = 5;

const HOME_OVERVIEW_SCOPES = ["all", "sidebar", "project"] as const;
export type HomeOverviewScope = (typeof HOME_OVERVIEW_SCOPES)[number];

const HOME_OVERVIEW_KEY = "t3code:home-overview:v1";

// Cards are keyed by plain strings, so a newer build's card keeps its place through a downgrade.
const StoredPreferences = Schema.Struct({
  order: Schema.optionalKey(Schema.Array(Schema.String)),
  hidden: Schema.optionalKey(Schema.Array(Schema.String)),
  wide: Schema.optionalKey(Schema.Array(Schema.String)),
  limits: Schema.optionalKey(Schema.Record(Schema.String, Schema.Number)),
  scope: Schema.optionalKey(Schema.String),
  focused: Schema.optionalKey(Schema.Boolean),
  foldedAccounts: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type StoredHomeOverview = typeof StoredPreferences.Type;
const EMPTY: StoredHomeOverview = {};

export interface HomeOverviewCardLayout {
  readonly id: HomeOverviewCardId;
  readonly visible: boolean;
  readonly wide: boolean;
  readonly limit: number;
}

export interface HomeOverviewLayout {
  readonly cards: ReadonlyArray<HomeOverviewCardLayout>;
  readonly scope: HomeOverviewScope;
  /** Focus mode: every card is put away, and its subscriptions with it. */
  readonly focused: boolean;
  readonly foldedAccounts: ReadonlyArray<string>;
}

const DEFAULT_ORDER: ReadonlyArray<HomeOverviewCardId> = HOME_OVERVIEW_CARDS.map(({ id }) => id);

/**
 * Saved order first, with the cards this build does not know. A card it never mentions, such as
 * one added later, follows its default neighbor.
 */
function resolveOrder(saved: ReadonlyArray<string>): ReadonlyArray<string> {
  const order = [...new Set(saved)];
  DEFAULT_ORDER.forEach((id, index) => {
    if (order.includes(id)) return;
    const previous = DEFAULT_ORDER[index - 1];
    order.splice(previous === undefined ? 0 : order.indexOf(previous) + 1, 0, id);
  });
  return order;
}

function resolveHomeOverviewLayout(stored: StoredHomeOverview): HomeOverviewLayout {
  return {
    cards: resolveOrder(stored.order ?? []).flatMap((saved) => {
      const id = DEFAULT_ORDER.find((known) => known === saved);
      if (id === undefined) return [];
      const limit = stored.limits?.[id];
      return {
        id,
        visible: !(stored.hidden ?? []).includes(id),
        wide: (stored.wide ?? []).includes(id),
        limit:
          limit !== undefined && HOME_OVERVIEW_ROW_LIMITS.some((option) => option === limit)
            ? limit
            : DEFAULT_ROW_LIMIT,
      };
    }),
    scope: HOME_OVERVIEW_SCOPES.find((scope) => scope === stored.scope) ?? "all",
    focused: stored.focused ?? false,
    foldedAccounts: stored.foldedAccounts ?? [],
  };
}

export function withHomeOverviewItem(
  items: ReadonlyArray<string> | undefined,
  item: string,
  included: boolean,
): ReadonlyArray<string> {
  const rest = (items ?? []).filter((candidate) => candidate !== item);
  return included ? [...rest, item] : rest;
}

/** Moves a card to where `target` is, as a drop on it does. */
export function moveHomeOverviewCard(
  stored: StoredHomeOverview,
  id: HomeOverviewCardId,
  target: HomeOverviewCardId,
): StoredHomeOverview {
  const order = [...resolveOrder(stored.order ?? [])];
  return { ...stored, order: arrayMove(order, order.indexOf(id), order.indexOf(target)) };
}

/** Back to the six default cards. Scope and folded accounts are not part of the layout. */
export function resetHomeOverviewCards(stored: StoredHomeOverview): StoredHomeOverview {
  const { order: _order, hidden: _hidden, wide: _wide, limits: _limits, ...rest } = stored;
  return rest;
}

export function isDefaultHomeOverviewLayout(layout: HomeOverviewLayout): boolean {
  return layout.cards.every(
    (card, index) =>
      card.id === DEFAULT_ORDER[index] &&
      card.visible &&
      !card.wide &&
      card.limit === DEFAULT_ROW_LIMIT,
  );
}

export function updateHomeOverview(update: (stored: StoredHomeOverview) => StoredHomeOverview) {
  writeLocalStorageValue(HOME_OVERVIEW_KEY, update, EMPTY, StoredPreferences);
}

export function useHomeOverviewLayout(): HomeOverviewLayout {
  const [stored] = useLocalStorage(HOME_OVERVIEW_KEY, EMPTY, StoredPreferences);
  return resolveHomeOverviewLayout(stored);
}

const readFocused = () =>
  readLocalStorageValue(HOME_OVERVIEW_KEY, EMPTY, StoredPreferences).focused ?? false;
const subscribe = (onChange: () => void) => subscribeLocalStorageKey(HOME_OVERVIEW_KEY, onChange);

/** Whether the cards are put away. Only this answer, so the chat around it ignores layout edits. */
export function useHomeOverviewFocused(): boolean {
  return useSyncExternalStore(subscribe, readFocused, readFocused);
}

export function setHomeOverviewFocused(focused: boolean) {
  updateHomeOverview((stored) => ({ ...stored, focused }));
}
