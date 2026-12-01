// @vitest-environment jsdom
// The keyboard map of S-02 (Brief Section 10, T-40).
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../lib/api";
import { dismissToast, toasts } from "../lib/components/toasts.svelte";
import { focusRegion, readShortcut } from "./shortcuts";
import Workspace from "./Workspace.svelte";

vi.mock("../lib/api");
const mocked = vi.mocked(api);

/** What a key press on `target` asks for. */
function read(key: string, more: KeyboardEventInit = {}, target: Element = document.body) {
  let shortcut = null as ReturnType<typeof readShortcut>;
  const listen = (event: Event) => (shortcut = readShortcut(event as KeyboardEvent));
  window.addEventListener("keydown", listen);
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }));
  window.removeEventListener("keydown", listen);
  return shortcut;
}

function add(html: string): HTMLElement {
  document.body.insertAdjacentHTML("beforeend", html);
  return document.body.lastElementChild as HTMLElement;
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  [...toasts].forEach((toast) => dismissToast(toast.id));
});

describe("reading a key press", () => {
  it("knows the keys of the map", () => {
    expect(read("u", { ctrlKey: true })).toEqual({ kind: "upload" });
    expect(read("b", { ctrlKey: true })).toEqual({ kind: "toggle-list" });
    expect(read(",", { ctrlKey: true })).toEqual({ kind: "settings" });
    expect(read("ArrowUp", { altKey: true })).toEqual({ kind: "paper", step: -1 });
    expect(read("ArrowDown", { altKey: true })).toEqual({ kind: "paper", step: 1 });
    expect(read("1", { altKey: true })).toEqual({ kind: "tab", tab: "decision" });
    expect(read("2", { altKey: true })).toEqual({ kind: "tab", tab: "highlights" });
    expect(read("F6")).toEqual({ kind: "region", backwards: false });
    expect(read("F6", { shiftKey: true })).toEqual({ kind: "region", backwards: true });
    expect(read("i")).toEqual({ kind: "decide", decision: "include" });
    expect(read("E")).toEqual({ kind: "decide", decision: "exclude" });
    expect(read("u")).toEqual({ kind: "decide", decision: "undecided" });
    // Not built yet, or not ours.
    expect(read("3", { altKey: true })).toBeNull();
    expect(read("x")).toBeNull();
    expect(read("constructor")).toBeNull();
  });

  it("takes no decision from a key that may mean something else", () => {
    for (const more of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }, { shiftKey: true }, { repeat: true }]) {
      expect(read("i", more)?.kind, JSON.stringify(more)).not.toBe("decide");
    }
    expect(read("u", { ctrlKey: true, altKey: true })).toBeNull();
    expect(read("u", { ctrlKey: true, repeat: true })).toBeNull();
  });

  it("takes no decision while the user types or picks", () => {
    const fields = [
      add("<input />"),
      add('<input type="text" />'),
      add('<input type="search" />'),
      add("<textarea></textarea>"),
      add("<select><option>a</option></select>"),
      add('<div contenteditable="true"></div>'),
    ];
    for (const field of fields) expect(read("e", {}, field), field.outerHTML).toBeNull();
    // A radio or a button is no text field.
    expect(read("e", {}, add('<input type="radio" />'))).toEqual({ kind: "decide", decision: "exclude" });
    expect(read("e", {}, add("<button>b</button>"))).toEqual({ kind: "decide", decision: "exclude" });
  });

  it.each(['<div role="menu"></div>', '<ul role="listbox"></ul>', "<div data-popover></div>"])(
    "takes no decision while %s is open",
    (open) => {
      add(open);
      expect(read("e")).toBeNull();
    },
  );

  it("does nothing behind a dialog", () => {
    add("<dialog open></dialog>");
    for (const [key, more] of [["e", {}], ["u", { ctrlKey: true }], ["F6", {}]] as const) {
      expect(read(key, more)).toBeNull();
    }
  });

  it("leaves Alt+Down to a list of choices", () => {
    expect(read("ArrowDown", { altKey: true }, add("<select></select>"))).toBeNull();
    expect(read("ArrowDown", { altKey: true }, add('<input role="combobox" />'))).toBeNull();
    expect(read("ArrowDown", { altKey: true }, add("<textarea></textarea>"))).not.toBeNull();
  });
});

describe("F6", () => {
  it("moves through the regions in both directions, skipping hidden and empty ones", () => {
    const top = add("<header><button>top</button></header>");
    const hidden = add("<nav hidden><button>list</button></nav>");
    const empty = add("<main>text</main>");
    const side = add('<aside><button>first</button><button aria-selected="true">tab</button></aside>');
    const regions = [
      { element: top },
      { element: hidden },
      { element: empty },
      { element: side, first: '[aria-selected="true"]' },
    ];
    const focused = () => document.activeElement?.textContent;
    for (const expected of ["top", "tab", "top"]) {
      focusRegion(regions, false);
      expect(focused()).toBe(expected);
    }
    focusRegion(regions, true);
    expect(focused()).toBe("tab");
  });
});

// ---- On the workspace ----

const paper = (id: string): api.PaperListItem => ({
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
});

describe("the keys on the workspace", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    mocked.listLibraries.mockResolvedValue([]);
    mocked.listPapers.mockResolvedValue([paper("a"), paper("b")]);
    mocked.readPaperPdf.mockReturnValue(new Promise(() => {}));
    mocked.onFileDrag.mockResolvedValue(() => {});
    mocked.onPaperTextChanged.mockResolvedValue(() => {});
    mocked.listHighlights.mockResolvedValue([]);
    mocked.listHighlightCategories.mockResolvedValue([]);
    mocked.listExtractionTags.mockResolvedValue([]);
    mocked.listExclusionReasons.mockResolvedValue([]);
    mocked.listCriteria.mockResolvedValue([]);
    mocked.getResearchQuestions.mockResolvedValue("");
    mocked.getScreening.mockResolvedValue({ decision: "undecided", exclusionReasonId: null, assessmentNote: "" });
    mocked.setDecision.mockResolvedValue();
    mocked.getMetadata.mockResolvedValue({
      metadata: { refNo: null, title: "", year: null, sourceDatabase: "", doi: "" },
      sameRefNo: [],
    });
    mocked.pickPdfs.mockResolvedValue([]);
    mocked.getLeftHidden.mockResolvedValue(false);
    mocked.setLeftHidden.mockResolvedValue();
  });

  async function show(readOnly = false) {
    render(Workspace, {
      library: {
        id: 1,
        folderPath: "C:\\r",
        name: "Review",
        paperCount: 2,
        lastOpenedAt: null,
        problem: readOnly ? "newer_version" : null,
        cloudSynced: false,
        session: 7,
      },
      onswitch: vi.fn(),
      onshowall: vi.fn(),
    });
    await screen.findByRole("button", { name: "Undecided, a.pdf" });
  }

  const press = (key: string, more: KeyboardEventInit = {}, target: Element | Window = window) =>
    fireEvent.keyDown(target, { key, ...more });
  const open = () => document.querySelector('[aria-current="true"]')?.getAttribute("aria-label");
  const radio = (name: string) => screen.getByRole("radio", { name }) as HTMLInputElement;
  const openFirst = async () => {
    await press("ArrowDown", { altKey: true });
    await vi.waitFor(() => expect(radio("Undecided").checked).toBe(true));
  };

  it("moves between papers with Alt and the arrows, stopping at the ends", async () => {
    await show();
    await press("ArrowDown", { altKey: true });
    expect(open()).toBe("Undecided, a.pdf");
    await press("ArrowDown", { altKey: true });
    await press("ArrowDown", { altKey: true });
    expect(open()).toBe("Undecided, b.pdf");
    await press("ArrowUp", { altKey: true });
    expect(open()).toBe("Undecided, a.pdf");
    expect(mocked.setDecision).not.toHaveBeenCalled();
  });

  it("saves the user's decision key for the open paper and shows the Decision tab", async () => {
    await show();
    // No paper open: nothing to decide.
    await press("i");
    await openFirst();
    await press("2", { altKey: true });
    expect(screen.getByRole("tab", { name: "Highlights" }).getAttribute("aria-selected")).toBe("true");
    expect(mocked.setDecision).not.toHaveBeenCalled();

    await press("e");
    expect(screen.getByRole("tab", { name: "Decision" }).getAttribute("aria-selected")).toBe("true");
    expect(radio("Exclude").checked).toBe(true);
    await vi.waitFor(() => expect(mocked.setDecision).toHaveBeenCalledExactlyOnceWith(7, "a", "exclude"));
    // The same decision again writes nothing.
    await press("e");
    expect(mocked.setDecision).toHaveBeenCalledOnce();
  });

  it("writes no decision from typing in a note, a held key, or behind Settings and menus", async () => {
    await show();
    await openFirst();
    await press("e", {}, screen.getByLabelText("Assessment notes"));
    await press("e", { repeat: true });
    await fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await press("e");
    await fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await press(",", { ctrlKey: true });
    await screen.findByRole("button", { name: "Back to reader" });
    await press("e");
    await press("ArrowDown", { altKey: true });
    expect(mocked.setDecision).not.toHaveBeenCalled();
  });

  it("neither decides nor uploads in a read-only library", async () => {
    await show(true);
    await openFirst();
    await press("i");
    await press("u", { ctrlKey: true });
    expect(mocked.setDecision).not.toHaveBeenCalled();
    expect(mocked.pickPdfs).not.toHaveBeenCalled();
  });

  it("uploads with Ctrl+U, keeping the web view from its own use of the key", async () => {
    await show();
    expect(await press("u", { ctrlKey: true })).toBe(false);
    expect(mocked.pickPdfs).toHaveBeenCalledOnce();
  });

  it("hides and shows the list with Ctrl+B, moving the focus out of it", async () => {
    await show();
    screen.getByRole("button", { name: "Undecided, a.pdf" }).focus();
    await press("b", { ctrlKey: true });
    expect(screen.queryByRole("navigation", { name: "Papers" })).toBeNull();
    expect(mocked.setLeftHidden).toHaveBeenLastCalledWith(true);
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Show paper list" })),
    );
    await press("b", { ctrlKey: true });
    expect(screen.getByRole("navigation", { name: "Papers" })).toBeTruthy();
  });

  it("goes from region to region with F6", async () => {
    await show();
    await openFirst();
    await press("F6");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Hide paper list" }));
    await press("F6");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Undecided, a.pdf");
    // The PDF is still loading, so the reader has nothing to focus yet.
    await press("F6");
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Decision" }));
    await press("F6", { shiftKey: true });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Undecided, a.pdf");
  });
});
