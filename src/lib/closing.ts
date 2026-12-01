// Saving what is still waiting before the window closes (PRD Section 9, "Kehilangan
// data"; T-55). Screens that hold unsaved changes add a saver while they are mounted;
// src-tauri/src/closing.rs keeps the window open until the UI answers.

/** Saves what is waiting; true when everything is saved. */
export type CloseSaver = () => Promise<boolean>;

/** After this, a save still running counts as failed. Rust waits 5 seconds. */
export const CLOSE_SAVE_TIMEOUT_MS = 3000;

const savers = new Set<CloseSaver>();

/** Adds a saver; returns the function that removes it again. */
export function addCloseSaver(saver: CloseSaver): () => void {
  savers.add(saver);
  return () => savers.delete(saver);
}

/** Runs every saver; true when all of them saved everything in time. */
export async function saveBeforeClose(timeout = CLOSE_SAVE_TIMEOUT_MS): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const all = Promise.all(
    [...savers].map((saver) =>
      saver().catch((failure) => {
        console.error("Saving before closing failed", failure);
        return false;
      }),
    ),
  ).then((results) => results.every(Boolean));
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), timeout);
  });
  try {
    return await Promise.race([all, late]);
  } finally {
    clearTimeout(timer);
  }
}
