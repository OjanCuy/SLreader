// The highlight categories of the open library, edited in Settings (FR-08.6, T-62).
// Part of the settings store, which shares its "Saved" toast, "Try again", and saving
// before an export with it.
//
// A library has 1 to 8 categories, each with a name and a palette color; no two have
// the same name or color. A name is saved shortly after typing stops, a color at once.
// A name another category has is not saved: the old one stays saved and the field
// says why. A change that cannot be saved stays on screen with "Try again".
//
// Deleting a category moves its highlights to another one first, in one transaction in
// the database, so no highlight is ever lost.

import {
  addHighlightCategory,
  countHighlightCategoryUses,
  deleteHighlightCategory,
  listHighlightCategories,
  reorderHighlightCategories,
  updateHighlightCategory,
  type LibraryError,
  type PaletteColor,
} from "../lib/api";
import { showToast } from "../lib/components/toasts.svelte";
import { GENERIC_ERROR, SAVE_ERROR } from "../lib/libraryTexts";
import { PALETTE, sameName } from "./settingsTexts";

/** Typed text is saved this long after the last key press, and when its field is left. */
export const CATEGORY_SAVE_DELAY_MS = 600;

/** A library has at most this many categories, one per palette color. */
export const MAX_CATEGORIES = PALETTE.length;

export interface CategoryRow {
  /** Stable for the list on screen, also before the row is saved. */
  key: number;
  /** Null until the row is saved for the first time. */
  id: string | null;
  label: string;
  color: PaletteColor;
  /** What is saved. */
  stored: { label: string; color: PaletteColor } | null;
  /** The user has left the name field, so that an empty name may be reported. */
  touched: boolean;
  /** The database refused the name as another category's; cleared by typing. */
  refused: boolean;
}

export type CategoryStore = ReturnType<typeof createCategoryStore>;

export function createCategoryStore(session: () => number, showSaved: () => void) {
  let status = $state<"idle" | "loading" | "ready" | "error">("idle");
  const rows = $state<CategoryRow[]>([]);
  /** A change could not be saved. */
  let failed = $state(false);

  let keys = 0;
  let disposed = false;
  /** The end of the chain of saves. */
  let queue: Promise<void> = Promise.resolve();
  const failures = new Map<string, () => Promise<boolean>>();
  /** Saves waiting for the typing to stop. */
  const waiting = new Map<string, { timer: ReturnType<typeof setTimeout>; run: () => void }>();

  async function load(): Promise<void> {
    if (status === "loading" || status === "ready") return;
    status = "loading";
    try {
      const saved = (await listHighlightCategories(session())) ?? [];
      rows.splice(0, rows.length, ...saved.map(({ id, label, color }) => savedRow(id, label, color)));
      status = "ready";
    } catch (failure) {
      console.error("The highlight categories could not be read", failure);
      status = "error";
    }
  }

  function savedRow(id: string, label: string, color: PaletteColor): CategoryRow {
    return { key: ++keys, id, label, color, stored: { label, color }, touched: false, refused: false };
  }

  /** Another row on screen has this row's name, and this row is the one being changed. */
  function duplicate(row: CategoryRow): boolean {
    if (row.refused) return true;
    const label = row.label.trim();
    if (label === "" || (row.stored !== null && row.stored.label === label)) return false;
    return rows.some((other) => other !== row && sameName(other.label, label));
  }

  /** Colors another row on screen has. */
  function takenColors(row?: CategoryRow): Set<PaletteColor> {
    return new Set(rows.filter((other) => other !== row).map((other) => other.color));
  }

  /** Runs `write` after the saves before it. It resolves to false when there was nothing to save. */
  function enqueue(name: string, write: () => Promise<boolean>): void {
    queue = queue.then(async () => {
      try {
        const wrote = await write();
        failures.delete(name);
        if (wrote) {
          showSaved();
          // A name kept back because another row had it may be free now.
          for (const other of rows) {
            if (other.id !== null && changed(other) && !waiting.has(`row-${other.key}`)) saveRow(other);
          }
        }
      } catch {
        failures.set(name, write);
        // The library was left: its banner is gone, so say it here.
        if (disposed) showToast(SAVE_ERROR, "error");
      }
      failed = failures.size > 0;
    });
  }

  function changed(row: CategoryRow): boolean {
    return row.stored === null || row.stored.label !== row.label.trim() || row.stored.color !== row.color;
  }

  function saveSoon(name: string, run: () => void) {
    clearTimeout(waiting.get(name)?.timer);
    const now = () => {
      clearTimeout(waiting.get(name)?.timer);
      waiting.delete(name);
      run();
    };
    waiting.set(name, { timer: setTimeout(now, CATEGORY_SAVE_DELAY_MS), run: now });
  }

  /** Saves everything that is still waiting; resolves when all saves are done. */
  function flush(): Promise<void> {
    for (const { run } of [...waiting.values()]) run();
    return queue;
  }

  /** Saves a row once it has a name no other category has; otherwise the old one stays. */
  function saveRow(row: CategoryRow): void {
    enqueue(`row-${row.key}`, async () => {
      if (!rows.includes(row)) return false;
      const label = row.label.trim();
      const color = row.color;
      if (label === "" || duplicate(row) || !changed(row)) return false;
      try {
        if (row.id === null) {
          row.id = (await addHighlightCategory(session(), label, color)).id;
          // It was added at the end; a row below it may have been saved first.
          const after = rows.slice(rows.indexOf(row) + 1);
          if (after.some((other) => other.id !== null)) saveOrder();
        } else {
          await updateHighlightCategory(session(), row.id, label, color);
        }
      } catch (failure) {
        if ((failure as Partial<LibraryError> | null)?.code !== "duplicate_name") throw failure;
        row.refused = true;
        return false;
      }
      row.stored = { label, color };
      return true;
    });
  }

  function rename(row: CategoryRow, label: string): void {
    row.label = label;
    row.refused = false;
    saveSoon(`row-${row.key}`, () => saveRow(row));
  }

  /** Only colors no other row has are offered. Saved at once, with a name typed so far. */
  function recolor(row: CategoryRow, color: PaletteColor): void {
    if (takenColors(row).has(color)) return;
    row.color = color;
    // A name still waiting is saved with it.
    clearTimeout(waiting.get(`row-${row.key}`)?.timer);
    waiting.delete(`row-${row.key}`);
    saveRow(row);
  }

  /** The name field was left. */
  function leave(row: CategoryRow): void {
    row.touched = true;
    waiting.get(`row-${row.key}`)?.run();
  }

  /** A new row with the first free color, or null when the library has 8 categories. */
  function add(): CategoryRow | null {
    if (rows.length >= MAX_CATEGORIES) return null;
    const taken = takenColors();
    const color = PALETTE.find((each) => !taken.has(each))!;
    rows.push({ key: ++keys, id: null, label: "", color, stored: null, touched: false, refused: false });
    // The proxy kept in the state, not the plain object pushed into it.
    return rows[rows.length - 1]!;
  }

  /** Moves a row to another position on screen. `saveOrder` saves it. */
  function move(row: CategoryRow, to: number): boolean {
    const from = rows.indexOf(row);
    const target = Math.max(0, Math.min(rows.length - 1, to));
    if (from < 0 || from === target) return false;
    rows.splice(from, 1);
    rows.splice(target, 0, row);
    return true;
  }

  function saveOrder(): void {
    enqueue("order", async () => {
      const ids = rows.flatMap((row) => (row.id === null ? [] : [row.id]));
      await reorderHighlightCategories(session(), ids);
      return true;
    });
  }

  /** The last saved category cannot be deleted. A row never saved always can. */
  function canDelete(row: CategoryRow): boolean {
    return row.id === null || rows.filter((other) => other.id !== null).length > 1;
  }

  function drop(row: CategoryRow) {
    clearTimeout(waiting.get(`row-${row.key}`)?.timer);
    waiting.delete(`row-${row.key}`);
    failures.delete(`row-${row.key}`);
    failed = failures.size > 0;
    const at = rows.indexOf(row);
    if (at >= 0) rows.splice(at, 1);
  }

  /**
   * The user asked to delete a row. A row that was never saved is removed at once and
   * resolves to null. Otherwise resolves to how many highlights have the category, for
   * the confirmation; nothing is deleted yet. Rejects when that cannot be read.
   */
  async function askToRemove(row: CategoryRow): Promise<number | null> {
    waiting.get(`row-${row.key}`)?.run();
    await queue;
    if (row.id === null) {
      drop(row);
      return null;
    }
    return countHighlightCategoryUses(session(), row.id);
  }

  /** The categories the highlights of `row` can be moved to: the other saved ones. */
  function moveTargets(row: CategoryRow): { id: string; label: string }[] {
    return rows.flatMap((other) =>
      other === row || other.id === null ? [] : [{ id: other.id, label: other.stored?.label ?? other.label }],
    );
  }

  /**
   * Deletes a saved row after moving its highlights to `moveTo`. Only call it after the
   * user has confirmed. Resolves to false when it could not be deleted; then nothing changed.
   */
  async function remove(row: CategoryRow, moveTo: string | null): Promise<boolean> {
    let deleted = false;
    const done = queue.then(async () => {
      if (row.id === null) return;
      try {
        await deleteHighlightCategory(session(), row.id, moveTo);
        drop(row);
        deleted = true;
        showSaved();
      } catch (failure) {
        console.error("The highlight category could not be deleted", failure);
        showToast(GENERIC_ERROR, "error");
      }
    });
    queue = done;
    await done;
    return deleted;
  }

  /** "Try again": saves everything that could not be saved. */
  function retry(): Promise<void> {
    for (const [name, write] of [...failures]) enqueue(name, write);
    return queue;
  }

  /** The library is being left. */
  function dispose(): void {
    disposed = true;
    flush();
  }

  return {
    get status() {
      return status;
    },
    rows,
    get failed() {
      return failed;
    },
    load,
    duplicate,
    takenColors,
    rename,
    recolor,
    leave,
    add,
    move,
    saveOrder,
    canDelete,
    askToRemove,
    moveTargets,
    remove,
    flush,
    retry,
    dispose,
  };
}
