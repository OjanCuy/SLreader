// @vitest-environment jsdom
// S-02 layout (Brief Section 6 and 9, T-38).
import { cleanup, fireEvent, render, screen, within } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../lib/api";
import { paperDetails, paperLabel } from "./paperListTexts";
import Workspace from "./Workspace.svelte";

vi.mock("../lib/api");
const mocked = vi.mocked(api);

function paper(id: string, more: Partial<api.PaperListItem> = {}): api.PaperListItem {
  return {
    id,
    fileName: `${id}.pdf`,
    title: "",
    fileMissing: false,
    textStatus: "text_ready",
    extracting: false,
    decision: "undecided",
    reasonCode: null,
    refNo: null,
    year: null,
    lastPage: 1,
    highlightCount: 0,
    ...more,
  };
}

/** The window: narrow below 1100 px, and what tells the screen when that changes. */
let narrow = false;
const listeners = new Set<() => void>();

function resize(to: "narrow" | "wide") {
  narrow = to === "narrow";
  listeners.forEach((listener) => listener());
}

beforeEach(() => {
  vi.resetAllMocks();
  narrow = false;
  listeners.clear();
  window.matchMedia = ((query: string) => ({
    get matches() {
      return query === "(max-width: 1099.98px)" && narrow;
    },
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  })) as unknown as typeof window.matchMedia;
  mocked.listLibraries.mockResolvedValue([]);
  mocked.listPapers.mockResolvedValue([
    paper("a", { decision: "exclude", reasonCode: "E7", refNo: 46, year: 2021, highlightCount: 3 }),
    paper("b"),
  ]);
  mocked.readPaperPdf.mockReturnValue(new Promise(() => {}));
  mocked.onFileDrag.mockResolvedValue(() => {});
  mocked.onPaperTextChanged.mockResolvedValue(() => {});
  mocked.listHighlights.mockResolvedValue([]);
  mocked.listHighlightCategories.mockResolvedValue([]);
  mocked.listExtractionTags.mockResolvedValue([]);
  mocked.listExclusionReasons.mockResolvedValue([{ id: "r7", code: "E7", label: "Review" }]);
  mocked.getScreening.mockResolvedValue({ decision: "exclude", exclusionReasonId: "r7", assessmentNote: "" });
  mocked.setDecision.mockResolvedValue();
  mocked.getMetadata.mockResolvedValue({
    metadata: { refNo: 46, title: "", year: 2021, sourceDatabase: "", doi: "" },
    sameRefNo: [],
  });
  mocked.getSummary.mockResolvedValue({
    papers: 8,
    include: 2,
    exclude: 3,
    undecided: 3,
    noReason: 2,
    reasons: [{ id: "r7", code: "E7", label: "Review", count: 1 }],
  });
  mocked.getLeftHidden.mockResolvedValue(false);
  mocked.setLeftHidden.mockResolvedValue();
});

afterEach(cleanup);

function show() {
  return render(Workspace, {
    library: {
      id: 1,
      folderPath: "C:\\reviews\\aqua",
      name: "Aquaculture",
      paperCount: 2,
      lastOpenedAt: null,
      problem: null,
      cloudSynced: false,
      session: 7,
    },
    onswitch: vi.fn(),
    onshowall: vi.fn(),
  });
}

const ROW_A = "Reference 46, 2021, Excluded, E7, a.pdf, 3 highlights";
const row = (name: string) => screen.findByRole("button", { name });
const list = () => screen.queryByRole("navigation", { name: "Papers" });
const button = (name: string) => screen.getByRole("button", { name });
const noButton = (name: string) => expect(screen.queryByRole("button", { name })).toBeNull();

describe("a paper's row (Brief Section 8)", () => {
  it("shows and says what is known, leaving out what is not", () => {
    const full = paper("a", { title: "Tilapia", decision: "include", refNo: 46, year: 2021, lastPage: 3, highlightCount: 1 });
    expect(paperDetails(full)).toBe("#46 · 2021 · p. 3 · 1 highlight");
    expect(paperLabel(full)).toBe("Reference 46, 2021, Included, Tilapia, 1 highlight");
    expect(paperDetails(paper("b"))).toBe("p. 1");
    expect(paperLabel(paper("b"))).toBe("Undecided, b.pdf");
  });

  it("says when a PDF has no text", async () => {
    mocked.listPapers.mockResolvedValue([paper("a", { textStatus: "no_text" })]);
    show();
    await row("Undecided, a.pdf");
    expect(screen.getByText("No selectable text")).toBeTruthy();
  });

  it("reads the list again when a decision is saved", async () => {
    show();
    await fireEvent.click(await row(ROW_A));
    const include = await screen.findByRole("radio", { name: "Include" });
    mocked.listPapers.mockResolvedValue([paper("a", { decision: "include" }), paper("b")]);
    await fireEvent.click(include);
    expect(await row("Included, a.pdf")).toBeTruthy();
  });
});

describe("announcements (Brief Section 10, T-52)", () => {
  const spoken = () => document.querySelector('p[aria-live="polite"]')!.textContent;

  it("reads a decision the user makes, and nothing when a paper is only opened", async () => {
    show();
    await fireEvent.click(await row(ROW_A));
    const include = await screen.findByRole("radio", { name: "Include" });
    expect(spoken()).toBe("");
    await fireEvent.click(include);
    expect(spoken()).toBe("Included");
    await fireEvent.keyDown(window, { key: "u" });
    expect(spoken()).toBe("Undecided");
    await fireEvent.click(await row("Undecided, b.pdf"));
    expect(spoken()).toBe("");
  });
});

describe("the wide layout", () => {
  it("hides and shows the paper list, and remembers it (FR-08.5)", async () => {
    show();
    await row(ROW_A);
    await fireEvent.click(button("Hide paper list"));
    expect(list()).toBeNull();
    expect(mocked.setLeftHidden).toHaveBeenLastCalledWith(true);
    await fireEvent.click(button("Show paper list"));
    expect(list()).toBeTruthy();
    expect(mocked.setLeftHidden).toHaveBeenLastCalledWith(false);
  });

  it("starts with the list hidden when that was remembered", async () => {
    mocked.getLeftHidden.mockResolvedValue(true);
    show();
    await vi.waitFor(() => expect(list()).toBeNull());
    expect(button("Show paper list")).toBeTruthy();
    expect(mocked.setLeftHidden).not.toHaveBeenCalled();
  });

  it("has labelled actions, every count, and no details bar", async () => {
    show();
    await fireEvent.click(await row(ROW_A));
    expect(button("Import references").textContent).toContain("Import references");
    await vi.waitFor(() => expect(screen.getByText("Include", { selector: ".summary span" })).toBeTruthy());
    noButton("Details ↓");
    noButton("↑ Back to PDF");
  });
});

describe("the stacked layout, below 1100 px (Brief Section 9)", () => {
  it("keeps the list in a closed drawer, which closes again after a choice", async () => {
    narrow = true;
    show();
    await vi.waitFor(() => expect(mocked.listPapers).toHaveBeenCalled());
    expect(list()).toBeNull();
    await fireEvent.click(button("Show paper list"));
    await fireEvent.click(await row(ROW_A));
    expect(list()).toBeNull();
    // The drawer is not the remembered setting.
    expect(mocked.setLeftHidden).not.toHaveBeenCalled();
  });

  it("closes the drawer with Esc and returns to its button", async () => {
    narrow = true;
    show();
    await fireEvent.click(button("Show paper list"));
    await fireEvent.keyDown(list()!, { key: "Escape" });
    expect(list()).toBeNull();
    expect(document.activeElement).toBe(button("Show paper list"));
  });

  it("keeps the reader out of reach behind the open drawer (T-52)", async () => {
    narrow = true;
    show();
    await vi.waitFor(() => expect(mocked.listPapers).toHaveBeenCalled());
    // The property: jsdom does not copy it to the attribute.
    const inert = () => Boolean(document.querySelector<HTMLElement>(".frame > .content")!.inert);
    expect(inert()).toBe(false);
    await fireEvent.click(button("Show paper list"));
    expect(inert()).toBe(true);
    await fireEvent.keyDown(list()!, { key: "Escape" });
    expect(inert()).toBe(false);
  });

  it("shows the status in the details bar and moves between it and the tabs", async () => {
    narrow = true;
    show();
    await fireEvent.click(button("Show paper list"));
    await fireEvent.click(await row(ROW_A));
    const details = await screen.findByRole("button", { name: "Details ↓" });
    const bar = details.closest<HTMLElement>(".bar")!;
    await vi.waitFor(() => expect(bar.textContent).toContain("Exclude · E7"));
    await vi.waitFor(() => expect(within(bar).getByText("0 highlights")).toBeTruthy());

    await fireEvent.click(details);
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Decision" }));
    await fireEvent.click(button("↑ Back to PDF"));
    expect(document.activeElement).toBe(details);

    // A new decision shows in the bar at once, without the old reason.
    await fireEvent.click(screen.getByRole("radio", { name: "Include" }));
    expect(bar.textContent).toContain("Include");
    expect(bar.textContent).not.toContain("E7");
  });

  it("scrolls back to the PDF to show a chosen highlight", async () => {
    narrow = true;
    mocked.listHighlights.mockResolvedValue([
      {
        id: "h",
        page: 2,
        categoryId: "c",
        text: "FCR was 1.4",
        rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.02 }],
        note: "",
        extractionTagId: null,
        createdAt: "2026-12-01T00:00:00Z",
      },
    ]);
    show();
    await fireEvent.click(button("Show paper list"));
    await fireEvent.click(await row(ROW_A));
    await fireEvent.click(screen.getByRole("tab", { name: "Highlights" }));
    const scroller = screen.getByRole("main").closest<HTMLElement>(".content")!;
    scroller.scrollTop = 500;
    await fireEvent.click(await screen.findByRole("button", { name: "FCR was 1.4" }));
    expect(scroller.scrollTop).toBe(0);
  });

  it("makes the actions icons and the summary one menu", async () => {
    narrow = true;
    show();
    const summary = await screen.findByRole("button", { name: "8 papers · 2 · 3 · 3" });
    for (const name of ["Upload PDF", "Import references", "Export", "Settings"]) {
      expect(screen.getAllByRole("button", { name })[0]!.getAttribute("title")).toBe(name);
    }
    await fireEvent.click(summary);
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent?.trim())).toEqual([
      "Include 2",
      "Exclude 3",
      "Undecided 3",
      "E7 1",
      "No reason 2",
    ]);
  });

  it("goes back to three panels without opening the PDF again", async () => {
    show();
    await fireEvent.click(await row(ROW_A));
    await vi.waitFor(() => expect(mocked.readPaperPdf).toHaveBeenCalledTimes(1));
    const reader = screen.getByRole("main");
    resize("narrow");
    await screen.findByRole("button", { name: "Details ↓" });
    resize("wide");
    await vi.waitFor(() => noButton("Details ↓"));
    expect(list()).toBeTruthy();
    expect(screen.getByRole("main")).toBe(reader);
    expect(mocked.readPaperPdf).toHaveBeenCalledTimes(1);
  });
});
