/** The thumbnail a preview opened from. A recycled row reuses the element for another `src`. */
export interface ImageOrigin {
  readonly image: HTMLImageElement;
  readonly src: string;
}

export function imageOrigin(image: HTMLImageElement | null | undefined): ImageOrigin | undefined {
  return image ? { image, src: image.currentSrc } : undefined;
}

function visibleThumbnail(image: HTMLImageElement, rect: DOMRect, view: Window) {
  if (image.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) === false)
    return false;
  let left = Math.max(rect.left, 0);
  let right = Math.min(rect.right, view.innerWidth);
  let top = Math.max(rect.top, 0);
  let bottom = Math.min(rect.bottom, view.innerHeight);
  for (let parent = image.parentElement; parent; parent = parent.parentElement) {
    const { overflowX, overflowY } = view.getComputedStyle(parent);
    if (overflowX === "visible" && overflowY === "visible") continue;
    const box = parent.getBoundingClientRect();
    if (overflowX !== "visible") {
      const x = box.left + parent.clientLeft;
      left = Math.max(left, x);
      right = Math.min(right, x + parent.clientWidth);
    }
    if (overflowY !== "visible") {
      const y = box.top + parent.clientTop;
      top = Math.max(top, y);
      bottom = Math.min(bottom, y + parent.clientHeight);
    }
  }
  return right > left && bottom > top;
}

function thumbnailFrame(frame: HTMLElement, origin: ImageOrigin | undefined) {
  const view = frame.ownerDocument.defaultView;
  if (!origin) return;
  const { image } = origin;
  if (
    !view ||
    !image.isConnected ||
    image.ownerDocument !== frame.ownerDocument ||
    image.currentSrc !== origin.src ||
    view.matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    return;

  const rect = image.getBoundingClientRect();
  const full = frame.getBoundingClientRect();
  if (!frame.clientWidth || !frame.clientHeight || !visibleThumbnail(image, rect, view)) return;

  const photo = frame.querySelector("img");
  const content = photo?.getBoundingClientRect() ?? full;
  if (!content.width || !content.height) return;
  const style = view.getComputedStyle(image);
  const fit = style.objectFit === "cover" ? Math.max : Math.min;
  // At high zoom the frame shows only a panned slice. Fit the whole photo to
  // the thumbnail, then clip the frame to the part visible in that thumbnail.
  const photoScale = fit(image.clientWidth / content.width, image.clientHeight / content.height);
  const width = Math.min(image.clientWidth, content.width * photoScale);
  const height = Math.min(image.clientHeight, content.height * photoScale);
  // On platforms with classic scrollbars the center of the visible photo is
  // offset from the center used by the frame's transform.
  const gutterX = frame.offsetWidth - frame.clientWidth;
  const gutterY = frame.offsetHeight - frame.clientHeight;
  const dx = frame.clientLeft - gutterX / 2;
  const dy = frame.clientTop - gutterY / 2;
  const scale = Math.max(width / (full.width - gutterX), height / (full.height - gutterY));
  if (!Number.isFinite(scale) || scale <= 0) return;
  const x = rect.left + (rect.width - full.width) / 2 - full.left - dx * scale;
  const y = rect.top + (rect.height - full.height) / 2 - full.top - dy * scale;
  const cropX = Math.max(0, full.width - width / scale) / 2;
  const cropY = Math.max(0, full.height - height / scale) / 2;
  const radius = Number.parseFloat(style.borderTopLeftRadius) || 8;
  return {
    frame: {
      transform: `translate(${x}px, ${y}px) scale(${scale})`,
      clipPath: `inset(${cropY + dy}px ${cropX - dx}px ${cropY - dy}px ${cropX + dx}px round ${radius / scale}px)`,
    },
    photo,
    offsetX: full.left - content.left + (full.width - content.width) / 2 + dx,
    offsetY: full.top - content.top + (full.height - content.height) / 2 + dy,
    photoScale: photoScale / scale,
  };
}

const expanded = { transform: "none", clipPath: "inset(-48px -48px round 8px)" };
const easing = "cubic-bezier(.22,.75,.2,1)";

function openImageFromThumbnail(frame: HTMLElement, origin: ImageOrigin | undefined) {
  const timing = { duration: 290, easing };
  const dialog = frame.closest('[data-slot="media-dialog-popup"]');
  // An image that loads late finds the dialog and its controls already shown.
  const dialogOpening = Boolean(dialog?.getAnimations().length);
  // The photo travels instead of the dialog's own zoom, which would also skew the measurement.
  const still = { scale: 1, opacity: 1 };
  const steadyDialog = dialog?.animate([still, still], timing);
  const start = thumbnailFrame(frame, origin);
  if (!start) {
    steadyDialog?.cancel();
    return;
  }
  if (dialogOpening) {
    for (const control of dialog?.querySelectorAll("[data-preview-control]") ?? []) {
      control.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 155,
        delay: 65,
        fill: "backwards",
      });
    }
  }
  return frame.animate([start.frame, expanded], timing);
}

function closeImageToThumbnail(
  frame: HTMLElement,
  origin: ImageOrigin | undefined,
  opening: Animation | undefined,
) {
  const view = frame.ownerDocument.defaultView;
  if (!view) return;
  const current = view.getComputedStyle(frame);
  const start =
    opening?.playState === "running"
      ? { transform: current.transform, clipPath: current.clipPath }
      : expanded;
  opening?.cancel();
  const target = thumbnailFrame(frame, origin);
  if (!target) return;
  const timing = { duration: 210, easing, fill: "forwards" } as const;
  const viewport = frame.closest('[data-slot="dialog-viewport"]');
  for (const control of viewport?.querySelectorAll("[data-preview-control]") ?? []) {
    control.animate([{ opacity: 0 }], { ...timing, duration: 85 });
  }
  viewport?.parentElement
    ?.querySelector('[data-slot="dialog-backdrop"]')
    ?.animate([{ opacity: 0 }], timing);
  const { photo, offsetX, offsetY, photoScale } = target;
  if (photo && (offsetX || offsetY || photoScale !== 1)) {
    photo.animate(
      [
        { transform: "none" },
        { transform: `translate(${offsetX}px, ${offsetY}px) scale(${photoScale})` },
      ],
      timing,
    );
  }
  return frame.animate([start, target.frame], timing);
}

export function createImagePreviewMotion() {
  let frame: HTMLElement | null = null;
  let opening: Animation | undefined;
  let closing: Animation | undefined;
  return {
    /** Only the image the preview opened with travels; later ones in the gallery just appear. */
    ready(element: HTMLElement, origin: ImageOrigin | undefined) {
      if (!frame) opening = openImageFromThumbnail(element, origin);
      frame = element;
    },
    isClosing: () => Boolean(closing),
    close(origin: ImageOrigin | undefined, finish: () => void) {
      if (closing) return;
      if (frame?.isConnected) closing = closeImageToThumbnail(frame, origin, opening);
      if (!closing) return finish();
      closing.onfinish = closing.oncancel = finish;
    },
    dispose() {
      if (closing) closing.onfinish = closing.oncancel = null;
      closing?.cancel();
      opening?.cancel();
      closing = opening = undefined;
      frame = null;
    },
  };
}
