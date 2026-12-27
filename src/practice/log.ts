import type { SongCloud } from '../songs/model';
import { parseRecord, timeline, type PracticeRecord } from './sessions';

export interface Account {
  uid: string;
  label: string;
  photo: string | null;
}

export interface PracticeCloud {
  songs?: SongCloud;
  observe: (next: (user: Account | null) => void) => void;
  login: () => Promise<unknown>;
  logout: () => Promise<void>;
  watch: (uid: string, next: (data: Map<string, PracticeRecord>, cached: boolean) => void,
    error: () => void) => () => void;
  save: (uid: string, id: string, data: PracticeRecord) => Promise<void>;
  remove: (uid: string, ids: string[]) => Promise<void>;
}

const PREFIX = 'metronome-practice-v1:';
type Entry = (PracticeRecord & { owner: string | null }) | { removeIds: string[]; owner: string };

// Guest sessions and unacknowledged writes survive a reload. One key per
// session avoids overwriting another tab's work during a read-modify-write.
export class PracticeLog {
  private local = new Map<string, Entry>();
  private remote = new Map<string, PracticeRecord>();
  private pending = new Set<string>();
  private unsubscribe?: () => void;
  private cloud?: PracticeCloud;
  account: Account | null = null;
  cached = true;
  readFailed = false;
  writeFailed = false;
  storageFailed = false;
  private listeners = new Set<() => void>();

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  refresh() {
    for (const listener of this.listeners) listener();
  }

  constructor() {
    this.reload();
    window.addEventListener('storage', (event) => {
      if (event.key === null || event.key.startsWith(PREFIX)) this.reload();
    });
  }

  private reload() {
    if (this.storageFailed) return;
    try {
      this.local.clear();
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(PREFIX)) continue;
        try {
          const entry = JSON.parse(localStorage.getItem(key) ?? 'null');
          const id = key.slice(PREFIX.length);
          if (typeof entry?.owner === 'string' && Array.isArray(entry.removeIds)
            && entry.removeIds[0] === id && entry.removeIds.every((key: unknown) =>
              typeof key === 'string' && /^[a-f0-9]{32}$/.test(key))) {
            this.local.set(id, { owner: entry.owner, removeIds: entry.removeIds });
            continue;
          }
          const record = parseRecord(entry);
          if (record && (entry.owner === null || typeof entry.owner === 'string')) {
            this.local.set(id, { ...record, owner: entry.owner });
          }
        } catch { /* Ignore a damaged entry without discarding other sessions. */ }
      }
    } catch { this.storageFailed = true; }
    this.refresh();
  }

  connect(cloud: PracticeCloud) {
    this.cloud = cloud;
    cloud.observe((user) => {
      this.unsubscribe?.();
      this.account = user;
      this.remote.clear();
      this.cached = true;
      this.readFailed = this.writeFailed = false;
      if (user) {
        this.unsubscribe = cloud.watch(user.uid, (data, cached) => {
          if (this.account !== user) return;
          this.remote = data;
          this.cached = cached;
          this.refresh();
        }, () => {
          if (this.account !== user) return;
          this.readFailed = true;
          this.refresh();
        });
        this.flush();
      }
      this.refresh();
    });
  }

  get songs() { return this.cloud?.songs; }

  get owner() { return this.account?.uid ?? null; }

  get guestCount() {
    return [...this.local.values()].filter((entry) => entry.owner === null && !('sessionId' in entry)).length;
  }

  historyAt(now: number) {
    const merged = new Map(this.remote);
    for (const [id, entry] of this.local) {
      if (entry.owner !== this.owner) continue;
      if ('removeIds' in entry) {
        for (const removed of entry.removeIds) merged.delete(removed);
      } else {
        const { owner: _owner, ...record } = entry;
        merged.set(id, record);
      }
    }
    return timeline(merged, now);
  }

  get history() { return this.historyAt(Date.now()); }

  get sessions() { return this.history.completed; }

  get syncing() {
    return [...this.local.values()].some((entry) => entry.owner === this.owner);
  }

  private put(id: string, entry: Entry) {
    this.local.set(id, entry);
    try { localStorage.setItem(PREFIX + id, JSON.stringify(entry)); }
    catch { this.storageFailed = true; }
  }

  private forget(id: string) {
    this.local.delete(id);
    try { localStorage.removeItem(PREFIX + id); }
    catch { this.storageFailed = true; }
  }

  removeCompleted(id: string) {
    const history = this.history;
    if (!history.completed.has(id)) return;
    const related = history.related.get(id) ?? [];
    // Replace any unsent start with a durable deletion. One batch removes
    // its start, extensions and finish even when reconnecting after a reload.
    if (this.owner) this.put(id, { owner: this.owner, removeIds: [id, ...related] });
    else this.forget(id);
    for (const child of related) this.forget(child);
    this.flush();
    this.refresh();
  }

  record(session: PracticeRecord, owner: string | null = this.owner) {
    // randomUUID is unavailable on LAN HTTP development origins.
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)),
      (byte) => byte.toString(16).padStart(2, '0')).join('');
    const record = parseRecord(session);
    if (!record) throw new Error('Invalid practice record');
    this.put(id, { ...record, owner });
    this.flush();
    this.refresh();
    return id;
  }

  importGuests() {
    if (!this.account) return;
    this.reload();
    for (const [id, entry] of this.local) {
      if (entry.owner === null) this.put(id, { ...entry, owner: this.account.uid });
    }
    this.flush();
    this.refresh();
  }

  private flush() {
    const uid = this.owner;
    if (!this.cloud || !uid) return;
    this.writeFailed = false;
    for (const [id, entry] of this.local) {
      if (entry.owner !== uid || this.pending.has(id)) continue;
      this.pending.add(id);
      const { owner: _owner, ...record } = entry;
      const write = 'removeIds' in record
        ? this.cloud.remove(uid, record.removeIds)
        : this.cloud.save(uid, id, record);
      write.then(() => {
        if (this.owner === uid) {
          if ('removeIds' in record) {
            for (const removed of record.removeIds) this.remote.delete(removed);
          } else if (this.local.has(id)) this.remote.set(id, record);
        }
        const current = this.local.get(id);
        if (current && ('removeIds' in current) === ('removeIds' in record)) this.forget(id);
      }, () => {
        if (this.owner === uid) this.writeFailed = true;
      }).finally(() => {
        this.pending.delete(id);
        const current = this.local.get(id);
        if (current && 'removeIds' in current && !('removeIds' in record)) this.flush();
        this.refresh();
      });
    }
  }
}
