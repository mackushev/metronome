import { validArrangement } from '../songs/structure';
import { validScore, type Score } from '../songs/scores';
import { backingId, validBeatSettings, validMix } from '../songs/backing';
import { FirebaseError, initializeApp, type FirebaseOptions } from 'firebase/app';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, reauthenticateWithPopup, signInWithPopup, signOut } from 'firebase/auth';
import {
  collection, deleteDoc, doc, getCountFromServer, initializeFirestore, limit, query, onSnapshot, persistentLocalCache,
  persistentMultipleTabManager, runTransaction, setDoc, updateDoc, deleteField, writeBatch, type Firestore,
} from 'firebase/firestore';
import { parseSong, practiceId, practiceUrl, videoId, type Song, type SongCloud } from '../songs/model';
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
  const library = songCloud(db);
  // Ask for per-file access only on an explicit upload or download gesture.
  // Never persist the Google access token or send it to the metadata Worker.
  let grant: { uid: string; token: string; until: number } | undefined;
  function driveAccess(uid: string) {
    return auth.currentUser?.uid === uid && grant?.uid === uid && Date.now() < grant.until ? grant.token : undefined;
  }
  library.driveConnected = uid => !!driveAccess(uid);
  library.driveToken = async uid => {
    const user = auth.currentUser;
    if (!user || user.uid !== uid) throw new FirebaseError('auth/user-mismatch', 'Account changed');
    const cached = driveAccess(uid);
    if (cached) return cached;
    const drive = new GoogleAuthProvider();
    drive.addScope('https://www.googleapis.com/auth/drive.file');
    // Use the same explicit account chooser as sign-in, even with multiple Google sessions.
    drive.setCustomParameters({ prompt: 'select_account' });
    const result = await reauthenticateWithPopup(user, drive);
    const token = GoogleAuthProvider.credentialFromResult(result)?.accessToken;
    if (auth.currentUser?.uid !== uid || result.user.uid !== uid) throw new FirebaseError('auth/user-mismatch', 'Account changed');
    if (!token) throw new FirebaseError('auth/missing-access-token', 'Missing Drive access token');
    grant = { uid, token, until: Date.now() + 45 * 60 * 1000 };
    return token;
  };
  library.forgetDrive = () => { grant = undefined; };
  const siteKey = import.meta.env.VITE_RECAPTCHA_SITE_KEY?.trim();
  if (siteKey) {
    // Load the attestation provider only when requesting YouTube metadata.
    let check: import('firebase/app-check').AppCheck | undefined;
    library.playlistTokens = async uid => {
      const user = auth.currentUser;
      if (!user || user.uid !== uid) throw new Error('Account changed');
      const { getToken, initializeAppCheck, ReCaptchaEnterpriseProvider } = await import('firebase/app-check');
      check ??= initializeAppCheck(app, {
        provider: new ReCaptchaEnterpriseProvider(siteKey), isTokenAutoRefreshEnabled: false,
      });
      const [idToken, { token: appToken }] = await Promise.all([user.getIdToken(), getToken(check)]);
      if (auth.currentUser !== user) throw new Error('Account changed');
      return { idToken, appToken };
    };
  }
  if (import.meta.env.DEV) {
    // Only check the signed-in user's collections. Never log tokens, document
    // contents or identifying account details in the diagnostic output.
    library.checkAccess = async uid => {
      const user = auth.currentUser;
      if (!user || user.uid !== uid) return 'Account changed. Sign in again.';
      await user.getIdToken(true);
      if (auth.currentUser?.uid !== uid) return 'Account changed. Sign in again.';
      const check = async (name: 'sessions' | 'songs') => {
        try {
          await getCountFromServer(query(collection(db, 'users', uid, name), limit(1)));
          return 'OK';
        } catch (reason) {
          const code = (reason as { code?: string })?.code;
          return code && /^[a-z-]+$/.test(code) ? code : 'error';
        }
      };
      const [practice, songs] = await Promise.all([check('sessions'), check('songs')]);
      return `Auth OK · Sessions ${practice} · Songs ${songs}`;
    };
  }
  return {
    songs: library,
    observe(next) {
      onAuthStateChanged(auth, (user) => next(user && {
        uid: user.uid,
        label: user.email || user.displayName || 'Google account',
        photo: user.photoURL,
      }));
    },
    login: () => signInWithPopup(auth, provider),
    logout: () => { grant = undefined; return signOut(auth); },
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

export function songCloud(db: Firestore): SongCloud {
  const songs = (uid: string) => collection(db, 'users', uid, 'songs');
  const scores = (uid: string) => collection(db, 'users', uid, 'private', 'sheetMusic', 'files');
  const order = (uid: string) => doc(db, 'users', uid, 'settings', 'songOrder');
  return {
    watchScores(uid, next, error) {
      return onSnapshot(scores(uid), { includeMetadataChanges: true }, snapshot => {
        const books = snapshot.docs.map(record => ({ ...record.data(), id: record.id } as Score));
        next(books.filter(validScore), snapshot.metadata.fromCache);
      }, error);
    },
    saveScore: (uid, score) => setDoc(doc(scores(uid), score.id), score),
    changeScore: (uid, id, patch) => updateDoc(doc(scores(uid), id), patch),
    watchOrder(uid, next, error) {
      return onSnapshot(order(uid), snapshot => {
        const ids = snapshot.data()?.ids;
        next(Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : []);
      }, error);
    },
    saveOrder: (uid, ids) => setDoc(order(uid), { ids }),
    watch(uid, next, error) {
      return onSnapshot(songs(uid), { includeMetadataChanges: true }, snapshot => {
        const data = new Map<string, Song>();
        for (const record of snapshot.docs) {
          const song = parseSong(record.data());
          if (song) data.set(record.id, song);
        }
        next(data, snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites);
      }, error);
    },
    async importSongs(uid, changes) {
      // Read before writing so a concurrent edit never loses its settings,
      // primary version or links. A deleted destination must stay deleted.
      await runTransaction(db, async tx => {
        const refs = changes.map(change => doc(songs(uid), change.id));
        const snapshots = await Promise.all(refs.map(ref => tx.get(ref)));
        changes.forEach(({ existing, song }, i) => {
          const snapshot = snapshots[i];
          if (snapshot.exists() !== existing) throw new Error('Library changed');
          if (!existing) {
            tx.set(refs[i], song);
            return;
          }
          const current = parseSong(snapshot.data());
          if (!current) throw new Error('Invalid song');
          const ids = new Set(current.videos.map(video => video.id));
          const added = song.videos.filter(video => !ids.has(video.id));
          if (added.length) tx.update(refs[i], {
            videos: [...current.videos, ...added],
            primary: current.videos.length ? current.primary : song.primary,
          });
        });
      });
    },
    // Studio edits metadata only. A concurrent loop edit must survive a save.
    save: (uid, id, song) => setDoc(doc(songs(uid), id), { ...song }, { merge: true }),
    async updatePractice(uid, id, patch) {
      const fields: Record<string, unknown> = {};
      for (const group of ['loops', 'grooves'] as const) {
        for (const [key, value] of Object.entries(patch[group] ?? {})) {
          if (!practiceId.test(key)) throw new Error('Invalid practice ID');
          fields[group + '.' + key] = value ?? deleteField();
        }
      }
      for (const [key, url] of Object.entries(patch.links ?? {})) {
        if (!practiceId.test(key) || (url !== null && !practiceUrl(url))) throw new Error('Invalid song link');
        fields['extensions.links.' + key] = url ?? deleteField();
      }
      for (const [key, mix] of Object.entries(patch.mixes ?? {})) {
        if (!backingId.test(key) || !validMix(mix)) throw new Error('Invalid audio settings');
        // Older installed clients reject the entire song if these fields are missing.
        fields['extensions.mixes.' + key] = { ...mix, snap: 'off', count: 0 };
      }
      for (const [key, value] of Object.entries(patch.arrangements ?? {})) {
        if ((!videoId.test(key) && !backingId.test(key)) || (value !== null && !validArrangement(value))) {
          throw new Error('Invalid song structure');
        }
        fields['extensions.arrangements.' + key] = value ?? deleteField();
      }
      for (const [key, beat] of Object.entries(patch.videoBeats ?? {})) {
        if (!videoId.test(key) || !validBeatSettings(beat)) throw new Error('Invalid video beat settings');
        fields['extensions.videoBeats.' + key] = beat;
      }
      await updateDoc(doc(songs(uid), id), fields);
    },
    remove: (uid, id) => deleteDoc(doc(songs(uid), id)),
  };
}
