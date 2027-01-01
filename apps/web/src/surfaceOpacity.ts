import * as Schema from "effect/Schema";

import { isElectron } from "./env";
import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  useLocalStorage,
} from "./hooks/useLocalStorage";
import { isMacPlatform } from "./lib/utils";

// Per-device window styling for the macOS vibrancy surfaces; null follows the theme.
export type SurfaceOpacityRegion = "sidebar" | "main";

export const MIN_SURFACE_OPACITY = 0;
export const MAX_SURFACE_OPACITY = 100;

// An out-of-range stored value fails to decode and falls back to following the theme.
const SurfaceOpacitySchema = Schema.NullOr(
  Schema.Int.check(
    Schema.isBetween({ minimum: MIN_SURFACE_OPACITY, maximum: MAX_SURFACE_OPACITY }),
  ),
);

const REGIONS: ReadonlyArray<SurfaceOpacityRegion> = ["sidebar", "main"];

const storageKey = (region: SurfaceOpacityRegion) => `t3code:${region}-surface-opacity`;

export const surfaceOpacityAvailable = (): boolean =>
  isElectron && isMacPlatform(navigator.platform);

export function useSurfaceOpacitySetting(region: SurfaceOpacityRegion) {
  return useLocalStorage(storageKey(region), null, SurfaceOpacitySchema);
}

function applySurfaceOpacity(root: HTMLElement, region: SurfaceOpacityRegion): void {
  const value = readLocalStorageValue(storageKey(region), null, SurfaceOpacitySchema);
  const attribute = `data-${region}-surface-opacity`;
  const property = `--${region}-surface-opacity`;
  if (value === null) {
    root.removeAttribute(attribute);
    root.style.removeProperty(property);
  } else {
    root.setAttribute(attribute, "");
    root.style.setProperty(property, `${value}%`);
  }
}

export function startSurfaceOpacity(): void {
  if (!surfaceOpacityAvailable()) return;
  const root = document.documentElement;
  for (const region of REGIONS) {
    applySurfaceOpacity(root, region);
    subscribeLocalStorageKey(storageKey(region), () => applySurfaceOpacity(root, region));
  }
}
