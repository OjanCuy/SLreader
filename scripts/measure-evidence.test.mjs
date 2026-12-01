// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { countEvidence, LIBRARY_APPLICATION_ID, readLibrary, share } from "./measure-evidence.mjs";

// The real schema, so a changed column breaks these tests.
const migrations = ["001_initial.sql", "002_highlight_categories.sql"].map((name) =>
  readFileSync(new URL(`../src-tauri/src/db/migrations/library/${name}`, import.meta.url), "utf8"),
);

function library(path = ":memory:") {
  const db = new DatabaseSync(path);
  for (const sql of migrations) db.exec(sql);
  db.exec(`PRAGMA application_id = ${LIBRARY_APPLICATION_ID}`);
  return db;
}

function paper(db, id, decision, note = "") {
  db.prepare("INSERT INTO paper (id, decision, assessment_note) VALUES (?, ?, ?)").run(id, decision, note);
}

function highlight(db, paperId) {
  db.prepare(
    `INSERT INTO highlight (paper_id, highlight_category_id, page, rects, text)
     VALUES (?, (SELECT id FROM highlight_category WHERE color = 'green'), 1, '[]', 'x')`,
  ).run(paperId);
}

describe("evidence-backed decisions (PRD Section 9)", () => {
  it("counts final decisions with a highlight or an assessment note", () => {
    const db = library();
    paper(db, "a", "include");
    highlight(db, "a");
    paper(db, "b", "exclude", "Wrong population");
    paper(db, "c", "include", "Both");
    highlight(db, "c");
    highlight(db, "c");
    paper(db, "d", "exclude");
    paper(db, "e", "include", " \n\t ");
    expect(countEvidence(db)).toEqual({ papers: 5, decided: 5, supported: 3 });
  });

  it("leaves out undecided papers, even with evidence", () => {
    const db = library();
    paper(db, "a", "undecided", "A note");
    highlight(db, "a");
    paper(db, "b", "include");
    expect(countEvidence(db)).toEqual({ papers: 2, decided: 1, supported: 0 });
  });

  it("gives no percentage without a final decision", () => {
    expect(share({ decided: 0, supported: 0 })).toMatch(/cannot be measured/);
    expect(share({ decided: 3, supported: 2 })).toBe("66.7% (2 of 3)");
  });

  it("reads a library folder without changing it, and refuses other databases", () => {
    const folder = mkdtempSync(join(tmpdir(), "slreader-evidence-"));
    try {
      const file = join(folder, "library.sqlite");
      const db = library(file);
      paper(db, "a", "include", "note");
      db.close();
      const before = readFileSync(file);
      expect(readLibrary(folder)).toEqual({ papers: 1, decided: 1, supported: 1 });
      expect(readFileSync(file).equals(before)).toBe(true);

      writeFileSync(file, "");
      expect(() => readLibrary(folder)).toThrow(/not an SLReader library/);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
