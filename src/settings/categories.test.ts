// @vitest-environment jsdom
// Settings → Highlight categories (FR-08.6, T-62).
import { cleanup, fireEvent, render, screen, within } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../lib/api";
import { dismissToast, toasts } from "../lib/components/toasts.svelte";
import CategoryList from "./CategoryList.svelte";
import { createSettingsStore } from "./settingsStore.svelte";
import { deleteCategoryMessage } from "./settingsTexts";

vi.mock("../lib/api");
const mocked = vi.mocked(api);

const DEFAULTS: api.HighlightCategory[] = [
  { id: "c1", label: "Inclusion", color: "green", sortOrder: 0 },
  { id: "c2", label: "Exclusion", color: "red", sortOrder: 1 },
  { id: "c3", label: "Method", color: "blue", sortOrder: 2 },
  { id: "c4", label: "Result", color: "yellow", sortOrder: 3 },
];

beforeEach(() => {
  vi.resetAllMocks();
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  mocked.listHighlightCategories.mockResolvedValue(DEFAULTS.map((each) => ({ ...each })));
  mocked.addHighlightCategory.mockImplementation(async (_session, label, color) => ({
    id: "new",
    label,
    color,
    sortOrder: 4,
  }));
  mocked.updateHighlightCategory.mockResolvedValue();
  mocked.reorderHighlightCategories.mockResolvedValue();
  mocked.countHighlightCategoryUses.mockResolvedValue(0);
  mocked.deleteHighlightCategory.mockResolvedValue();
});

afterEach(() => {
  cleanup();
  [...toasts].forEach((toast) => dismissToast(toast.id));
});

const messages = () => toasts.map((toast) => toast.message);

async function show(readOnly = false) {
  const store = createSettingsStore(() => 7);
  render(CategoryList, { store: store.categories, readOnly });
  await vi.waitFor(() => expect(store.categories.status).toBe("ready"));
  return store;
}

const rows = () => within(screen.getByRole("list")).queryAllByRole("listitem");
const row = (index: number) => within(rows()[index]!);
const name = (index: number) => row(index).getByRole("textbox", { name: "Name" }) as HTMLInputElement;
const color = (index: number) => row(index).getByRole("combobox", { name: "Color" }) as HTMLSelectElement;

async function type(input: HTMLInputElement, value: string) {
  await fireEvent.input(input, { target: { value } });
  await fireEvent.blur(input);
}

describe("the texts", () => {
  it("says how many highlights are moved", () => {
    expect(deleteCategoryMessage("Method", 0)).toBe("Method will be deleted. This can't be undone.");
    expect(deleteCategoryMessage("Method", 1)).toBe(
      "1 highlight uses Method. They will be moved to the category you choose.",
    );
    expect(deleteCategoryMessage("Method", 5)).toBe(
      "5 highlights use Method. They will be moved to the category you choose.",
    );
  });
});

describe("highlight categories in Settings (FR-08.6)", () => {
  it("shows the categories with their color and name, in order", async () => {
    await show();
    expect(screen.getByText("Up to 8 categories. Order sets keys 1–8 in the highlight popover.")).toBeTruthy();
    expect(rows().map((_, at) => [color(at).value, name(at).value])).toEqual([
      ["green", "Inclusion"],
      ["red", "Exclusion"],
      ["blue", "Method"],
      ["yellow", "Result"],
    ]);
  });

  it("offers only the colors no other category has", async () => {
    await show();
    const offered = [...color(2).options].filter((option) => !option.disabled).map((option) => option.label);
    expect(offered).toEqual(["Blue", "Purple", "Orange", "Pink", "Gray"]);
  });

  it("saves a new color at once, keeping the name", async () => {
    await show();
    await fireEvent.change(color(2), { target: { value: "purple" } });
    await vi.waitFor(() => expect(messages()).toEqual(["Saved"]));
    expect(mocked.updateHighlightCategory).toHaveBeenCalledExactlyOnceWith(7, "c3", "Method", "purple");
  });

  it("adds a row with the first free color, saved once it has a name", async () => {
    await show();
    await fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(color(4).value).toBe("purple");
    expect(document.activeElement).toBe(name(4));
    await fireEvent.blur(name(4));
    expect(row(4).getByText("This field is required.")).toBeTruthy();
    expect(mocked.addHighlightCategory).not.toHaveBeenCalled();

    await type(name(4), " Site ");
    await vi.waitFor(() => expect(mocked.addHighlightCategory).toHaveBeenCalledExactlyOnceWith(7, "Site", "purple"));
  });

  it("stops at 8 categories", async () => {
    await show();
    for (let at = 0; at < 4; at++) await fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(rows()).toHaveLength(8);
    expect(color(7).value).toBe("gray");
    expect((screen.getByRole("button", { name: "Add" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("A library can have up to 8 categories.")).toBeTruthy();
  });

  it("does not save a name another category has, and keeps the old one", async () => {
    await show();
    await type(name(2), " exclusion");
    expect(row(2).getByText("Another category already has this name.")).toBeTruthy();
    // The category that already had the name says nothing.
    expect(row(1).queryByText("Another category already has this name.")).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mocked.updateHighlightCategory).not.toHaveBeenCalled();

    await type(name(2), "Methods");
    await vi.waitFor(() => expect(mocked.updateHighlightCategory).toHaveBeenCalledWith(7, "c3", "Methods", "blue"));
  });

  it("shows the database refusing a repeated name", async () => {
    mocked.updateHighlightCategory.mockRejectedValueOnce({ code: "duplicate_name", detail: "x" });
    const store = await show();
    await type(name(0), "Design");
    await vi.waitFor(() => expect(row(0).getByText("Another category already has this name.")).toBeTruthy());
    expect(store.failed).toBe(false);
  });

  it("keeps a change that could not be saved, for Try again", async () => {
    mocked.updateHighlightCategory.mockRejectedValueOnce({ code: "other", detail: "disk full" });
    const store = await show();
    await type(name(0), "Included");
    await vi.waitFor(() => expect(store.failed).toBe(true));
    expect(name(0).value).toBe("Included");

    await store.retry();
    expect(store.failed).toBe(false);
    expect(mocked.updateHighlightCategory).toHaveBeenCalledTimes(2);
  });

  it("never deletes the last category", async () => {
    mocked.listHighlightCategories.mockResolvedValue([DEFAULTS[0]!]);
    await show();
    const remove = row(0).getByRole("button", { name: "Delete" }) as HTMLButtonElement;
    expect(remove.disabled).toBe(true);
    expect(remove.parentElement?.getAttribute("title")).toBe("A library needs at least one category.");
    await fireEvent.click(remove);
    expect(mocked.countHighlightCategoryUses).not.toHaveBeenCalled();
  });

  it("deletes an unused category after confirming", async () => {
    await show();
    await fireEvent.click(row(2).getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete highlight category?" });
    expect(within(dialog).getByText("Method will be deleted. This can't be undone.")).toBeTruthy();
    expect(within(dialog).queryByRole("combobox")).toBeNull();

    await fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => expect(rows()).toHaveLength(3));
    expect(mocked.deleteHighlightCategory).toHaveBeenCalledExactlyOnceWith(7, "c3", null);
  });

  it("moves the highlights of a category in use to the chosen one", async () => {
    mocked.countHighlightCategoryUses.mockResolvedValue(5);
    await show();
    await fireEvent.click(row(1).getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete highlight category?" });
    expect(
      within(dialog).getByText("5 highlights use Exclusion. They will be moved to the category you choose."),
    ).toBeTruthy();
    const target = within(dialog).getByRole("combobox", { name: "Move highlights to" }) as HTMLSelectElement;
    expect([...target.options].map((option) => option.label)).toEqual(["Inclusion", "Method", "Result"]);
    await fireEvent.change(target, { target: { value: "c4" } });

    await fireEvent.click(within(dialog).getByRole("button", { name: "Move and delete" }));
    await vi.waitFor(() => expect(rows()).toHaveLength(3));
    expect(mocked.deleteHighlightCategory).toHaveBeenCalledExactlyOnceWith(7, "c2", "c4");
  });

  it("keeps the category when it could not be deleted", async () => {
    mocked.deleteHighlightCategory.mockRejectedValue({ code: "other", detail: "locked" });
    await show();
    await fireEvent.click(row(3).getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    await fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => expect(messages()).toEqual(["Something went wrong. Try again."]));
    expect(rows()).toHaveLength(4);
  });

  it("cancelling deletes nothing", async () => {
    await show();
    await fireEvent.click(row(0).getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    await fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(mocked.deleteHighlightCategory).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(4);
  });

  it("saves a new order with the arrow keys", async () => {
    await show();
    const handle = row(3).getByRole("button", { name: "Reorder" });
    await fireEvent.keyDown(handle, { key: "ArrowUp" });
    await vi.waitFor(() =>
      expect(mocked.reorderHighlightCategories).toHaveBeenCalledExactlyOnceWith(7, ["c1", "c2", "c4", "c3"]),
    );
    expect(name(2).value).toBe("Result");
  });

  it("only shows them in a read-only library", async () => {
    await show(true);
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reorder" })).toBeNull();
    expect(name(0).readOnly).toBe(true);
    expect(color(0).disabled).toBe(true);
  });
});
