import { validSession, type Session } from './stats';

export interface Account {
  uid: string;
  label: string;
  photo: string | null;
}

export interface PracticeCloud {
  observe: (next: (user: Account | null) => void) => void;
  login: () => Promise<unknown>;
  logout: () => Promise<void>;
  watch: (uid: string, next: (data: Map<string, Session>, cached: boolean) => void,
    error: () => void) => () => void;
  save: (uid: string, id: string, data: Session) => Promise<void>;
}

const PREFIX = 'metronome-practice-v1:';
type Entry = Session & { owner: string | null };

// Guest sessions and unacknowledged writes survive a reload. One key per
// session avoids overwriting another tab's work during a read-modify-write.
export class PracticeLog {
  private local = new Map<string, Entry>();
  private remote = new Map<string, Session>();
  private pending = new Set<string>();
  private unsubscribe?: () => void;
  private cloud?: PracticeCloud;
  account: Account | null = null;
  cached = true;
  readFailed = false;
  writeFailed = false;
  storageFailed = false;
  changed = () => {};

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
          const entry: Entry = JSON.parse(localStorage.getItem(key) ?? 'null');
          if (validSession(entry) && (entry.owner === null || typeof entry.owner === 'string')) {
            this.local.set(key.slice(PREFIX.length), entry);
          }
        } catch { /* Ignore a damaged entry without discarding other sessions. */ }
      }
    } catch { this.storageFailed = true; }
    this.changed();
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
          this.changed();
        }, () => {
          if (this.account !== user) return;
          this.readFailed = true;
          this.changed();
        });
        this.flush();
      }
      this.changed();
    });
  }

  get owner() { return this.account?.uid ?? null; }

  get guestCount() {
    return [...this.local.values()].filter((entry) => entry.owner === null).length;
  }

  get sessions() {
    const merged = new Map(this.remote);
    for (const [id, entry] of this.local) {
      if (entry.owner === this.owner) merged.set(id, entry);
    }
    return merged;
  }

  get syncing() {
    return [...this.local.values()].some((entry) => entry.owner === this.owner);
  }

  private put(id: string, entry: Entry) {
    this.local.set(id, entry);
    try { localStorage.setItem(PREFIX + id, JSON.stringify(entry)); }
    catch { this.storageFailed = true; }
  }

  record(session: Session, owner: string | null) {
    // randomUUID is unavailable on LAN HTTP development origins.
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)),
      (byte) => byte.toString(16).padStart(2, '0')).join('');
    this.put(id, { ...session, owner });
    this.flush();
    this.changed();
  }

  importGuests() {
    if (!this.account) return;
    this.reload();
    for (const [id, entry] of this.local) {
      if (entry.owner === null) this.put(id, { ...entry, owner: this.account.uid });
    }
    this.flush();
    this.changed();
  }

  private flush() {
    const uid = this.owner;
    if (!this.cloud || !uid) return;
    this.writeFailed = false;
    for (const [id, entry] of this.local) {
      if (entry.owner !== uid || this.pending.has(id)) continue;
      this.pending.add(id);
      // Explicit allowlist. Settings and local ownership never leave this device.
      const session = { day: entry.day, seconds: entry.seconds };
      this.cloud.save(uid, id, session).then(() => {
        if (this.owner === uid) this.remote.set(id, session);
        this.local.delete(id);
        try { localStorage.removeItem(PREFIX + id); }
        catch { this.storageFailed = true; }
      }, () => {
        if (this.owner === uid) this.writeFailed = true;
      }).finally(() => {
        this.pending.delete(id);
        this.changed();
      });
    }
  }
}
