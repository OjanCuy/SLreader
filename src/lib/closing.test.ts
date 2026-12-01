import { afterEach, describe, expect, it, vi } from "vitest";
import { addCloseSaver, saveBeforeClose } from "./closing";

const removers: (() => void)[] = [];
const add = (saver: () => Promise<boolean>) => removers.push(addCloseSaver(saver));

afterEach(() => {
  removers.splice(0).forEach((remove) => remove());
  vi.useRealTimers();
});

describe("saving before the window closes (T-55)", () => {
  it("is done at once with nothing to save", async () => {
    expect(await saveBeforeClose()).toBe(true);
  });

  it("runs every saver and is true only when all saved", async () => {
    const first = vi.fn(async () => true);
    add(first);
    add(async () => true);
    expect(await saveBeforeClose()).toBe(true);
    expect(first).toHaveBeenCalledOnce();
    add(async () => false);
    expect(await saveBeforeClose()).toBe(false);
  });

  it("counts a saver that throws as not saved", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    add(async () => {
      throw new Error("disk full");
    });
    expect(await saveBeforeClose()).toBe(false);
  });

  it("counts a save that takes too long as not saved", async () => {
    vi.useFakeTimers();
    add(() => new Promise(() => {}));
    const result = saveBeforeClose(3000);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await result).toBe(false);
  });

  it("forgets a removed saver", async () => {
    const remove = addCloseSaver(async () => false);
    remove();
    expect(await saveBeforeClose()).toBe(true);
  });
});
