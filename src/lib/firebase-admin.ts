// Firebase Admin SDK initialization (ADC-only, zero service account keys).
// Uses static JSON import of firebase-applet-config.json as required by the runtime environment.
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const configuredProjectId: string =
  process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || firebaseConfig.projectId;

export const configuredDatabaseId: string =
  process.env.FIREBASE_DATABASE_ID ||
  process.env.VITE_FIREBASE_DATABASE_ID ||
  firebaseConfig.firestoreDatabaseId ||
  '';

export const configuredStorageBucket: string =
  process.env.FIREBASE_STORAGE_BUCKET ||
  process.env.VITE_FIREBASE_STORAGE_BUCKET ||
  firebaseConfig.storageBucket ||
  '';

export const adminApp: App =
  getApps().length > 0
    ? getApp()
    : initializeApp({ projectId: configuredProjectId });

export const adminAuth: Auth = getAuth(adminApp);

const firestoreInstances = new Map<string, Firestore>();

/**
 * Returns the shared Firebase Admin Firestore instance for the configured database ID.
 * Never passes databaseId into initializeApp(); passes it as the second argument to getFirestore().
 */
export function getAdminFirestore(overrideDatabaseId?: string): Firestore {
  const dbId = (overrideDatabaseId ?? configuredDatabaseId).trim();
  const cacheKey = dbId && dbId !== '(default)' ? dbId : '(default)';
  const existing = firestoreInstances.get(cacheKey);
  if (existing) return existing;

  const db = cacheKey === '(default)' ? getFirestore(adminApp) : getFirestore(adminApp, cacheKey);
  firestoreInstances.set(cacheKey, db);
  return db;
}

export const adminDb: Firestore = getAdminFirestore();

export interface VerifiedFirebaseToken {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
  picture?: string;
}

export function getAllowedEmails(): Set<string> {
  const raw = process.env.ALLOWED_EMAILS ?? process.env.BOOTSTRAP_ADMIN_EMAIL ?? 'ashish.deo.tripathi@gmail.com';
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function getAllowedDomains(): Set<string> {
  const raw = process.env.ALLOWED_EMAIL_DOMAINS ?? '';
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim().toLowerCase().replace(/^@/, ''))
      .filter(Boolean)
  );
}

export function getBootstrapAdminEmail(): string {
  return (process.env.BOOTSTRAP_ADMIN_EMAIL ?? 'ashish.deo.tripathi@gmail.com').trim().toLowerCase();
}

export function isEmailPermitted(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  if (!normalized || !normalized.includes('@')) return false;
  const allowedEmails = getAllowedEmails();
  const bootstrap = getBootstrapAdminEmail();
  if (normalized === bootstrap || allowedEmails.has(normalized)) return true;
  const domain = normalized.split('@')[1] ?? '';
  const allowedDomains = getAllowedDomains();
  return allowedDomains.size > 0 && allowedDomains.has(domain);
}

export async function verifyBearerIdToken(idToken: string): Promise<VerifiedFirebaseToken> {
  const decoded = await adminAuth.verifyIdToken(idToken);
  const email = (decoded.email ?? '').trim().toLowerCase();
  return {
    uid: decoded.uid,
    email,
    emailVerified: decoded.email_verified === true,
    name: typeof decoded.name === 'string' && decoded.name.trim() ? decoded.name.trim() : email,
    picture: typeof decoded.picture === 'string' ? decoded.picture : undefined,
  };
}
