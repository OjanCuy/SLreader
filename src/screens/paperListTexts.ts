// The texts of the paper list and the details bar (Brief Section 7, approved in T-38).

import type { Decision, PaperListItem } from "../lib/api";

export const NO_TEXT = "No selectable text";
export const HIDE_LIST = "Hide paper list";
export const SHOW_LIST = "Show paper list";
export const DETAILS = "Details ↓";
export const BACK_TO_PDF = "↑ Back to PDF";

export const DECISION_LABELS: Record<Decision, string> = {
  include: "Include",
  exclude: "Exclude",
  undecided: "Undecided",
};

/** A decision as read aloud, also when the user has just chosen it. */
export const SPOKEN: Record<Decision, string> = {
  include: "Included",
  exclude: "Excluded",
  undecided: "Undecided",
};

export const highlightsText = (count: number) => `${count} ${count === 1 ? "highlight" : "highlights"}`;

/** The title, or the file name of a paper without one. */
export const paperName = (paper: PaperListItem) => paper.title || (paper.fileName ?? "");

/** The line above the title, e.g. "#46 · 2021 · p. 3 · 3 highlights"; empty parts are left out. */
export function paperDetails(paper: PaperListItem): string {
  return [
    paper.refNo === null ? "" : `#${paper.refNo}`,
    paper.year === null ? "" : `${paper.year}`,
    `p. ${paper.lastPage}`,
    paper.highlightCount === 0 ? "" : highlightsText(paper.highlightCount),
  ]
    .filter((part) => part !== "")
    .join(" · ");
}

/** A row as read aloud, e.g. "Reference 46, 2021, Excluded, E3, Tilapia ponds, 3 highlights". */
export function paperLabel(paper: PaperListItem): string {
  return [
    paper.refNo === null ? "" : `Reference ${paper.refNo}`,
    paper.year === null ? "" : `${paper.year}`,
    SPOKEN[paper.decision],
    paper.reasonCode ?? "",
    paperName(paper),
    paper.highlightCount === 0 ? "" : highlightsText(paper.highlightCount),
  ]
    .filter((part) => part !== "")
    .join(", ");
}
