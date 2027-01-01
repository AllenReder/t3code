import type { PreviewMiniPlayerFrame } from "../preview/previewMiniPlayerLayout";
import { DETAILS_CARD_CLEARANCE } from "./chatCanvasLayout";

export const THREAD_DETAILS_CARD_GAP = 12;
// Docked to the edge, the panel accepts a narrower chat (27.5rem of the 40rem minimum) before
// falling back to a popover. A ratio keeps the threshold scaling with the interface font size.
const DOCKED_MIN_CHAT_WIDTH_RATIO = 27.5 / 40;

export function resolveThreadDetailsCardDensity(
  height: number,
  content: { full: number; compact: number },
) {
  if (content.full === 0 || content.full <= height) return "full";
  if (content.compact === 0 || content.compact <= height) return "compact";
  return "essential";
}

export function resolveThreadDetailsCardLayout({
  container,
  narrowestWidth = container.width,
  width,
  lane,
  frame,
  topInset = 0,
}: {
  container: { width: number; height: number };
  // While a panel animates the container, the card fits only if it fits at both ends.
  narrowestWidth?: number;
  /** The measured --thread-details-panel-width, which scales with the interface font size. */
  width: number;
  lane: { padding: number; minChatWidth: number };
  frame: PreviewMiniPlayerFrame | null;
  topInset?: number;
}) {
  const gap = THREAD_DETAILS_CARD_GAP;
  const x = container.width - width;
  // The transition ends are sampled once, so a resize mid-animation can leave them
  // wider than the container is now.
  const fitWidth = Math.min(narrowestWidth, container.width);
  const minChatWidth = lane.minChatWidth * DOCKED_MIN_CHAT_WIDTH_RATIO;
  if (fitWidth - width - DETAILS_CARD_CLEARANCE - lane.padding < minChatWidth) return null;
  const y = topInset > 0 ? topInset + gap : 0;
  // The docked panel fills its column, so a preview floating into the column ends it above.
  const height =
    frame && frame.x + frame.width > x - gap ? frame.y - y - gap : container.height - y;
  if (height < 160) return null;
  return { x, width, y, height } as const;
}
