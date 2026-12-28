import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyData, load, save, storageReady } from "./store";

describe("local history protection", () => {
  let text: string | null;
  const warning = { hidden: true, textContent: "" };
  beforeEach(() => {
    vi.stubGlobal("localStorage", { getItem: () => text, setItem: (_: string, value: string) => { text = value; } });
    vi.stubGlobal("document", { getElementById: () => warning });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each(["", "{", "{}", '{"version":2,"sheets":[]}', '{"version":1,"sheets":[null]}'])("preserves unreadable data %s", async raw => {
    text = raw;
    const data = await load();
    expect(storageReady()).toBe(false);
    expect(await save(data, true)).toBe(false);
    expect(warning.hidden).toBe(false);
    expect(text).toBe(raw);
  });

  it("saves new work but preserves a later change from a different tab", async () => {
    text = null;
    const data = await load();
    expect(await save(data, true)).toBe(true);
    expect(JSON.parse(text!)).toEqual(emptyData());
    const other = JSON.stringify({...data, settings: {reopenMinutes: 35}});
    text = other;
    expect(await save(data, true)).toBe(false);
    expect(text).toBe(other);
    expect(warning.textContent).toContain("another tab");
  });
});
