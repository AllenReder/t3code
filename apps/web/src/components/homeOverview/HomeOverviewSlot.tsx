import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { LayoutGridIcon } from "lucide-react";
import { useState } from "react";

import { lazyPanel } from "../../lib/lazyPanel";
import { Button } from "../ui/button";
import { setHomeOverviewFocused } from "./homeOverviewPreferences";

const HomeOverview = lazyPanel(() => import("./HomeOverview"));

/** What sits below the new-thread composer: the cards, or in focus mode the way back to them. */
export function HomeOverviewSlot(props: {
  readonly focused: boolean;
  readonly projectRef: ScopedProjectRef | null;
}) {
  const gt = useGT();
  // Each toggle removes the button that was pressed, so its counterpart takes the focus over.
  const [toggled, setToggled] = useState(false);
  const setFocused = (focused: boolean) => {
    setToggled(true);
    setHomeOverviewFocused(focused);
  };
  if (!props.focused) {
    return (
      <HomeOverview
        projectRef={props.projectRef}
        takesFocus={toggled}
        onHide={() => setFocused(true)}
      />
    );
  }
  return (
    <div className="text-center">
      <Button size="xs" variant="ghost-muted" autoFocus={toggled} onClick={() => setFocused(false)}>
        <LayoutGridIcon />
        {gt`Show overview`}
      </Button>
    </div>
  );
}
