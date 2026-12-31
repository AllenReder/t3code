import { cloneSidebarRow } from "../Sidebar.motion";

// Only copy rows in the viewport. The live list is about to change scope and scroll to the top.
function departingPage(viewport: HTMLElement, content: HTMLElement) {
  const bounds = viewport.getBoundingClientRect();
  // The filter chip changes the top of the viewport. The bottom stays fixed.
  const page = document.createElement("div");
  page.className = "pointer-events-none absolute inset-x-0 bottom-0 overflow-clip";
  page.style.height = `${bounds.height}px`;
  page.inert = true;
  page.setAttribute("aria-hidden", "true");

  const copy = (row: Element) => {
    if (!(row instanceof HTMLElement) || row.inert) return;
    const rect = row.getBoundingClientRect();
    if (rect.top >= bounds.bottom || rect.bottom <= bounds.top || !rect.height) return;
    page.append(
      cloneSidebarRow(row, {
        left: rect.left - bounds.left,
        top: rect.top - bounds.top,
        width: rect.width,
        height: rect.height,
      }),
    );
  };
  for (const block of content.querySelectorAll(":scope > [data-sidebar=group] > *")) {
    if (!(block instanceof HTMLUListElement)) {
      copy(block);
      continue;
    }
    const rows = block.children;
    let first = 0;
    let last = rows.length;
    while (first < last) {
      const mid = (first + last) >>> 1;
      if (rows[mid]!.getBoundingClientRect().bottom <= bounds.top) first = mid + 1;
      else last = mid;
    }
    for (let i = first; i < rows.length; i++) {
      const row = rows[i]!;
      if (row.getBoundingClientRect().top >= bounds.bottom) break;
      copy(row);
    }
  }
  viewport.parentElement!.append(page);
  return page;
}

const translate = (x: number) => `translateX(${x}px)`;

// Critically damped spring with the finger's release velocity, in pixels per millisecond.
// Both pages follow the same curve, one viewport width apart.
function settle(
  viewport: HTMLElement,
  offset: number,
  velocity: number,
  outgoing?: { page: HTMLElement; shift: number },
) {
  const duration = 350;
  const steps = Math.round((duration * 60) / 1000);
  const omega = 0.027;
  const frames = Array.from({ length: steps + 1 }, (_, i) => {
    const t = (i * duration) / steps;
    return i === steps ? 0 : (offset + (velocity + omega * offset) * t) * Math.exp(-omega * t);
  });
  const enter = viewport.animate(
    frames.map((x) => ({ transform: translate(x) })),
    duration,
  );
  if (outgoing) {
    outgoing.page.animate(
      frames.map((x) => ({ transform: translate(x - outgoing.shift) })),
      { duration, fill: "forwards" },
    );
    const remove = () => {
      outgoing.page.remove();
      enter.onfinish = enter.oncancel = null;
    };
    enter.onfinish = enter.oncancel = remove;
  }
  return enter;
}

export function createProfileSlide(content: HTMLElement, step: (direction: number) => void) {
  const viewport = content.closest<HTMLElement>("[data-slot=scroll-area-viewport]")!;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let animation: Animation | undefined;
  let width = 0;
  let offset = 0;
  let origin = 0;
  let velocity = 0;
  let last: { distance: number; time: number } | undefined;

  function cancel() {
    animation?.cancel();
    animation = undefined;
    viewport.style.removeProperty("transform");
    last = undefined;
  }

  return {
    cancel,
    enter(direction: number) {
      cancel();
      if (reduced.matches) return;
      animation = viewport.animate(
        [
          { transform: `translateX(${direction * 20}%)`, opacity: 0.45 },
          { transform: "none", opacity: 1 },
        ],
        { duration: 180, easing: "ease-out" },
      );
    },
    move(distance: number, time: number) {
      if (!last) {
        width = viewport.clientWidth;
        origin =
          animation?.playState === "running"
            ? new DOMMatrixReadOnly(getComputedStyle(viewport).transform).m41
            : 0;
        cancel();
        velocity = 0;
      } else {
        const dt = time - last.time;
        if (dt > 0) {
          // Smooth across different trackpad refresh rates, but let reversal stop a flick immediately.
          const speed = (distance - last.distance) / dt;
          velocity =
            speed * velocity < 0 ? speed : velocity + (speed - velocity) * (1 - Math.exp(-dt / 18));
        }
      }
      last = { distance, time };
      offset = Math.max(-width, Math.min(width, origin - distance));
      if (!reduced.matches) viewport.style.transform = translate(offset);
      const travel = Math.abs(distance);
      const speed = velocity * Math.sign(distance);
      return travel >= Math.min(144, width * 0.55) || (travel >= 48 && speed >= 0.95);
    },
    end(distance: number) {
      if (!last) return;
      const travel = Math.abs(distance);
      const speed = Math.max(-3, Math.min(3, velocity));
      const direction = Math.sign(distance);
      const threshold = Math.min(96, Math.max(56, width * 0.3));
      // Project another 70 ms of travel so a short flick can cross the threshold.
      const change = travel >= 28 && travel + direction * speed * 70 >= threshold;
      const shift = change ? direction * width : 0;
      const outgoing =
        change && !reduced.matches ? { page: departingPage(viewport, content), shift } : undefined;
      cancel();
      if (change) step(direction);
      if (!reduced.matches && offset + shift !== 0) {
        animation = settle(viewport, offset + shift, distance ? -speed : 0, outgoing);
      } else {
        outgoing?.page.remove();
      }
    },
  };
}
