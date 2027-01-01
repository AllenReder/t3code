/**
 * Marks `<html>` while the app sidebar or the main chat is mounted, for the macOS vibrancy rules in
 * index.css. They cannot use `:has()`: Chromium then treats `<html>` as depending on every DOM
 * change, and with Tailwind's `group-has-*` rules each one restyles the whole page.
 */
const SIDEBAR_ATTRIBUTE = "data-sidebar-shown";
const MAIN_CHAT_ATTRIBUTE = "data-main-chat-shown";

/** A pop-out mirrors the root's attributes but shows neither surface. */
export const isWindowSurfaceAttribute = (name: string): boolean =>
  name === SIDEBAR_ATTRIBUTE || name === MAIN_CHAT_ATTRIBUTE;

const surfaceRef = (attribute: string) => {
  let mounted = 0;
  return (element: HTMLElement | null) => {
    if (!element) return;
    mounted += 1;
    document.documentElement.setAttribute(attribute, "");
    return () => {
      mounted -= 1;
      if (mounted === 0) document.documentElement.removeAttribute(attribute);
    };
  };
};

export const sidebarSurfaceRef = surfaceRef(SIDEBAR_ATTRIBUTE);
export const mainChatSurfaceRef = surfaceRef(MAIN_CHAT_ATTRIBUTE);
