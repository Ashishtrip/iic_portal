import React, { useState } from 'react';
import {
  BadgeCheck,
  Edit3,
  Globe,
  Lock,
  Rocket,
  ShieldCheck,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useFirebase } from '../context/FirebaseContext';
import { SealStamp } from '../components/SealStamp';
import { apiClient, setApiSessionToken } from '../services/apiClient';

export const SignInPage: React.FC = () => {
  const { navigate, pushToast, refreshApiSession } = useApp();
  const { signInGoogle, signOutGoogle } = useFirebase();
  const [googleLoading, setGoogleLoading] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setGoogleLoading(true);
    setErrorText(null);
    try {
      const user = await signInGoogle();
      const idToken = await user.getIdToken(true);
      setApiSessionToken(idToken);
      try {
        await apiClient.login({ idToken });
      } catch (apiErr) {
        await signOutGoogle();
        setApiSessionToken(null);
        const msg = apiErr instanceof Error ? apiErr.message : 'Account is not authorized for this portal.';
        setErrorText(msg);
        pushToast('Access denied', msg, 'warning');
        return;
      }
      await refreshApiSession();
      pushToast('Signed in', user.email || user.displayName || 'Authenticated', 'success');
      navigate('reports');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete Google Sign-In.';
      setErrorText(msg);
      pushToast('Sign-in failed', msg, 'warning');
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <main className="min-h-screen w-full max-w-[1360px] mx-auto px-4 lg:px-8 py-8 flex items-center">
      <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        {/* Left Column: Editorial Headline + Visual Preview */}
        <section className="lg:col-span-7 flex flex-col gap-8">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-ink dark:bg-electric-violet flex items-center justify-center text-lime dark:text-white shrink-0">
                <Rocket className="w-5 h-5" />
              </div>
              <div className="flex flex-col">
                <span className="font-headline text-xl font-bold text-ink dark:text-dark-on-surface leading-none">
                  IIC Launchpad
                </span>
                <span className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant mt-0.5">
                  Institution&apos;s Innovation Council
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => navigate('showcase')}
              className="inline-flex items-center gap-1.5 text-xs font-label font-semibold text-electric-violet dark:text-dark-on-primary-container hover:underline whitespace-nowrap"
            >
              <Globe className="w-4 h-4" />
              <span>Public Showcase</span>
            </button>
          </div>

          <div className="flex flex-col gap-4 max-w-2xl">
            <h1 className="font-display text-4xl sm:text-5xl lg:text-[56px] lg:leading-[60px] font-bold tracking-tight text-ink dark:text-dark-on-surface text-balance">
              Where campus ideas become protected work
            </h1>
            <p className="font-body text-base text-ink-muted dark:text-dark-on-surface-variant max-w-prose leading-relaxed">
              Document lab prototypes in private repositories, iterate through guided patent and
              copyright drafts with faculty mentors, and seal every milestone with a verifiable
              hash chain.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center pt-2">
            <article className="sm:col-span-6 bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-4 shadow-sm flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-spark-coral-tint text-light-on-secondary-container font-label text-xs font-semibold">
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Structured Drafts</span>
                </span>
              </div>
              <p className="font-body text-sm text-ink-muted dark:text-dark-on-surface-variant">
                Two-stage patent and copyright workflows with explicit review grants and version history.
              </p>
            </article>

            <article className="sm:col-span-6 bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-4 shadow-sm flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-ink text-lime font-label text-xs font-semibold">
                  <Lock className="w-3.5 h-3.5" />
                  <span>IP Hold Enforcement</span>
                </span>
              </div>
              <p className="font-body text-sm text-ink-muted dark:text-dark-on-surface-variant">
                Projects under IP Hold stay strictly private until formal sign-off removes the hold.
              </p>
            </article>

            <article className="sm:col-span-7 bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-4 shadow-sm flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-mint-tint text-on-mint font-label text-xs font-semibold">
                  <BadgeCheck className="w-3.5 h-3.5" />
                  <span>Immutable Audit Trail</span>
                </span>
              </div>
              <p className="font-body text-sm text-ink-muted dark:text-dark-on-surface-variant">
                SHA-256 hash-chained events with PII separated into a mutable profile lookup for DPDP erasure.
              </p>
            </article>

            <div className="sm:col-span-5 flex items-center justify-center">
              <SealStamp
                variant="dashed"
                label="Verified Access"
                hash="SHA-256"
                timestamp="Allow-listed"
                className="-rotate-2"
              />
            </div>
          </div>
        </section>

        {/* Right Column: Restricted Google Sign-In Card */}
        <section className="lg:col-span-5 flex justify-center lg:justify-end">
          <div className="w-full max-w-md bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-8 shadow-sm flex flex-col gap-6">
            <div className="flex flex-col gap-2">
              <span className="inline-flex items-center gap-1.5 self-start px-3 py-1 rounded-md bg-electric-violet-tint dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container font-label text-xs font-semibold">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Restricted Access</span>
              </span>
              <h2 className="font-headline text-2xl font-bold text-ink dark:text-dark-on-surface mt-1">
                Sign in with Google
              </h2>
              <p className="font-body text-sm text-ink-muted dark:text-dark-on-surface-variant">
                Only verified, allow-listed Google accounts may access the portal.
              </p>
            </div>

            {errorText && (
              <div
                role="alert"
                className="rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-xs font-body text-danger"
              >
                {errorText}
              </div>
            )}

            <button
              type="button"
              disabled={googleLoading}
              onClick={() => void handleGoogleSignIn()}
              className="inline-flex items-center justify-center gap-3 min-h-[48px] w-full px-5 py-3 rounded-xl bg-electric-violet text-white font-label text-sm font-semibold transition-transform duration-150 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-electric-violet focus-visible:ring-offset-2 disabled:opacity-60"
            >
              <span
                className="inline-flex items-center justify-center bg-white rounded-md p-1 shrink-0"
                aria-hidden="true"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M21.805 10.023H12.2v3.955h5.515c-.238 1.275-.958 2.355-2.04 3.077v2.558h3.3c1.932-1.778 3.046-4.398 3.046-7.508 0-.705-.064-1.384-.216-2.082Z"
                    fill="#4285F4"
                  />
                  <path
                    d="M12.2 22c2.755 0 5.066-.914 6.755-2.387l-3.3-2.558c-.914.613-2.083.975-3.455.975-2.656 0-4.906-1.793-5.71-4.205H3.08v2.64C4.76 19.798 8.21 22 12.2 22Z"
                    fill="#34A853"
                  />
                  <path
                    d="M6.49 13.825a5.98 5.98 0 0 1 0-3.65V7.535H3.08a9.997 9.997 0 0 0 0 8.93l3.41-2.64Z"
                    fill="#FBBC05"
                  />
                  <path
                    d="M12.2 5.97c1.498 0 2.842.515 3.902 1.527l2.927-2.927C17.261 2.925 14.95 2 12.2 2 8.21 2 4.76 4.202 3.08 7.535l3.41 2.64C7.294 7.763 9.544 5.97 12.2 5.97Z"
                    fill="#EA4335"
                  />
                </svg>
              </span>
              <span>{googleLoading ? 'Verifying Google account...' : 'Continue with Google'}</span>
            </button>

            <p className="font-body text-xs text-ink-muted dark:text-dark-on-surface-variant border-t border-mist dark:border-dark-outline-variant pt-4 leading-relaxed">
              By continuing, you consent to identity verification and immutable audit timestamping.
              Role switching and demo logins are permanently disabled.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
};
