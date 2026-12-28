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

let ready = false;
let lastRead: string | null = null;
export const storageReady = () => ready;

function warning(message: string) {
  const el = document.getElementById("save-warning")!;
  el.hidden = !message;
  el.textContent = message;
}

export async function load(): Promise<Data> {
  try {
    const raw = inTauri ? await invoke<string | null>("load_data", { name: FILE }) : localStorage.getItem(FILE);
    if (!inTauri) lastRead = raw;
    if (raw === null) {
      ready = true;
      return emptyData();
    }
    const parsed = JSON.parse(raw) as Partial<Data>;
    if (parsed.version !== 1 || !Array.isArray(parsed.sheets) ||
        parsed.sheets.some(s => typeof s?.text !== "string" || typeof s.id !== "string") ||
        (parsed.globals && typeof parsed.globals.text !== "string") ||
        (parsed.sync?.dirtySheets !== undefined && !Array.isArray(parsed.sync.dirtySheets))) {
      throw new Error("Unrecognised sheet format");
    }
    if (inTauri) await invoke("backup_data");
    ready = true;
    const base = emptyData();
    return {
      ...base,
      ...parsed,
      globals: { ...base.globals, ...parsed.globals },
      settings: { ...base.settings, ...parsed.settings },
      sync: { ...base.sync, ...parsed.sync },
    };
  } catch (e) {
    ready = false;
    warning("Saved sheets could not be read. Saving is paused. Copy new work before closing.");
    console.error("Failed to load data", e);
    return emptyData();
  }
}

let timer: number | undefined;
let pending: Data | undefined;
// Prevent a delayed native write from racing a newer save on hide or quit.
let nativeWrite: Promise<boolean> = Promise.resolve(true);

/** Debounced save; `flush` forces it out (e.g. when the window hides). */
export function save(data: Data, flush = false) {
  if (!ready) return Promise.resolve(false);
  pending = data;
  clearTimeout(timer);
  if (flush) return write();
  else timer = window.setTimeout(write, 500);
}

function write() {
  const data = pending;
  pending = undefined;
  if (!data) return nativeWrite;
  if (!inTauri) return persist(data);
  nativeWrite = nativeWrite.then(() => persist(data));
  return nativeWrite;
}

async function persist(data: Data) {
  // Drop empty sheets and cap history (oldest first). Tombstones and anything
  // not yet synced are always kept.
  const dirty = new Set(data.sync.dirtySheets);
  const live = data.sheets.filter((s) => !s.deleted && s.text.trim());
  const keep = new Set(live.sort((a, b) => b.updated - a.updated).slice(0, MAX_SHEETS).map((s) => s.id));
  const out: Data = { ...data, sheets: data.sheets.filter((s) => keep.has(s.id) || s.deleted || dirty.has(s.id)) };
  const json = JSON.stringify(out, null, 1);
  try {
    if (inTauri) await invoke("save_data", { name: FILE, contents: json });
    else {
      // A stale tab must never replace a newer sheet on hide or unload.
      if (localStorage.getItem(FILE) !== lastRead) {
        warning("Sheets changed in another tab. Copy new work before reloading this tab.");
        return false;
      }
      if (json !== lastRead) localStorage.setItem(FILE, json);
      lastRead = json;
    }
    warning("");
    return true;
  } catch (e) {
    warning("Could not save changes. Copy this sheet before closing and check available storage.");
    console.error("Failed to save data", e);
    return false;
  }
}
