// Verify-only Firebase Admin Auth initialization (needs zero IAM on any Firebase project).
// Uses static JSON import of firebase-applet-config.json as required by the runtime environment.
import { getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const adminApp: App =
  getApps().length > 0
    ? getApps()[0]
    : initializeApp({ projectId: firebaseConfig.projectId });

export const adminAuth: Auth = getAuth(adminApp);
export const configuredProjectId: string = firebaseConfig.projectId;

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
