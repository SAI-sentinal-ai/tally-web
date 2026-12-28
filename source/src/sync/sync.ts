import { storageReady } from "../store";
import type { Data } from "../store";
import { currentUser, supabase } from "./client";
import { GlobalsRow, markAllDirty, mergeGlobals, mergeSheets, SheetRow, sheetRowsToPush } from "./merge";

export type SyncState = "off" | "syncing" | "ok" | "offline" | "error";
export interface SyncStatus {
  state: SyncState;
  email?: string;
  message?: string;
  lastSynced?: number;
}

export interface SyncHooks {
  getData(): Data;
  /** Save local data (debounced is fine). */
  persist(): void;
  /** Remote edits were merged in; re-render. */
  onRemoteChange(changedSheetIds: string[], globalsChanged: boolean): void;
  onStatus(status: SyncStatus): void;
}

const PAGE = 500;
const PUSH_CHUNK = 200;
/** Re-read a few revs below the cursor in case a write committed late. Merging is idempotent. */
const OVERLAP = 20;

export function createSync(hooks: SyncHooks) {
  let status: SyncStatus = { state: "off" };
  let running: Promise<void> | null = null;
  let queued = false;
  let timer: number | undefined;

  function setStatus(next: Partial<SyncStatus>) {
    status = { ...status, ...next };
    hooks.onStatus(status);
  }

  async function push(data: Data, userId: string) {
    const db = supabase!;
    const rows = sheetRowsToPush(data);
    const pushed = new Map(rows.map((r) => [r.id, r.updated]));
    for (let i = 0; i < rows.length; i += PUSH_CHUNK) {
      const chunk = rows.slice(i, i + PUSH_CHUNK).map((r) => ({ ...r, user_id: userId }));
      const { error } = await db.from("tally_sheets").upsert(chunk, { onConflict: "id" });
      if (error) throw error;
    }
    // Only clear sheets that weren't edited again while the upload was in flight.
    const byId = new Map(data.sheets.map((s) => [s.id, s]));
    data.sync.dirtySheets = data.sync.dirtySheets.filter((id) => {
      const s = byId.get(id);
      return !!s && pushed.get(id) !== s.updated;
    });

    if (data.sync.globalsDirty) {
      const { text, updated } = data.globals;
      const { error } = await db.from("tally_globals").upsert({ user_id: userId, text, updated }, { onConflict: "user_id" });
      if (error) throw error;
      if (data.globals.updated === updated) data.sync.globalsDirty = false;
    }
  }

  async function pull(data: Data) {
    const db = supabase!;
    const dirty = new Set(data.sync.dirtySheets);
    const changed = new Set<string>();
    let from = Math.max(0, data.sync.lastRev - OVERLAP);
    let maxRev = data.sync.lastRev;
    for (;;) {
      const { data: rows, error } = await db
        .from("tally_sheets")
        .select("id,text,created,updated,deleted,rev")
        .gt("rev", from)
        .order("rev")
        .limit(PAGE);
      if (error) throw error;
      const result = mergeSheets(data.sheets, rows as SheetRow[], dirty);
      result.changed.forEach((id) => changed.add(id));
      for (const id of result.needPush) {
        dirty.add(id);
        data.sync.dirtySheets.push(id);
      }
      if (rows.length) {
        from = Number(rows[rows.length - 1].rev);
        maxRev = Math.max(maxRev, from);
      }
      if (rows.length < PAGE) break;
    }

    const { data: g, error } = await db.from("tally_globals").select("text,updated,rev").maybeSingle();
    if (error) throw error;
    const globalsChanged = mergeGlobals(data, g as GlobalsRow | null);
    if (g) maxRev = Math.max(maxRev, Number(g.rev));
    data.sync.lastRev = maxRev;
    return { changed: [...changed], globalsChanged };
  }

  async function run() {
    const user = supabase ? await currentUser() : null;
    if (!user) {
      setStatus({ state: "off", email: undefined, message: undefined });
      return;
    }
    const data = hooks.getData();
    if (data.sync.userId !== user.id) markAllDirty(data, user.id);
    setStatus({ state: "syncing", email: user.email });
    try {
      await push(data, user.id);
      const { changed, globalsChanged } = await pull(data);
      hooks.persist();
      if (changed.length || globalsChanged) hooks.onRemoteChange(changed, globalsChanged);
      setStatus({ state: "ok", message: undefined, lastSynced: Date.now() });
      // A local copy turned out newer than the server's: send it on the next pass.
      if (data.sync.dirtySheets.length || data.sync.globalsDirty) later(1000);
    } catch (e) {
      hooks.persist();
      const message = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
      const offline = !navigator.onLine || e instanceof TypeError || /fetch|network|timed? ?out/i.test(message);
      setStatus({ state: offline ? "offline" : "error", message });
    }
  }

  /** Sync now; if a sync is already running, run once more after it. */
  function now(): Promise<void> {
    if (!storageReady()) return Promise.resolve();
    clearTimeout(timer);
    if (running) {
      queued = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          queued = false;
          await run();
        } while (queued);
      } finally {
        running = null;
      }
    })();
    return running;
  }

  /** Sync after a quiet period (e.g. after typing stops). */
  function later(ms = 2000) {
    clearTimeout(timer);
    timer = window.setTimeout(() => void now(), ms);
  }

  return { now, later, status: () => status };
}
