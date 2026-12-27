import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import {
  collection, connectFirestoreEmulator, deleteDoc, doc, getDocs, getFirestore, onSnapshot, setDoc, writeBatch,
} from 'firebase/firestore';
import { parseRecord, startRecord, timeline, type PracticeRecord } from './sessions';

// Opt-in integration test. Only use the loopback emulator and a demo project.
it.skipIf(!process.env.METRONOME_EMULATOR_PORT)('shares one private session across two Firestore clients', async () => {
  const uid = randomUUID();
  const apps = Array.from({ length: 4 }, () => initializeApp({ projectId: 'demo-metronome' }, randomUUID()));
  const [phone, laptop, other, guest] = apps.map((app, index) => {
    const db = getFirestore(app);
    const sub = index < 2 ? uid : randomUUID();
    connectFirestoreEmulator(db, '127.0.0.1', Number(process.env.METRONOME_EMULATOR_PORT),
      index === 3 ? {} : { mockUserToken: { sub } });
    return collection(db, 'users', uid, 'sessions');
  });
  const now = Date.now();
  const records = new Map<string, PracticeRecord>();
  const stop = onSnapshot(phone, (snapshot) => {
    records.clear();
    for (const item of snapshot.docs) {
      const record = parseRecord(item.data());
      if (record) records.set(item.id, record);
    }
  });
  const id = (letter: string) => letter.repeat(32);
  try {
    const start = startRecord('Rehearsal', 60, now);
    await setDoc(doc(phone, id('a')), start);
    await setDoc(doc(phone, id('a')), start);
    const copy = await getDocs(laptop);
    expect(copy.docs.map(item => item.data())).toEqual([start]);
    await setDoc(doc(laptop, id('b')), { sessionId: id('a'), addMinutes: 30 });
    await vi.waitFor(() => expect(timeline(records, now).active?.end).toBe(now + 90 * 60000));
    await setDoc(doc(laptop, id('c')), { sessionId: id('a'), finishedAt: now + 75000 });
    await vi.waitFor(() => expect(timeline(records, now + 75000).completed.get(id('a'))?.seconds).toBe(75));
    await setDoc(doc(phone, id('d')), { day: start.day, seconds: 62 });
    await expect(getDocs(other)).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(getDocs(guest)).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(setDoc(doc(other, id('e')), start)).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(setDoc(doc(phone, id('a')), { ...start, minutes: 120 })).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(setDoc(doc(phone, id('f')), { ...start, bpm: 80 })).rejects.toMatchObject({ code: 'permission-denied' });
    const manual = { day: start.day, kind: 'Lesson', seconds: 5400 };
    await setDoc(doc(laptop, id('e')), manual);
    await vi.waitFor(() => expect(records.get(id('e'))).toEqual(manual));
    await expect(setDoc(doc(phone, id('f')), { ...manual, seconds: 61 })).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(deleteDoc(doc(other, id('e')))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(deleteDoc(doc(guest, id('e')))).rejects.toMatchObject({ code: 'permission-denied' });
    const batch = writeBatch(laptop.firestore);
    for (const key of ['a', 'b', 'c', 'e']) batch.delete(doc(laptop, id(key)));
    await batch.commit();
    await vi.waitFor(() => expect([...records.keys()]).toEqual([id('d')]));
  } finally {
    stop();
    await Promise.all(apps.map(app => deleteApp(app)));
  }
}, 20000);
