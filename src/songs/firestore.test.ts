import { randomUUID } from 'node:crypto';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, getFirestore, collection, getDocs, getDoc, setDoc, doc } from 'firebase/firestore';
import { expect, it, vi } from 'vitest';
import { songCloud } from '../practice/firebase';
import { newPracticeId, type Song } from './model';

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
  let order: string[] | undefined;
  const stopOrder = phone.watchOrder(uid, ids => { order = ids; }, error);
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
    for (const patch of [{ bpm: 301 }, { unit: 5 }, { primary: 1 }, { extra: 'unexpected' },
      { loops: [] }, { grooves: 'invalid' }]) {
      await expect(desktop.save(uid, id, { ...song, ...patch } as Song)).rejects.toMatchObject(denied);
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
    await desktop.saveOrder(uid, [newId, id]);
    await vi.waitFor(() => expect(order).toEqual([newId, id]));
    const ref = doc(databases[0], 'users', uid, 'settings', 'songOrder');
    await expect(setDoc(ref, { ids: 5 })).rejects.toMatchObject(denied);
    await expect(setDoc(ref, { ids: [], extra: true })).rejects.toMatchObject(denied);
    for (const db of databases.slice(2)) {
      await expect(getDoc(doc(db, 'users', uid, 'settings', 'songOrder'))).rejects.toMatchObject(denied);
      await expect(songCloud(db).saveOrder(uid, [id])).rejects.toMatchObject(denied);
    }
    const groove = 'https://www.mikeslessons.com/groove/?Title=Practice';
    const first = newPracticeId(), second = newPracticeId(), link = newPracticeId();
    const loop = { video: updated.videos[1].id, a: 10, b: 12, groove };
    const other = { video: updated.videos[0].id, a: 0, b: 5 };
    await Promise.all([
      desktop.updatePractice(uid, id, { loops: { [first]: loop }, grooves: { [link]: groove } }),
      phone.updatePractice(uid, id, { loops: { [second]: other } }),
    ]);
    await desktop.save(uid, id, { ...updated, title: 'Renamed' });
    await desktop.importSongs(uid, [{ id, existing: true, song: imported }]);
    await vi.waitFor(() => expect(copy.get(id)).toMatchObject({
      title: 'Renamed', loops: { [first]: loop, [second]: other }, grooves: { [link]: groove },
      videos: imported.videos,
    }));
    for (const db of databases.slice(2)) {
      await expect(songCloud(db).updatePractice(uid, id, { loops: { [first]: null } })).rejects.toMatchObject(denied);
    }
    await phone.updatePractice(uid, id, { loops: { [first]: null }, grooves: { [link]: null } });
    await vi.waitFor(() => expect(copy.get(id)?.loops).toEqual({ [second]: other }));
    expect(copy.get(id)?.grooves).toEqual({});
    await desktop.remove(uid, newId);
    expect((await getDoc(ref)).data()).toEqual({ ids: [newId, id] });
    await expect(desktop.updatePractice(uid, newId, { loops: { [first]: loop } })).rejects.toThrow();
    await expect(desktop.importSongs(uid, [{ id: newId, existing: true, song: updated }])).rejects.toThrow();
    await desktop.remove(uid, id);
    await vi.waitFor(() => expect(copy.size).toBe(0));
    expect(error).not.toHaveBeenCalled();
  } finally {
    stop();
    stopOrder();
    await Promise.all(apps.map(app => deleteApp(app)));
  }
}, 20000);
