// Browser-only offline store for scoring devices (IndexedDB). Every scoring action is written here first, so it
// survives a refresh, a closed browser, a crash or a dead battery, and is uploaded when the network returns.
// Nothing here is authoritative: the server's copy is. This is the device's outbox and cache.
"use client";

import type { ScoreEventInput } from "./sport-rules";

const DB_NAME = "mitwpu-scoring";

/**
 * Random id that also works on plain http (a venue laptop at http://192.168.x.x), where crypto.randomUUID is
 * unavailable. getRandomValues is available everywhere.
 */
export function randomId(bytes = 16): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}
const DB_VERSION = 1;

export type StoredEvent = ScoreEventInput & {
  matchId: string;
  seq: number;
  at: string;
  deviceId: string;
  /**
   * PENDING (saved here, not uploaded) | SYNCING (upload in flight) | SYNCED (accepted by the server) | FAILED (upload
   * didn't reach the server; retried) | CONFLICT (refused) | REQUIRES_REVIEW (kept on the server for an organiser to decide)
   */
  sync: "PENDING" | "SYNCING" | "SYNCED" | "FAILED" | "CONFLICT" | "REQUIRES_REVIEW";
  conflictReason?: string;
  studentId?: string | null;
  clockMs?: number | null;
  reason?: string | null;
};

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("This browser can't store data offline (IndexedDB unavailable)."));
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("events")) db.createObjectStore("events", { keyPath: "id" }).createIndex("matchId", "matchId");
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
      if (!db.objectStoreNames.contains("snapshots")) db.createObjectStore("snapshots", { keyPath: "matchId" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Couldn't open offline storage"));
  });
}

function tx<T>(stores: string[], mode: IDBTransactionMode, run: (t: IDBTransaction) => Promise<T> | T): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(stores, mode);
        let result: T;
        Promise.resolve(run(t)).then((r) => { result = r; }, reject);
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(t.error ?? new Error("Offline storage error"));
        t.onabort = () => reject(t.error ?? new Error("Offline storage aborted"));
      }),
  );
}
const req = <T>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

/** This device's permanent id (created once). */
export async function deviceId(): Promise<string> {
  return tx(["meta"], "readwrite", async (t) => {
    const s = t.objectStore("meta");
    const row = (await req(s.get("deviceId"))) as { key: string; value: string } | undefined;
    if (row) return row.value;
    const id = `dev_${randomId(12)}`;
    s.put({ key: "deviceId", value: id });
    return id;
  });
}

/** Next sequence number for this device (strictly increasing, survives restarts). */
export async function nextSeq(): Promise<number> {
  return tx(["meta"], "readwrite", async (t) => {
    const s = t.objectStore("meta");
    const row = (await req(s.get("seq"))) as { key: string; value: number } | undefined;
    const n = (row?.value ?? 0) + 1;
    s.put({ key: "seq", value: n });
    return n;
  });
}

export async function addEvent(e: StoredEvent): Promise<void> {
  await tx(["events"], "readwrite", (t) => { t.objectStore("events").put(e); });
}

export async function eventsFor(matchId: string): Promise<StoredEvent[]> {
  return tx(["events"], "readonly", async (t) => {
    const rows = (await req(t.objectStore("events").index("matchId").getAll(matchId))) as StoredEvent[];
    return rows.sort((a, b) => (a.at === b.at ? a.seq - b.seq : a.at < b.at ? -1 : 1));
  });
}

/** Server events this device didn't record (another device, or before a reinstall) are cached as SYNCED. */
export async function mergeServerEvents(matchId: string, server: Array<ScoreEventInput & { seq: number; at: string; deviceId: string }>): Promise<void> {
  await tx(["events"], "readwrite", async (t) => {
    const s = t.objectStore("events");
    for (const e of server) {
      const existing = (await req(s.get(e.id))) as StoredEvent | undefined;
      // The server's copy is authoritative for anything it has accepted.
      if (!existing || existing.sync === "SYNCED") s.put({ ...e, matchId, sync: "SYNCED" } satisfies StoredEvent);
      else s.put({ ...existing, sync: "SYNCED", conflictReason: undefined });
    }
  });
}

export async function markSynced(ids: string[]): Promise<void> {
  await tx(["events"], "readwrite", async (t) => {
    const s = t.objectStore("events");
    for (const id of ids) {
      const e = (await req(s.get(id))) as StoredEvent | undefined;
      if (e) s.put({ ...e, sync: "SYNCED", conflictReason: undefined });
    }
  });
}

export async function markConflicts(conflicts: Array<{ id: string; reason: string; kind?: string }>): Promise<void> {
  await tx(["events"], "readwrite", async (t) => {
    const s = t.objectStore("events");
    for (const c of conflicts) {
      const e = (await req(s.get(c.id))) as StoredEvent | undefined;
      // Device-rule conflicts wait on the server for an organiser's decision; the rest are refused outright.
      const review = c.kind === "NOT_PRIMARY" || c.kind === "POSSIBLE_DUPLICATE" || c.kind === "NOT_IN_PROGRESS" || c.kind === "INVALID_PLAYER" || c.kind === "SUBSTITUTION_RULE" || c.kind === "MATCH_CLOSED";
      if (e) s.put({ ...e, sync: review ? "REQUIRES_REVIEW" : "CONFLICT", conflictReason: c.reason });
    }
  });
}

/** Marks events as being uploaded (or, with `to`, as failed) without touching anything already decided. */
export async function markState(ids: string[], to: "SYNCING" | "FAILED"): Promise<void> {
  await tx(["events"], "readwrite", async (t) => {
    const s = t.objectStore("events");
    for (const id of ids) {
      const e = (await req(s.get(id))) as StoredEvent | undefined;
      if (e && (e.sync === "PENDING" || e.sync === "SYNCING" || e.sync === "FAILED")) s.put({ ...e, sync: to });
    }
  });
}

/** Asks the browser not to clear this site's storage under pressure, and reports how much space is used. */
export async function storageStatus(): Promise<{ persisted: boolean | null; usedMb: number | null; quotaMb: number | null }> {
  try {
    const persisted = navigator.storage?.persist ? await navigator.storage.persist() : null;
    const est = navigator.storage?.estimate ? await navigator.storage.estimate() : null;
    return { persisted, usedMb: est?.usage != null ? Math.round(est.usage / 1e5) / 10 : null, quotaMb: est?.quota != null ? Math.round(est.quota / 1e6) : null };
  } catch {
    return { persisted: null, usedMb: null, quotaMb: null };
  }
}

export type Snapshot = { matchId: string; savedAt: string; lastSyncAt: string | null; data: unknown };
export async function saveSnapshot(matchId: string, data: unknown, lastSyncAt: string | null): Promise<void> {
  await tx(["snapshots"], "readwrite", (t) => { t.objectStore("snapshots").put({ matchId, savedAt: new Date().toISOString(), lastSyncAt, data } satisfies Snapshot); });
}
export async function loadSnapshot(matchId: string): Promise<Snapshot | null> {
  return tx(["snapshots"], "readonly", async (t) => ((await req(t.objectStore("snapshots").get(matchId))) as Snapshot | undefined) ?? null);
}
