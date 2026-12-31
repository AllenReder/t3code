import { ProjectIconColor } from "@t3tools/contracts/project";
import * as Schema from "effect/Schema";

import { readLocalStorageValue, useLocalStorage } from "./hooks/useLocalStorage";
import { randomUUID } from "./lib/utils";

export const SIDEBAR_PROFILES_KEY = "t3code:sidebar-profiles:v1";
export const SIDEBAR_PROFILE_PREFIX = "profile/";
const Profiles = Schema.Array(
  Schema.Struct({
    key: Schema.NonEmptyString,
    name: Schema.NonEmptyString,
    color: ProjectIconColor,
    projectKeys: Schema.Array(Schema.String),
  }),
);
export type SidebarProfile = (typeof Profiles.Type)[number];
const EMPTY: readonly SidebarProfile[] = [];

export type SidebarProfileDraft = Omit<SidebarProfile, "key"> & { key?: string };

export function readSidebarProfiles() {
  return readLocalStorageValue(SIDEBAR_PROFILES_KEY, EMPTY, Profiles);
}

export function useSidebarProfiles() {
  const [profiles, update] = useLocalStorage(SIDEBAR_PROFILES_KEY, EMPTY, Profiles);
  const save = (draft: SidebarProfileDraft) => {
    // Only the definition is shared. Its key occupies one slot in the tab's project filter.
    const profile = { ...draft, key: draft.key ?? `${SIDEBAR_PROFILE_PREFIX}${randomUUID()}` };
    update((items) =>
      draft.key
        ? items.map((item) => (item.key === draft.key ? profile : item))
        : [...items, profile],
    );
    return profile.key;
  };
  const remove = (key: string) => update((items) => items.filter((item) => item.key !== key));
  return { profiles, save, remove };
}
