import { invoke } from "@tauri-apps/api/core";

/**
 * Everything lives in one JSON document. Records carry ids, timestamps and
 * soft-delete flags so they can be merged with other devices later.
 */
export interface Sheet {
  id: string;
  text: string;
  created: number;
  updated: number;
  deleted?: boolean;
}

export interface Data {
  version: 1;
  sheets: Sheet[];
  globals: { text: string; updated: number };
  settings: { reopenMinutes: number };
  sync: SyncState;
}

/** Per-device sync bookkeeping. `userId` is the account this device last synced with. */
export interface SyncState {
  userId: string | null;
  lastRev: number;
  dirtySheets: string[];
  globalsDirty: boolean;
}

const FILE = "tally";
const MAX_SHEETS = 1000;
const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const DEFAULT_GLOBALS = `# Variables here work in every sheet
gst = 15%
`;

export function emptyData(): Data {
  return {
    version: 1,
    sheets: [],
    // updated 0: the starter Variables never overwrite real ones pulled from another device.
    globals: { text: DEFAULT_GLOBALS, updated: 0 },
    settings: { reopenMinutes: 10 },
    sync: { userId: null, lastRev: 0, dirtySheets: [], globalsDirty: false },
  };
}

export function newSheet(): Sheet {
  const now = Date.now();
  return { id: crypto.randomUUID(), text: "", created: now, updated: now };
}

export async function load(): Promise<Data> {
  try {
    const raw = inTauri ? await invoke<string>("load_data", { name: FILE }) : localStorage.getItem(FILE);
    if (!raw) return emptyData();
    const parsed = JSON.parse(raw) as Partial<Data>;
    const base = emptyData();
    return {
      ...base,
      ...parsed,
      globals: { ...base.globals, ...parsed.globals },
      settings: { ...base.settings, ...parsed.settings },
      sync: { ...base.sync, ...parsed.sync },
    };
  } catch (e) {
    console.error("Failed to load data", e);
    return emptyData();
  }
}

let timer: number | undefined;
let pending: Data | undefined;

/** Debounced save; `flush` forces it out (e.g. when the window hides). */
export function save(data: Data, flush = false) {
  pending = data;
  clearTimeout(timer);
  if (flush) void write();
  else timer = window.setTimeout(write, 500);
}

async function write() {
  const data = pending;
  pending = undefined;
  if (!data) return;
  // Drop empty sheets and cap history (oldest first). Tombstones and anything
  // not yet synced are always kept.
  const dirty = new Set(data.sync.dirtySheets);
  const live = data.sheets.filter((s) => !s.deleted && s.text.trim());
  const keep = new Set(live.sort((a, b) => b.updated - a.updated).slice(0, MAX_SHEETS).map((s) => s.id));
  const out: Data = { ...data, sheets: data.sheets.filter((s) => keep.has(s.id) || s.deleted || dirty.has(s.id)) };
  const json = JSON.stringify(out, null, 1);
  try {
    if (inTauri) await invoke("save_data", { name: FILE, contents: json });
    else localStorage.setItem(FILE, json);
  } catch (e) {
    console.error("Failed to save data", e);
  }
}
