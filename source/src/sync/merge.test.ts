import { describe, expect, it } from "vitest";
import { emptyData, Sheet } from "../store";
import { markAllDirty, mergeGlobals, mergeSheets, sheetRowsToPush, SheetRow } from "./merge";

const sheet = (id: string, text: string, updated: number, deleted?: boolean): Sheet => ({
  id,
  text,
  created: 1,
  updated,
  ...(deleted ? { deleted } : {}),
});
const row = (id: string, text: string, updated: number, deleted = false): SheetRow => ({
  id,
  text,
  created: 1,
  updated,
  deleted,
});

describe("mergeSheets", () => {
  it("adds sheets from other devices and skips tombstones it never had", () => {
    const local: Sheet[] = [];
    const r = mergeSheets(local, [row("a", "1 + 1", 10), row("b", "", 10, true)], new Set());
    expect(local.map((s) => s.id)).toEqual(["a"]);
    expect(r.changed).toEqual(["a"]);
  });

  it("newest edit wins, and keeps the existing object", () => {
    const a = sheet("a", "old", 10);
    const local = [a];
    mergeSheets(local, [row("a", "new", 20)], new Set());
    expect(local[0]).toBe(a);
    expect(a.text).toBe("new");
    expect(a.updated).toBe(20);
  });

  it("keeps a newer local edit and asks to push it if it isn't queued", () => {
    const local = [sheet("a", "mine", 30)];
    const r = mergeSheets(local, [row("a", "theirs", 20)], new Set());
    expect(local[0].text).toBe("mine");
    expect(r.needPush).toEqual(["a"]);
    expect(mergeSheets(local, [row("a", "theirs", 20)], new Set(["a"])).needPush).toEqual([]);
  });

  it("on a tie the server wins unless we have an unpushed edit", () => {
    const local = [sheet("a", "mine", 20)];
    mergeSheets(local, [row("a", "server", 20)], new Set(["a"]));
    expect(local[0].text).toBe("mine");
    mergeSheets(local, [row("a", "server", 20)], new Set());
    expect(local[0].text).toBe("server");
  });

  it("applies deletes and undeletes", () => {
    const local = [sheet("a", "x", 10)];
    const r = mergeSheets(local, [row("a", "", 20, true)], new Set());
    expect(local[0].deleted).toBe(true);
    expect(r.changed).toEqual(["a"]);
    mergeSheets(local, [row("a", "back", 30)], new Set());
    expect(local[0].deleted).toBeUndefined();
  });

  it("reports no change when the row is our own echo", () => {
    const local = [sheet("a", "same", 20)];
    expect(mergeSheets(local, [row("a", "same", 20)], new Set()).changed).toEqual([]);
  });

  it("accepts bigint columns that arrive as strings", () => {
    const local: Sheet[] = [];
    mergeSheets(local, [{ ...row("a", "x", 0), updated: "25" as unknown as number }], new Set());
    expect(local[0].updated).toBe(25);
  });
});

describe("mergeGlobals", () => {
  it("a fresh device takes the server's Variables instead of overwriting them", () => {
    const data = emptyData();
    expect(mergeGlobals(data, { text: "gst = 15%\nfreight = 45", updated: 5 })).toBe(true);
    expect(data.globals.text).toContain("freight");
  });

  it("pushes local Variables when the server has none, unless they're the starter text", () => {
    const fresh = emptyData();
    mergeGlobals(fresh, null);
    expect(fresh.sync.globalsDirty).toBe(false);
    const edited = emptyData();
    edited.globals = { text: "gst = 10%", updated: 50 };
    mergeGlobals(edited, null);
    expect(edited.sync.globalsDirty).toBe(true);
  });

  it("keeps a newer local edit", () => {
    const data = emptyData();
    data.globals = { text: "mine", updated: 50 };
    data.sync.globalsDirty = true;
    expect(mergeGlobals(data, { text: "theirs", updated: 40 })).toBe(false);
    expect(data.globals.text).toBe("mine");
  });
});

describe("push helpers", () => {
  it("first sign-in queues every real sheet and edited Variables", () => {
    const data = emptyData();
    data.sheets = [sheet("a", "1+1", 1), sheet("b", "  ", 1), sheet("c", "", 1, true)];
    data.globals.updated = 9;
    markAllDirty(data, "user-1");
    expect(data.sync).toEqual({ userId: "user-1", lastRev: 0, dirtySheets: ["a", "c"], globalsDirty: true });
    expect(sheetRowsToPush(data).map((r) => [r.id, r.deleted])).toEqual([
      ["a", false],
      ["c", true],
    ]);
  });

  it("skips dirty ids that no longer exist", () => {
    const data = emptyData();
    data.sync.dirtySheets = ["gone"];
    expect(sheetRowsToPush(data)).toEqual([]);
  });
});
