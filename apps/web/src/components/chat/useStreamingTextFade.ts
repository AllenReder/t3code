import { useLayoutEffect, useRef, type RefObject } from "react";

const STEPS = [
  "t3-stream-1",
  "t3-stream-2",
  "t3-stream-3",
  "t3-stream-4",
  "t3-stream-5",
  "t3-stream-6",
];
const STEP_MS = 27;
const TAIL_LENGTH = 512;

// Closing a Markdown delimiter can replace the entire paragraph. Read a bounded
// suffix in display order so a reparse never fades the whole reply again.
function readTail(root: HTMLElement) {
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const parts: { node: Node; end: number }[] = [];
  let text = "";
  let remainingNodes = 128;
  for (
    let node = walker.lastChild();
    node && text.length < TAIL_LENGTH && remainingNodes > 0;
    node = walker.previousNode()
  ) {
    remainingNodes -= 1;
    const ignored = node.parentElement?.closest("button, [aria-hidden=true], svg, style");
    if (ignored && root.contains(ignored)) continue;
    if (!node.parentElement?.closest("pre span[style], a")) {
      parts.push({ node, end: text.length });
    }
    text = (node.nodeValue ?? "").slice(-TAIL_LENGTH) + text;
  }
  return { text, parts };
}

function createTextFade(root: HTMLElement, view: Window & typeof globalThis) {
  const registry = view.CSS.highlights;
  const reduced = view.matchMedia("(prefers-reduced-motion: reduce)");
  let tail = readTail(root);
  let timer = 0;
  // Offsets count back from the end. Only active ranges need remapping on the next commit.
  const pending: { from: number; to: number; start: number }[] = [];
  const painted = new Map<StaticRange, string>();

  const clear = () => {
    for (const [range, name] of painted) {
      const group = registry.get(name);
      group?.delete(range);
      if (group?.size === 0) registry.delete(name);
    }
    painted.clear();
  };
  const stop = () => {
    view.clearTimeout(timer);
    pending.length = 0;
    clear();
  };
  const paint = () => {
    clear();
    const now = view.performance.now();
    while (pending.length && now - pending[0]!.start >= STEPS.length * STEP_MS) pending.shift();
    for (const chunk of pending) {
      const name = STEPS[Math.max(0, Math.floor((now - chunk.start) / STEP_MS))];
      if (!name) continue;
      for (const { node, end } of tail.parts) {
        if (end >= chunk.to) break;
        const length = node.nodeValue?.length ?? 0;
        const startOffset = Math.max(0, length + end - chunk.to);
        const endOffset = Math.min(length, length + end - chunk.from);
        if (startOffset >= endOffset) continue;
        const range = new view.StaticRange({
          startContainer: node,
          startOffset,
          endContainer: node,
          endOffset,
        });
        let group = registry.get(name);
        if (!group) {
          group = new view.Highlight();
          group.priority = -1;
          registry.set(name, group);
        }
        group.add(range);
        painted.set(range, name);
      }
    }
    if (pending.length) timer = view.setTimeout(paint, STEP_MS);
  };

  view.document.addEventListener("visibilitychange", stop);
  reduced.addEventListener("change", stop);
  return {
    append(growth: number) {
      const before = tail.text.slice(-48);
      tail = readTail(root);
      // A modal can hide the timeline for only part of the stream. Keep its baseline current.
      if (
        growth <= 0 ||
        reduced.matches ||
        view.document.hidden ||
        root.closest("[aria-hidden=true]")
      )
        return stop();
      // Markdown drops trailing spaces until another word follows.
      const expected = Math.max(0, tail.text.length - before.length - growth);
      const index = tail.text.startsWith(before, expected)
        ? expected
        : tail.text.lastIndexOf(before);
      if (index < 0) return stop();
      const added = tail.text.length - index - before.length;
      for (const chunk of pending) {
        chunk.from += added;
        chunk.to += added;
      }
      // A burst sweeps across at most four bands. No text is withheld, even in the first frame.
      const now = view.performance.now();
      const size = Math.max(4, Math.ceil(added / 4));
      for (let end = added; end > 0; end -= size) {
        pending.push({
          from: Math.max(0, end - size),
          to: end,
          start: now + 70 * (1 - end / added),
        });
      }
      view.clearTimeout(timer);
      paint();
    },
    dispose() {
      stop();
      view.document.removeEventListener("visibilitychange", stop);
      reduced.removeEventListener("change", stop);
    },
  };
}

export function useStreamingTextFade(
  root: RefObject<HTMLElement | null>,
  id: string | undefined,
  length: number,
) {
  const fade = useRef<ReturnType<typeof createTextFade> | null>(null);
  const previous = useRef({ id, length });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Highlights belong to the mounted reply and its owning window.
  useLayoutEffect(() => {
    const element = root.current;
    const view = element?.ownerDocument.defaultView;
    if (!id || !element || !view?.CSS.highlights || !view.Highlight) return;
    const current = createTextFade(element, view);
    fade.current = current;
    return () => {
      current.dispose();
      fade.current = null;
    };
  }, [id, root]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Paint only appended DOM text before the browser presents the commit.
  useLayoutEffect(() => {
    if (id === previous.current.id && length !== previous.current.length) {
      fade.current?.append(length - previous.current.length);
    }
    previous.current = { id, length };
  }, [id, length]);
}
