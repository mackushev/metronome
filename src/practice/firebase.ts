import { initializeApp, type FirebaseOptions } from 'firebase/app';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import {
  collection, doc, initializeFirestore, onSnapshot, persistentLocalCache,
  persistentMultipleTabManager, setDoc, writeBatch,
} from 'firebase/firestore';
import type { PracticeCloud } from './log';
import { parseRecord, type PracticeRecord } from './sessions';

export function createCloud(config: FirebaseOptions): PracticeCloud {
  const app = initializeApp(config);
  const auth = getAuth(app);
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
  const sessions = (uid: string) => collection(db, 'users', uid, 'sessions');
  return {
    observe(next) {
      onAuthStateChanged(auth, (user) => next(user && {
        uid: user.uid,
        label: user.email || user.displayName || 'Google account',
        photo: user.photoURL,
      }));
    },
    login: () => signInWithPopup(auth, provider),
    logout: () => signOut(auth),
    watch(uid, next, error) {
      return onSnapshot(sessions(uid), { includeMetadataChanges: true }, (snapshot) => {
        const data = new Map<string, PracticeRecord>();
        for (const record of snapshot.docs) {
          const session = parseRecord(record.data());
          if (session) data.set(record.id, session);
        }
        next(data, snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites);
      }, error);
    },
    save: (uid, id, session) => setDoc(doc(sessions(uid), id), { ...session }),
    remove(uid, ids) {
      const batch = writeBatch(db);
      for (const id of ids) batch.delete(doc(sessions(uid), id));
      return batch.commit();
    },
  };
}
