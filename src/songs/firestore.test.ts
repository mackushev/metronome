import type { Score } from './scores';
import { initialMix } from './backing';
import { randomUUID } from 'node:crypto';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, getFirestore, collection, getDocs, getDoc, setDoc, deleteDoc, doc } from 'firebase/firestore';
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
  let books: Score[] = [];
  const stopBooks = phone.watchScores!(uid, data => { books = data; }, error);
  const denied = { code: 'permission-denied' };
  try {
    const book = { id: 'test-sheet-music', name: 'Exercises', pages: 2, index: ['Warm up', 'Study'] };
    await desktop.saveScore!(uid, book);
    await vi.waitFor(() => expect(books).toEqual([book]));
    await desktop.changeScore!(uid, book.id, { archived: true });
    await vi.waitFor(() => expect(books[0]?.archived).toBe(true));
    for (const db of databases.slice(2)) {
      await expect(getDocs(collection(db, 'users', uid, 'private', 'sheetMusic', 'files'))).rejects.toMatchObject(denied);
      await expect(songCloud(db).saveScore!(uid, book)).rejects.toMatchObject(denied);
    }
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
      { loops: [] }, { grooves: 'invalid' }, { extensions: [] }]) {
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
    await expect(deleteDoc(ref)).rejects.toMatchObject(denied);
    for (const db of databases.slice(2)) {
      await expect(getDoc(doc(db, 'users', uid, 'settings', 'songOrder'))).rejects.toMatchObject(denied);
      await expect(songCloud(db).saveOrder(uid, [id])).rejects.toMatchObject(denied);
    }
    const groove = 'https://www.mikeslessons.com/groove/?Title=Practice';
    const extensions = { cues: [{ bar: 8, label: 'Fill' }], stage: { blink: true } };
    await setDoc(doc(databases[0], 'users', uid, 'songs', id), { extensions }, { merge: true });
    const first = newPracticeId(), second = newPracticeId(), link = newPracticeId();
    const loop = { video: updated.videos[1].id, a: 10, b: 12, groove };
    const tab = 'https://www.songsterr.com/a/wsa/nirvana-smells-like-teen-spirit-drum-tab-s269';
    const tabId = newPracticeId();
    const other = { video: updated.videos[0].id, a: 0, b: 5, link: tab };
    await Promise.all([
      desktop.updatePractice(uid, id, { loops: { [first]: loop }, grooves: { [link]: groove } }),
      phone.updatePractice(uid, id, { loops: { [second]: other }, links: { [tabId]: tab } }),
    ]);
    await desktop.save(uid, id, { ...updated, title: 'Renamed' });
    await desktop.importSongs(uid, [{ id, existing: true, song: imported }]);
    await vi.waitFor(() => expect(copy.get(id)).toMatchObject({
      title: 'Renamed', loops: { [first]: loop, [second]: other }, grooves: { [link]: groove },
      videos: imported.videos, extensions: { ...extensions, links: { [tabId]: tab } },
    }));
    for (const db of databases.slice(2)) {
      await expect(songCloud(db).updatePractice(uid, id, { loops: { [first]: null } })).rejects.toMatchObject(denied);
    }
    await phone.updatePractice(uid, id, { loops: { [first]: null }, grooves: { [link]: null }, links: { [tabId]: null } });
    await vi.waitFor(() => expect(copy.get(id)?.loops).toEqual({ [second]: other }));
    expect(copy.get(id)?.grooves).toEqual({});
    expect(copy.get(id)?.extensions?.links).toEqual({});
    const audio = { id: 'audio-' + 'a'.repeat(32), driveId: 'drive-file-001', label: 'Backing' };
    const source = { audio: [audio], mainAudio: audio.id, scores: [{ id: book.id, page: 2 }] };
    await desktop.save(uid, id, { ...updated, extensions: source });
    const mix = { ...initialMix(song), speed: 75, bpm: 105.25, anchor: 2.45 };
    const videoBeats = { example0001: { anchor: 2.45, click: 40, enabled: true, flash: false } };
    const arrangements = { [audio.id]: { source: 'Original', marks: [
      { at: 1.4, end: 9, name: 'Intro' }, { at: 12, name: 'Verse' },
    ], offset: 2.3, start: 2, end: 180 } };
    const patch = { arrangements, videoBeats, mixes: { [audio.id]: mix }, loops: {
      [newPracticeId()]: { video: audio.id, a: 2.45, b: 5.37 },
    } };
    await phone.updatePractice(uid, id, patch);
    await desktop.save(uid, id, { ...updated, title: 'With audio', extensions: source });
    await vi.waitFor(() => expect(copy.get(id)).toMatchObject({
      title: 'With audio', extensions: { ...extensions, ...source, arrangements, videoBeats, mixes: patch.mixes }, loops: patch.loops,
    }));
    for (const db of databases.slice(2)) {
      await expect(songCloud(db).updatePractice(uid, id, patch)).rejects.toMatchObject(denied);
    }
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
    stopBooks();
    await Promise.all(apps.map(app => deleteApp(app)));
  }
}, 20000);

it.skipIf(!process.env.METRONOME_EMULATOR_PORT)('isolates future private data without granting access to other paths', async () => {
  const uid = randomUUID();
  const apps = Array.from({ length: 4 }, () => initializeApp({ projectId: 'demo-metronome' }, randomUUID()));
  const [desktop, phone, other, guest] = apps.map((app, index) => {
    const db = getFirestore(app);
    connectFirestoreEmulator(db, '127.0.0.1', Number(process.env.METRONOME_EMULATOR_PORT),
      index === 3 ? {} : { mockUserToken: { sub: index < 2 ? uid : randomUUID() } });
    return db;
  });
  const denied = { code: 'permission-denied' };
  const base = 'users/' + uid;
  try {
    for (const suffix of ['private/presets', 'private/sets/items/live', 'settings/player']) {
      const path = base + '/' + suffix;
      await setDoc(doc(desktop, path), { version: 1 });
      await setDoc(doc(phone, path), { version: 2, options: { enabled: true } });
      expect((await getDoc(doc(desktop, path))).data()?.version).toBe(2);
      for (const db of [other, guest]) {
        await expect(getDoc(doc(db, path))).rejects.toMatchObject(denied);
        await expect(setDoc(doc(db, path), { version: 3 })).rejects.toMatchObject(denied);
        await expect(deleteDoc(doc(db, path))).rejects.toMatchObject(denied);
      }
    }
    const items = base + '/private/sets/items';
    expect((await getDocs(collection(phone, items))).size).toBe(1);
    for (const db of [other, guest]) {
      await expect(getDocs(collection(db, items))).rejects.toMatchObject(denied);
      await expect(setDoc(doc(db, items, 'new'), { owner: uid })).rejects.toMatchObject(denied);
    }
    for (const path of [base, base + '/roles/admin', base + '/sessions/id/notes/one', 'public/sets']) {
      await expect(getDoc(doc(desktop, path))).rejects.toMatchObject(denied);
      await expect(setDoc(doc(desktop, path), { enabled: true })).rejects.toMatchObject(denied);
    }
    await deleteDoc(doc(phone, items, 'live'));
    await deleteDoc(doc(desktop, base, 'settings', 'player'));
    expect((await getDocs(collection(desktop, items))).empty).toBe(true);
  } finally {
    await Promise.all(apps.map(app => deleteApp(app)));
  }
}, 20000);
