import type { MessageId } from "@t3tools/contracts/baseSchemas";
import { type RefCallback, useState } from "react";

const DURATION_MS = 320;
/** When the bubble reaches its own width; its text overshoots a little and settles after that. */
const SHRUNK_AT = 0.62;
const SHRINK_EASING = "cubic-bezier(0.32, 0.08, 0.24, 1)";

/** The last message sent from this chat. `rowRef` moves it out of the composer as its row mounts. */
export interface SentMessage {
  readonly threadKey: string;
  readonly messageId: MessageId;
  readonly rowRef: RefCallback<HTMLElement>;
}

export function useMessageSendTransition(
  composerOverlay: HTMLElement | null,
  activeThreadKey: string | null,
) {
  const [sentMessage, setSentMessage] = useState<SentMessage | null>(null);
  // A send that finishes after its thread was left must not play when that thread opens again.
  if (sentMessage !== null && sentMessage.threadKey !== activeThreadKey) setSentMessage(null);

  /** Call before the draft clears: that shrinks the composer, and the row mounts only later. */
  const captureMessageSend = (threadKey: string, messageId: MessageId) => {
    const view = composerOverlay?.ownerDocument.defaultView;
    const composer = composerOverlay?.querySelector("[data-chat-composer-main-surface]");
    if (!view || !composer || view.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let origin: DOMRect | null = composer.getBoundingClientRect();
    const rowRef = (row: HTMLElement | null) => {
      if (row === null || origin === null) return;
      // The list can mount the same message again while scrolling; it leaves the composer once.
      const from = origin;
      origin = null;
      playMessageSend(row, from);
    };
    setSentMessage({ threadKey, messageId, rowRef });
  };

  return { sentMessage, captureMessageSend };
}

function playMessageSend(row: HTMLElement, from: DOMRect) {
  // The list clips each item to its own box, so the item itself has to move.
  const item = row.parentElement;
  const bubble = row.querySelector<HTMLElement>("[data-user-message-bubble]");
  const body = bubble?.querySelector("[data-user-message-body]");
  if (!item || !bubble || !body) return;
  const view = row.ownerDocument.defaultView ?? window;
  const to = bubble.getBoundingClientRect();
  // Sent from far up the thread, the row mounts off screen and the list scrolls to it instead.
  if (to.top < 0 || to.top > view.innerHeight) return;

  const extraWidth = from.width - to.width;
  const overshoot = Math.min(5, extraWidth * 0.012);

  // Transforms only, so a busy main thread cannot stall it. index.css draws the two pseudo-elements.
  bubble.dataset.messageSending = "";
  const shrink = { duration: DURATION_MS * SHRUNK_AT, easing: SHRINK_EASING };
  bubble.animate(
    { transform: [`translateX(${-extraWidth}px)`, "translateX(0)"] },
    { ...shrink, pseudoElement: "::before" },
  );
  bubble.animate(
    {
      transform: [
        `translateX(${-extraWidth / 2}px) scaleX(${extraWidth})`,
        "translateX(0) scaleX(0)",
      ],
    },
    { ...shrink, pseudoElement: "::after" },
  );
  body.animate(
    [
      { transform: `translateX(${-extraWidth}px)`, easing: SHRINK_EASING },
      { transform: `translateX(${overshoot}px)`, offset: SHRUNK_AT, easing: "ease-out" },
      { transform: "translateX(0)" },
    ],
    DURATION_MS,
  );
  // A steer mounts behind the composer and the list then scrolls it clear, so it still has to rise.
  const rise = Math.max(from.top - to.top, to.height);
  const flight = item.animate(
    [
      { transform: `translate(${from.right - to.right}px, ${rise}px)`, zIndex: 1 },
      { transform: "translate(0, 0)", zIndex: 1 },
    ],
    { duration: DURATION_MS, easing: "cubic-bezier(0.22, 0.64, 0.26, 1)" },
  );
  const settle = () => {
    delete bubble.dataset.messageSending;
  };
  flight.onfinish = settle;
  flight.oncancel = settle;
}
