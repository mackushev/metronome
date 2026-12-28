import { DurableObject } from 'cloudflare:workers';
import { handle, type Config } from './service';
import { allowed, quotaDay } from './quota';

interface Env extends Config {
  QUOTA: DurableObjectNamespace<PlaylistQuota>;
}

// One SQLite-backed object serializes both counters. No playlist IDs,
// account names, tokens or video metadata are stored.
export class PlaylistQuota extends DurableObject {
  async reserve(uid: string, first: boolean) {
    const day = quotaDay(new Date());
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(day + ':' + uid));
    const key = Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2, '0')).join('');
    const sql = this.ctx.storage.sql;
    return this.ctx.storage.transactionSync(() => {
      sql.exec('CREATE TABLE IF NOT EXISTS counts (name TEXT PRIMARY KEY, day TEXT, pages INTEGER, imports INTEGER)');
      const total = sql.exec('SELECT pages, day FROM counts WHERE name = ?', '*').toArray()[0];
      if (total && total.day !== day) sql.exec('DELETE FROM counts');
      const current = sql.exec('SELECT pages, imports FROM counts WHERE name = ?', key).toArray()[0];
      if (!allowed(total?.day === day ? Number(total.pages) : 0,
        Number(current?.pages ?? 0), Number(current?.imports ?? 0), first)) return false;
      for (const name of ['*', key]) {
        sql.exec(`INSERT INTO counts VALUES (?, ?, 1, ?) ON CONFLICT(name)
          DO UPDATE SET pages = pages + 1, imports = imports + excluded.imports`, name, day, Number(first));
      }
      return true;
    });
  }
}

export default {
  fetch(request: Request, env: Env) {
    return handle(request, env, (uid, first) =>
      env.QUOTA.get(env.QUOTA.idFromName('youtube')).reserve(uid, first));
  },
};
