function moves(menu: HTMLElement) {
  return (
    typeof menu.animate === "function" &&
    !menu.ownerDocument.defaultView?.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

const exitingByLevel = new Map<string, HTMLElement>();

export function growMenu(
  menu: HTMLElement,
  surface: HTMLElement,
  content: HTMLElement,
  origin: { x: number; y: number },
  fromScale: number,
) {
  // Replacing a submenu should not stack multiple fading surfaces under the new one.
  exitingByLevel.get(menu.dataset.level!)?.remove();
  if (!moves(menu)) return;
  menu.style.transformOrigin = `${origin.x}px ${origin.y}px`;
  // Scaling the buttons can leave keyboard focus on a different action under a stationary pointer.
  surface.style.transformOrigin = "inherit";
  surface.animate(
    [
      { transform: `scale(${fromScale})`, opacity: 0.55 },
      { transform: "none", opacity: 1 },
    ],
    { duration: 190, easing: "cubic-bezier(0.16, 1, 0.3, 1.18)" },
  );
  content.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 75, easing: "ease-out" });
}

export function shrinkMenu(menu: HTMLElement) {
  if (!moves(menu)) {
    menu.remove();
    return;
  }

  const level = menu.dataset.level!;
  exitingByLevel.set(level, menu);
  for (const animation of menu.getAnimations({ subtree: true })) animation.pause();
  menu.inert = true;
  menu.style.pointerEvents = "none";
  delete menu.dataset.contextMenu;
  const shrink = menu.animate(
    [
      { transform: "none", opacity: 1 },
      { transform: "scale(0.68)", opacity: 0 },
    ],
    { duration: 110, easing: "ease-out", fill: "forwards" },
  );
  const remove = () => {
    if (exitingByLevel.get(level) === menu) exitingByLevel.delete(level);
    menu.remove();
  };
  shrink.finished.then(remove, remove);
}
