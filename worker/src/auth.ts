import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

export interface Project {
  FIREBASE_PROJECT_ID: string;
  FIREBASE_APP_ID: string;
}

const authKeys = createRemoteJWKSet(new URL(
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com',
));
const appKeys = createRemoteJWKSet(new URL('https://firebaseappcheck.googleapis.com/v1/jwks'));

export async function identity(auth: string, app: string, project: Project,
  authKey: JWTVerifyGetKey = authKeys, appKey: JWTVerifyGetKey = appKeys) {
  const number = project.FIREBASE_APP_ID.split(':')[1];
  if (!number || !project.FIREBASE_PROJECT_ID) throw new Error('Missing project');
  const [{ payload: user, protectedHeader }, { payload: check }] = await Promise.all([
    jwtVerify(auth, authKey, {
      issuer: 'https://securetoken.google.com/' + project.FIREBASE_PROJECT_ID,
      audience: project.FIREBASE_PROJECT_ID, algorithms: ['RS256'],
      requiredClaims: ['exp', 'iat', 'auth_time', 'sub'],
    }),
    jwtVerify(app, appKey, {
      issuer: 'https://firebaseappcheck.googleapis.com/' + number,
      audience: 'projects/' + number, algorithms: ['RS256'], typ: 'JWT',
      subject: project.FIREBASE_APP_ID, requiredClaims: ['exp', 'iat'],
    }),
  ]);
  const now = Math.floor(Date.now() / 1000);
  const firebase = user.firebase as { sign_in_provider?: unknown } | undefined;
  if (!protectedHeader.kid || typeof user.sub !== 'string' || !user.sub || user.sub.length > 128 ||
      user.aud !== project.FIREBASE_PROJECT_ID || firebase?.sign_in_provider !== 'google.com' ||
      typeof user.auth_time !== 'number' || user.auth_time > now || user.iat! > now || check.iat! > now) {
    throw new Error('Invalid sign-in');
  }
  return user.sub;
}
