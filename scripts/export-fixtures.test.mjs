// @vitest-environment node
// T-54: the fixed export files, read by the standard CSV rules (RFC 4180), hold exactly
// the cells of expected.json, with either separator. A Rust test keeps the files equal
// to what the app exports; scripts/check-excel-export.ps1 opens them in Excel.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const fixture = (name) =>
  readFileSync(new URL(`../src-tauri/src/export/fixtures/${name}`, import.meta.url), "utf8");

function parse(text, separator) {
  const rows = [[]];
  // One cell and what ends it: the separator or the end of a row.
  const cell = new RegExp(`("(?:[^"]|"")*"|[^"\\r\\n${separator}]*)(${separator}|\\r\\n)`, "y");
  while (cell.lastIndex < text.length) {
    const at = cell.lastIndex;
    const found = cell.exec(text);
    if (!found) throw new Error(`not a CSV cell at character ${at}`);
    const [, raw, end] = found;
    rows.at(-1).push(raw.startsWith('"') ? raw.slice(1, -1).replaceAll('""', '"') : raw);
    if (end === "\r\n" && cell.lastIndex < text.length) rows.push([]);
  }
  return rows;
}

const expected = JSON.parse(fixture("expected.json"));

describe("fixed export files (PRD Section 9, export compatibility)", () => {
  for (const kind of ["decisions", "extraction"]) {
    for (const [name, separator] of [["semicolon", ";"], ["comma", ","]]) {
      it(`${kind}-${name}.csv has a byte order mark and the expected cells`, () => {
        const text = fixture(`${kind}-${name}.csv`);
        expect(text.startsWith("﻿")).toBe(true);
        expect(parse(text.slice(1), separator)).toEqual(expected[kind]);
      });
    }
  }
});
