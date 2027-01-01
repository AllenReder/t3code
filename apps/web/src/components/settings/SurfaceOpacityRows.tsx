import type { CSSProperties } from "react";
import { useGT } from "gt-react";

import {
  MAX_SURFACE_OPACITY as max,
  MIN_SURFACE_OPACITY as min,
  type SurfaceOpacityRegion,
  useSurfaceOpacitySetting,
} from "../../surfaceOpacity";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

function SurfaceOpacityRow({
  region,
  searchId,
  label,
  description,
  resetLabel,
}: {
  region: SurfaceOpacityRegion;
  searchId: "sidebar-surface-opacity" | "main-surface-opacity";
  label: string;
  description: string;
  resetLabel: string;
}) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const [opacity, setOpacity] = useSurfaceOpacitySetting(region);
  // Following the theme parks the thumb at the solid end; the output names the state.
  const sliderValue = opacity ?? max;
  const ratio = (sliderValue - min) / (max - min);
  const sliderStyle = {
    "--settings-slider-progress": `${ratio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - ratio}rem`,
  } as CSSProperties;
  const inputId = `${searchId}-slider`;

  return (
    <SettingsRow
      {...searchableSetting(searchId)}
      description={description}
      resetAction={
        opacity !== null ? (
          <SettingResetButton ariaLabel={resetLabel} onClick={() => setOpacity(null)} />
        ) : null
      }
      control={
        <div className="flex w-full items-center gap-3 sm:w-52">
          <output
            className="min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
            htmlFor={inputId}
          >
            {opacity === null ? gt({ context: "opacity follows the theme" })`Theme` : `${opacity}%`}
          </output>
          <input
            aria-label={label}
            aria-valuetext={opacity === null ? gt`Follows the theme` : `${opacity}%`}
            className="settings-slider min-w-0 flex-1"
            id={inputId}
            max={max}
            min={min}
            onChange={(event) => {
              const next = Number(event.currentTarget.value);
              if (Number.isInteger(next) && next >= min && next <= max) setOpacity(next);
            }}
            step={5}
            style={sliderStyle}
            type="range"
            value={sliderValue}
          />
        </div>
      }
    />
  );
}

export function SurfaceOpacityRows() {
  const gt = useGT();
  return (
    <>
      <SurfaceOpacityRow
        region="sidebar"
        searchId="sidebar-surface-opacity"
        label={gt`Sidebar opacity`}
        description={gt`Set how much of the desktop shows through the sidebar. Reset to follow the theme.`}
        resetLabel={gt`Reset sidebar opacity to follow the theme`}
      />
      <SurfaceOpacityRow
        region="main"
        searchId="main-surface-opacity"
        label={gt`Main area opacity`}
        description={gt`Set how much of the desktop shows through the conversation and top bar. Reset to follow the theme.`}
        resetLabel={gt`Reset main area opacity to follow the theme`}
      />
    </>
  );
}
