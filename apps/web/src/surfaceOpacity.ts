import * as Schema from "effect/Schema";

import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  useLocalStorage,
} from "./hooks/useLocalStorage";

// Per-device window styling for the macOS vibrancy surfaces; null follows the theme.
export type SurfaceOpacityRegion = "sidebar" | "main";

const SurfaceOpacitySchema = Schema.NullOr(Schema.Int);

export const MIN_SURFACE_OPACITY = 0;
export const MAX_SURFACE_OPACITY = 100;

const STORAGE_KEYS: Record<SurfaceOpacityRegion, string> = {
  sidebar: "t3code:sidebar-surface-opacity",
  main: "t3code:main-surface-opacity",
};

const REGIONS: ReadonlyArray<SurfaceOpacityRegion> = ["sidebar", "main"];

function clampOpacity(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  return Math.min(MAX_SURFACE_OPACITY, Math.max(MIN_SURFACE_OPACITY, Math.round(value)));
}

export function useSurfaceOpacitySetting(region: SurfaceOpacityRegion) {
  const [value, setValue] = useLocalStorage(STORAGE_KEYS[region], null, SurfaceOpacitySchema);
  return [clampOpacity(value), setValue] as const;
}

function applySurfaceOpacity(root: HTMLElement, region: SurfaceOpacityRegion): void {
  const value = clampOpacity(
    readLocalStorageValue(STORAGE_KEYS[region], null, SurfaceOpacitySchema),
  );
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
  const root = document.documentElement;
  for (const region of REGIONS) {
    applySurfaceOpacity(root, region);
    subscribeLocalStorageKey(STORAGE_KEYS[region], () => applySurfaceOpacity(root, region));
  }
}
