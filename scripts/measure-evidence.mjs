// Success metric "Keputusan didukung bukti" (PRD Section 9, T-53): of all papers
// with a final decision (Include or Exclude), the share that has at least one
// highlight or an assessment note.
//
//   node scripts/measure-evidence.mjs <library folder> [more folders...]
//
// Reads each library database read-only and prints counts only: no titles, notes,
// or other paper content. Nothing is sent anywhere (FR-09.6).

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

/** PRAGMA application_id of a library database (src-tauri/src/db/library.rs). */
export const LIBRARY_APPLICATION_ID = 0x534c524c;

/** The counts of one library database. */
export function countEvidence(db) {
  const rows = db
    .prepare(
      `SELECT assessment_note AS note,
              EXISTS (SELECT 1 FROM highlight WHERE highlight.paper_id = paper.id) AS highlighted
         FROM paper
        WHERE decision IN ('include', 'exclude')`,
    )
    .all();
  const papers = db.prepare("SELECT count(*) AS n FROM paper").get().n;
  // A note of only spaces and line breaks is not a note.
  const supported = rows.filter((row) => row.highlighted === 1 || row.note.trim() !== "").length;
  return { papers, decided: rows.length, supported };
}

/** The share as text. Without a final decision there is nothing to divide by. */
export function share({ decided, supported }) {
  if (decided === 0) return "cannot be measured yet (no paper has a final decision)";
  return `${((supported / decided) * 100).toFixed(1)}% (${supported} of ${decided})`;
}

export function readLibrary(folder) {
  const file = join(folder, "library.sqlite");
  if (!existsSync(file)) throw new Error("no library.sqlite in this folder");
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    if (db.prepare("PRAGMA application_id").get().application_id !== LIBRARY_APPLICATION_ID) {
      throw new Error("library.sqlite is not an SLReader library");
    }
    return countEvidence(db);
  } finally {
    db.close();
  }
}

function main(folders) {
  if (folders.length === 0) {
    console.error("Usage: node scripts/measure-evidence.mjs <library folder> [more folders...]");
    process.exitCode = 1;
    return;
  }
  const total = { decided: 0, supported: 0 };
  for (const folder of folders.map((f) => resolve(f))) {
    try {
      const counts = readLibrary(folder);
      total.decided += counts.decided;
      total.supported += counts.supported;
      console.log(`${folder}\n  papers: ${counts.papers}\n  supported by evidence: ${share(counts)}`);
    } catch (failure) {
      console.error(`${folder}\n  not read: ${failure.message}`);
      process.exitCode = 1;
    }
  }
  if (folders.length > 1) console.log(`All libraries read: ${share(total)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
