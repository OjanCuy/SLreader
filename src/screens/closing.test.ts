// @vitest-environment jsdom
// T-55 (PRD Section 9, "Kehilangan data"): what is typed is saved before the window
// closes and before another library is opened.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App.svelte";
import * as api from "../lib/api";
import type { LibrarySummary } from "../lib/api";
import { dismissToast, toasts } from "../lib/components/toasts.svelte";

vi.mock("../lib/api");
const mocked = vi.mocked(api);

const library = (id: number, name: string): LibrarySummary => ({
  id,
  folderPath: `C:\\reviews\\${name.toLowerCase()}`,
  name,
  paperCount: 1,
  lastOpenedAt: null,
  problem: null,
  cloudSynced: false,
  session: null,
});

/** What the app does when the window is asked to close. */
let requestClose: () => void = () => {};
/** The calls in the order they were made. */
let order: string[] = [];

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});

beforeEach(() => {
  vi.resetAllMocks();
  order = [];
  mocked.listLibraries.mockResolvedValue([library(1, "Alpha"), library(2, "Beta")]);
  mocked.openLibrary.mockImplementation(async (id) => {
    order.push(`open ${id}`);
    return { ...library(id, id === 1 ? "Alpha" : "Beta"), session: id };
  });
  mocked.listPapers.mockImplementation(async (session) => [
    {
      id: `p${session}`,
      fileName: `paper-${session}.pdf`,
      title: "",
      fileMissing: false,
      textStatus: "text_ready",
      decision: "undecided",
      reasonCode: null,
      refNo: null,
      year: null,
      lastPage: 1,
      highlightCount: 0,
      extracting: false,
    },
  ]);
  mocked.readPaperPdf.mockReturnValue(new Promise(() => {}));
  mocked.onFileDrag.mockResolvedValue(() => {});
  mocked.onPaperTextChanged.mockResolvedValue(() => {});
  mocked.getScreening.mockResolvedValue({ decision: "undecided", exclusionReasonId: null, assessmentNote: "" });
  mocked.getMetadata.mockResolvedValue({
    metadata: { refNo: null, title: "", year: null, sourceDatabase: "", doi: "" },
    sameRefNo: [],
  });
  mocked.setAssessmentNote.mockImplementation(async (session, _id, note) => void order.push(`note ${session} ${note}`));
  mocked.onCloseRequested.mockImplementation(async (handler) => {
    requestClose = handler;
    return () => {};
  });
  mocked.closeWindow.mockImplementation(async () => void order.push("close"));
  mocked.keepWindowOpen.mockImplementation(async () => void order.push("keep open"));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  [...toasts].forEach((toast) => dismissToast(toast.id));
});

/** Opens Alpha and types a note, without leaving the field. */
async function typeNote(note: string) {
  render(App);
  await fireEvent.click(await screen.findByRole("button", { name: /^Alpha/ }));
  await fireEvent.click(await screen.findByRole("button", { name: "Undecided, paper-1.pdf" }));
  await fireEvent.input(await screen.findByLabelText("Assessment notes"), { target: { value: note } });
}

const question = () => screen.queryByRole("dialog", { name: "Close without saving?" });

describe("closing the window (T-55)", () => {
  it("saves a note still being typed, then closes", async () => {
    await typeNote("last words");
    requestClose();
    await vi.waitFor(() => expect(order).toEqual(["open 1", "note 1 last words", "close"]));
    expect(question()).toBeNull();
  });

  it("closes at once on the Libraries screen", async () => {
    render(App);
    await screen.findByRole("button", { name: /^Alpha/ });
    requestClose();
    await vi.waitFor(() => expect(order).toEqual(["close"]));
  });

  it("asks before closing when a change could not be saved, and keeps it on screen", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocked.setAssessmentNote.mockRejectedValue({ code: "other", detail: "disk full" });
    await typeNote("kept");
    requestClose();

    const dialog = await screen.findByRole("dialog", { name: "Close without saving?" });
    expect(dialog.textContent).toContain(
      "Couldn't save: the disk is full or the folder is read-only. Changes that weren't saved will be lost.",
    );
    expect(order).toEqual(["open 1", "keep open"]);
    // Focus starts on the safe button.
    expect(document.activeElement?.textContent).toContain("Keep open");

    await fireEvent.click(within(dialog).getByRole("button", { name: "Keep open" }));
    await tick();
    expect(question()).toBeNull();
    expect(mocked.closeWindow).not.toHaveBeenCalled();
    expect((screen.getByLabelText("Assessment notes") as HTMLTextAreaElement).value).toBe("kept");
  });

  it("closes after Close anyway", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocked.setAssessmentNote.mockRejectedValue({ code: "other", detail: "disk full" });
    await typeNote("lost");
    requestClose();
    const dialog = await screen.findByRole("dialog", { name: "Close without saving?" });
    await fireEvent.click(within(dialog).getByRole("button", { name: "Close anyway" }));
    await vi.waitFor(() => expect(order).toEqual(["open 1", "keep open", "close"]));
  });

  it("keeps the question when asked to close again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocked.setAssessmentNote.mockRejectedValue({ code: "other", detail: "disk full" });
    await typeNote("x");
    requestClose();
    await screen.findByRole("dialog", { name: "Close without saving?" });
    requestClose();
    await vi.waitFor(() => expect(order).toEqual(["open 1", "keep open", "keep open"]));
    expect(question()).not.toBeNull();
    expect(mocked.closeWindow).not.toHaveBeenCalled();
  });
});

describe("switching libraries (T-55)", () => {
  it("saves a note still being typed to its own library before opening another", async () => {
    await typeNote("for alpha");
    // Clicks in the test do not move focus, so the note field is never left.
    const switcher = screen.getByRole("button", { name: "Alpha" });
    await fireEvent.click(switcher);
    await tick();
    const beta = await within(screen.getByRole("menu")).findByRole("menuitemradio", { name: "Beta" });
    await fireEvent.click(beta);
    await vi.waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Beta"));
    expect(order).toEqual(["open 1", "note 1 for alpha", "open 2"]);
  });
});
