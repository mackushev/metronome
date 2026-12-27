import { parseRecord, timeline, type PracticeRecord } from './sessions';

export interface Account {
  uid: string;
  label: string;
  photo: string | null;
}

export interface PracticeCloud {
  observe: (next: (user: Account | null) => void) => void;
  login: () => Promise<unknown>;
  logout: () => Promise<void>;
  watch: (uid: string, next: (data: Map<string, PracticeRecord>, cached: boolean) => void,
    error: () => void) => () => void;
  save: (uid: string, id: string, data: PracticeRecord) => Promise<void>;
}

const PREFIX = 'metronome-practice-v1:';
type Entry = PracticeRecord & { owner: string | null };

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
          const record = parseRecord(entry);
          if (record && (entry.owner === null || typeof entry.owner === 'string')) {
            this.local.set(key.slice(PREFIX.length), { ...record, owner: entry.owner });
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

  get owner() { return this.account?.uid ?? null; }

  get guestCount() {
    return [...this.local.values()].filter((entry) => entry.owner === null && !('sessionId' in entry)).length;
  }

  historyAt(now: number) {
    const merged = new Map(this.remote);
    for (const [id, entry] of this.local) {
      if (entry.owner === this.owner) merged.set(id, entry);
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

  record(session: PracticeRecord, owner: string | null = this.owner) {
    // randomUUID is unavailable on LAN HTTP development origins.
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)),
      (byte) => byte.toString(16).padStart(2, '0')).join('');
    const record = parseRecord(session);
    if (!record) throw new Error('Invalid practice record');
    this.put(id, { ...record, owner });
    this.flush();
    this.refresh();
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
      const { owner: _owner, ...session } = entry;
      this.cloud.save(uid, id, session).then(() => {
        if (this.owner === uid) this.remote.set(id, session);
        this.local.delete(id);
        try { localStorage.removeItem(PREFIX + id); }
        catch { this.storageFailed = true; }
      }, () => {
        if (this.owner === uid) this.writeFailed = true;
      }).finally(() => {
        this.pending.delete(id);
        this.refresh();
      });
    }
  }
}
