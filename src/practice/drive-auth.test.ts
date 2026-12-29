import { expect, it, vi } from 'vitest';
import { createCloud } from './firebase';

const { popup, params, scope, auth } = vi.hoisted(() => ({
  popup: vi.fn(),
  params: vi.fn(),
  scope: vi.fn(),
  auth: { currentUser: { uid: 'one' } },
}));

vi.mock('firebase/app', async importOriginal => ({
  ...await importOriginal<typeof import('firebase/app')>(), initializeApp: vi.fn(),
}));
vi.mock('firebase/auth', () => ({
  getAuth: () => auth,
  reauthenticateWithPopup: popup,
  GoogleAuthProvider: class {
    setCustomParameters = params;
    addScope = scope;
    static credentialFromResult(result: { credential: unknown }) { return result.credential; }
  },
}));
vi.mock('firebase/firestore', () => ({
  initializeFirestore: vi.fn(), persistentLocalCache: vi.fn(), persistentMultipleTabManager: vi.fn(), collection: vi.fn(),
}));

it('requests per-file Drive access through an explicit chooser, checks the account and caches only a matching grant', async () => {
  const songs = createCloud({}).songs!;
  expect(songs.driveConnected!('one')).toBe(false);
  expect(popup).not.toHaveBeenCalled();
  popup.mockResolvedValueOnce({ user: { uid: 'two' }, credential: { accessToken: 'wrong-account' } });
  await expect(songs.driveToken!('one')).rejects.toMatchObject({ code: 'auth/user-mismatch' });
  expect(params).toHaveBeenLastCalledWith({ prompt: 'select_account' });
  expect(scope).toHaveBeenCalledWith('https://www.googleapis.com/auth/drive.file');
  expect(songs.driveConnected!('one')).toBe(false);
  popup.mockResolvedValueOnce({ user: auth.currentUser, credential: null });
  await expect(songs.driveToken!('one')).rejects.toMatchObject({ code: 'auth/missing-access-token' });
  popup.mockResolvedValueOnce({ user: auth.currentUser, credential: { accessToken: 'test-grant' } });
  await expect(songs.driveToken!('one')).resolves.toBe('test-grant');
  expect(songs.driveConnected!('one')).toBe(true);
  await expect(songs.driveToken!('one')).resolves.toBe('test-grant');
  expect(popup).toHaveBeenCalledTimes(3);
  auth.currentUser = { uid: 'two' };
  expect(songs.driveConnected!('one')).toBe(false);
  expect(songs.driveConnected!('two')).toBe(false);
});
