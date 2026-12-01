// The keyboard map of S-02 (Brief Section 10, T-40). The reader's own keys (search,
// page, zoom, highlight categories) are handled in `reader/`; Esc is handled by what
// it closes. "Ask the library" and the Chat tab get their keys with those features.

import type { Decision } from "../lib/api";

export type Shortcut =
  | { kind: "upload" }
  | { kind: "toggle-list" }
  /** The previous (-1) or next (1) paper. */
  | { kind: "paper"; step: -1 | 1 }
  /** The user's own decision (FR-04.1), like a click on DecisionControl. */
  | { kind: "decide"; decision: Decision }
  | { kind: "tab"; tab: "decision" | "highlights" }
  | { kind: "settings" }
  | { kind: "region"; backwards: boolean };

const DECISION_KEYS: Record<string, Decision> = { i: "include", e: "exclude", u: "undecided" };

/** Where a letter is text, or picks an item. Radios and buttons are not. */
const TYPING = [
  "input:not([type=radio]):not([type=checkbox]):not([type=button])",
  "textarea",
  "select",
  "[contenteditable]:not([contenteditable=false])",
].join(", ");

/** A menu, list, or popover that is open, wherever the focus is. */
const OPEN_CHOICE = '[role="menu"], [role="listbox"], [data-popover]';

const inside = (target: EventTarget | null, selector: string) =>
  target instanceof Element && target.closest(selector) !== null;

/**
 * What a key press asks for, or null. Nothing while a dialog is open. A decision key
 * counts only as a single, plain press that cannot be meant as anything else.
 */
export function readShortcut(event: KeyboardEvent): Shortcut | null {
  if (event.defaultPrevented || event.isComposing || event.metaKey) return null;
  if (document.querySelector("dialog[open]")) return null;
  const { ctrlKey: ctrl, altKey: alt, shiftKey: shift } = event;
  const key = event.key.toLowerCase();

  if (key === "f6") return ctrl || alt ? null : { kind: "region", backwards: shift };

  if (ctrl) {
    // Ctrl with Alt is AltGr on many keyboards.
    if (alt || shift || event.repeat) return null;
    if (key === "u") return { kind: "upload" };
    if (key === "b") return { kind: "toggle-list" };
    if (key === ",") return { kind: "settings" };
    return null;
  }

  if (alt) {
    if (shift) return null;
    if (key === "1") return { kind: "tab", tab: "decision" };
    if (key === "2") return { kind: "tab", tab: "highlights" };
    if (key !== "arrowup" && key !== "arrowdown") return null;
    // Alt+Down opens a list of choices.
    if (inside(event.target, 'select, [role="combobox"], [role="menu"]')) return null;
    return { kind: "paper", step: key === "arrowup" ? -1 : 1 };
  }

  const decision = Object.hasOwn(DECISION_KEYS, key) ? DECISION_KEYS[key] : undefined;
  if (!decision || shift || event.repeat) return null;
  if (inside(event.target, TYPING) || document.querySelector(OPEN_CHOICE)) return null;
  return { kind: "decide", decision };
}

const FOCUSABLE =
  'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex="-1"])';

/** A region of the screen, and what in it gets the focus first. */
export interface Region {
  element: Element | null | undefined;
  /** Preferred over the first control, e.g. the open paper in the list. */
  first?: string;
}

/**
 * F6: moves the focus to the next region that has something to focus, or the previous
 * one with `backwards`. From outside every region it starts at the first (or last).
 */
export function focusRegion(regions: Region[], backwards: boolean): void {
  const targets = regions.flatMap(({ element, first }) => {
    if (!element || element.closest("[hidden], [inert]")) return [];
    const target =
      (first ? element.querySelector<HTMLElement>(first) : null) ??
      element.querySelector<HTMLElement>(FOCUSABLE);
    return target ? [{ element, target }] : [];
  });
  if (targets.length === 0) return;
  const at = targets.findIndex(({ element }) => element.contains(document.activeElement));
  const step = backwards ? -1 : 1;
  const next = at < 0 ? (backwards ? targets.length - 1 : 0) : (at + step + targets.length) % targets.length;
  targets[next]!.target.focus();
}
