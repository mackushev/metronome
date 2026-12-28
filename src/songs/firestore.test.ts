import { randomUUID } from 'node:crypto';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, getFirestore, collection, getDocs } from 'firebase/firestore';
import { expect, it, vi } from 'vitest';
import { songCloud } from '../practice/firebase';
import type { Song } from './model';

it.skipIf(!process.env.METRONOME_EMULATOR_PORT)('syncs private songs through the actual Firestore adapter', async () => {
  const uid = randomUUID();
  const apps = Array.from({ length: 4 }, () => initializeApp({ projectId: 'demo-metronome' }, randomUUID()));
  const databases = apps.map((app, index) => {
    const db = getFirestore(app);
    connectFirestoreEmulator(db, '127.0.0.1', Number(process.env.METRONOME_EMULATOR_PORT),
      index === 3 ? {} : { mockUserToken: { sub: index < 2 ? uid : randomUUID() } });
    return db;
  });
  const [desktop, phone] = databases.map(songCloud);
  const id = 'b'.repeat(32);
  const song: Song = { title: 'Demo', artist: '', notes: '', bpm: 95, beats: 4, unit: 4, videos: [], primary: 0 };
  const error = vi.fn();
  let copy = new Map<string, Song>();
  const stop = phone.watch(uid, songs => { copy = songs; }, error);
  const denied = { code: 'permission-denied' };
  try {
    await desktop.save(uid, id, song);
    await vi.waitFor(() => expect(copy.get(id)).toEqual(song));
    const updated: Song = { ...song, primary: 1, videos: [
      { id: 'example0001', category: 'Lesson', label: 'Part A' },
      { id: 'example0002', category: 'Lesson', label: 'Part B' },
    ] };
    await desktop.save(uid, id, updated);
    await vi.waitFor(() => expect(copy.get(id)).toEqual(updated));
    for (const db of databases.slice(2)) {
      await expect(getDocs(collection(db, 'users', uid, 'songs'))).rejects.toMatchObject(denied);
      await expect(songCloud(db).save(uid, id, song)).rejects.toMatchObject(denied);
      await expect(songCloud(db).remove(uid, id)).rejects.toMatchObject(denied);
    }
    for (const patch of [{ bpm: 301 }, { unit: 5 }, { primary: 1 }, { extra: 'unexpected' }]) {
      await expect(desktop.save(uid, id, { ...song, ...patch })).rejects.toMatchObject(denied);
    }
    const imported = { ...updated, notes: 'stale', bpm: 140, videos: [
      ...updated.videos, { ...updated.videos[0], id: 'example0003' },
    ] };
    const newId = 'c'.repeat(32);
    await phone.save(uid, id, { ...updated, notes: 'current' });
    await desktop.importSongs(uid, [
      { id, existing: true, song: imported },
      { id: newId, existing: false, song: updated },
    ]);
    await desktop.importSongs(uid, [{ id, existing: true, song: imported }]);
    await vi.waitFor(() => expect(copy.get(id)).toEqual({ ...updated, notes: 'current', videos: imported.videos }));
    expect(copy.get(newId)).toEqual(updated);
    await desktop.remove(uid, newId);
    await expect(desktop.importSongs(uid, [{ id: newId, existing: true, song: updated }])).rejects.toThrow();
    await desktop.remove(uid, id);
    await vi.waitFor(() => expect(copy.size).toBe(0));
    expect(error).not.toHaveBeenCalled();
  } finally {
    stop();
    await Promise.all(apps.map(app => deleteApp(app)));
  }
}, 20000);
