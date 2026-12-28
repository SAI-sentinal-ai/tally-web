import type { Data, Sheet } from "../store";

/** A row as stored in Supabase (user_id is filled in by the server). */
export interface SheetRow {
  id: string;
  text: string;
  created: number;
  updated: number;
  deleted: boolean;
  rev?: number;
}

export interface GlobalsRow {
  text: string;
  updated: number;
  rev?: number;
}

/**
 * Should the remote copy replace the local one? The most recent edit wins. On a
 * tie the server copy wins, unless we have an unpushed edit of our own; that
 * way every device ends up with whatever the server kept.
 */
function remoteWins(local: { updated: number }, remote: { updated: number }, locallyDirty: boolean): boolean {
  if (remote.updated !== local.updated) return remote.updated > local.updated;
  return !locallyDirty;
}

export interface MergeResult {
  /** Ids of local sheets whose visible content changed. */
  changed: string[];
  /** Local sheets that turned out newer than the server and still need pushing. */
  needPush: string[];
}

/** Applies remote rows to `sheets` in place, so existing Sheet objects keep their identity. */
export function mergeSheets(sheets: Sheet[], rows: SheetRow[], dirty: Set<string>): MergeResult {
  const byId = new Map(sheets.map((s) => [s.id, s]));
  const changed: string[] = [];
  const needPush: string[] = [];
  for (const row of rows) {
    const local = byId.get(row.id);
    if (!local) {
      if (row.deleted) continue; // never had it, nothing to delete
      const sheet: Sheet = { id: row.id, text: row.text, created: Number(row.created), updated: Number(row.updated) };
      sheets.push(sheet);
      byId.set(sheet.id, sheet);
      changed.push(sheet.id);
      continue;
    }
    const remote = { ...row, created: Number(row.created), updated: Number(row.updated) };
    if (remoteWins(local, remote, dirty.has(row.id))) {
      const visible = local.text !== remote.text || !!local.deleted !== remote.deleted;
      local.text = remote.text;
      local.created = remote.created;
      local.updated = remote.updated;
      if (remote.deleted) local.deleted = true;
      else delete local.deleted;
      if (visible) changed.push(local.id);
    } else if (!dirty.has(local.id)) {
      needPush.push(local.id);
    }
  }
  return { changed, needPush };
}

/** Returns true if the local Variables were replaced. */
export function mergeGlobals(data: Data, row: GlobalsRow | null): boolean {
  if (!row) {
    // Nothing on the server yet: push ours if it isn't just the starter text.
    if (data.globals.updated > 0) data.sync.globalsDirty = true;
    return false;
  }
  const remote = { text: row.text, updated: Number(row.updated) };
  if (remoteWins(data.globals, remote, data.sync.globalsDirty)) {
    const visible = data.globals.text !== remote.text;
    data.globals = remote;
    return visible;
  }
  if (!data.sync.globalsDirty && remote.updated !== data.globals.updated) data.sync.globalsDirty = true;
  return false;
}

/** Rows to upload for the sheets marked dirty. Unknown ids are skipped. */
export function sheetRowsToPush(data: Data): SheetRow[] {
  const byId = new Map(data.sheets.map((s) => [s.id, s]));
  return data.sync.dirtySheets.flatMap((id) => {
    const s = byId.get(id);
    return s ? [{ id: s.id, text: s.text, created: s.created, updated: s.updated, deleted: !!s.deleted }] : [];
  });
}

/** Called when a device first syncs with an account: everything local gets uploaded. */
export function markAllDirty(data: Data, userId: string) {
  data.sync = {
    userId,
    lastRev: 0,
    dirtySheets: data.sheets.filter((s) => s.deleted || s.text.trim()).map((s) => s.id),
    globalsDirty: data.globals.updated > 0,
  };
}
