import React, { useEffect, useState } from 'react';
import { Contrast, LogOut, Moon, Shield, Sun } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useFirebase } from '../context/FirebaseContext';
import { apiClient, setApiSessionToken } from '../services/apiClient';

interface ConsentRecord {
  id: string;
  purpose: string;
  givenAt: string;
  withdrawnAt?: string | null;
}

export const SettingsPage: React.FC = () => {
  const { darkMode, toggleDarkMode, currentUser, apiReady, navigate, pushToast } = useApp();
  const { signOutGoogle } = useFirebase();
  const [consents, setConsents] = useState<ConsentRecord[]>([]);
  const [erasureDetails, setErasureDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!apiReady) return;
    void apiClient
      .get<{ items: ConsentRecord[] }>('/consents')
      .then((res) => setConsents(Array.isArray(res?.items) ? res.items : []))
      .catch(() => setConsents([]));
  }, [apiReady]);

  const handleRecordConsent = async (purpose: string) => {
    setSubmitting(true);
    try {
      const created = await apiClient.post<ConsentRecord>('/consents', { purpose });
      setConsents((prev) => [created, ...prev]);
      pushToast('Consent recorded', purpose, 'success');
    } catch (err) {
      pushToast('Failed', err instanceof Error ? err.message : 'Unable to save consent', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestErasure = async () => {
    if (!erasureDetails.trim()) return;
    setSubmitting(true);
    try {
      await apiClient.post('/dpdp/requests', {
        type: 'ERASURE',
        details: erasureDetails.trim(),
      });
      setErasureDetails('');
      pushToast('DPDP request filed', 'Mutable profile PII will be erased without altering audit hashes.', 'success');
    } catch (err) {
      pushToast('Request failed', err instanceof Error ? err.message : 'Unable to submit request', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await apiClient.logout();
    } catch {
      // proceed with client sign-out
    }
    await signOutGoogle();
    setApiSessionToken(null);
    navigate('signin');
  };

  return (
    <div className="max-w-[960px] w-full mx-auto px-5 sm:px-8 py-8 flex flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-light-outline-variant dark:border-dark-outline-variant pb-5">
        <div className="flex flex-col gap-1">
          <span className="font-mono text-xs text-electric-violet dark:text-dark-on-primary-container uppercase tracking-wider">
            Account &amp; Privacy Controls
          </span>
          <h1 className="font-headline text-3xl sm:text-4xl font-bold text-ink dark:text-dark-on-surface">
            Settings
          </h1>
          <p className="font-body text-sm text-ink-muted">
            Signed in as {currentUser.name} ({currentUser.email}) · {currentUser.roleLabel}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleSignOut()}
          className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-lg border border-mist dark:border-dark-outline-variant text-xs font-label font-semibold text-ink dark:text-dark-on-surface hover:border-danger hover:text-danger"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign out</span>
        </button>
      </header>

      {/* Appearance */}
      <section className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 flex flex-col gap-4">
        <div className="flex items-center gap-2.5">
          <Contrast className="w-5 h-5 text-electric-violet" />
          <h2 className="font-headline text-xl font-bold text-ink dark:text-dark-on-surface">
            Appearance
          </h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => {
              if (darkMode) toggleDarkMode();
            }}
            className={`p-4 rounded-xl border-2 text-left flex items-center gap-3 ${
              !darkMode ? 'border-electric-violet bg-paper' : 'border-mist dark:border-dark-outline-variant'
            }`}
          >
            <Sun className="w-5 h-5" />
            <span className="font-label text-sm font-semibold">Light Paper</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (!darkMode) toggleDarkMode();
            }}
            className={`p-4 rounded-xl border-2 text-left flex items-center gap-3 ${
              darkMode ? 'border-electric-violet bg-dark-surface-container' : 'border-mist dark:border-dark-outline-variant'
            }`}
          >
            <Moon className="w-5 h-5" />
            <span className="font-label text-sm font-semibold">Dark Mode</span>
          </button>
        </div>
      </section>

      {/* DPDP Consents & Erasure */}
      <section className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 flex flex-col gap-5">
        <div className="flex items-center gap-2.5">
          <Shield className="w-5 h-5 text-electric-violet" />
          <h2 className="font-headline text-xl font-bold text-ink dark:text-dark-on-surface">
            DPDP Consents &amp; Data Principal Requests
          </h2>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleRecordConsent('DPDP_NOTICE')}
            className="min-h-[38px] px-4 rounded-lg bg-electric-violet text-white text-xs font-label font-semibold disabled:opacity-60"
          >
            Confirm DPDP Notice
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleRecordConsent('REPO_METADATA')}
            className="min-h-[38px] px-4 rounded-lg border border-mist dark:border-dark-outline-variant text-xs font-label font-semibold"
          >
            Grant Repo Metadata Consent
          </button>
        </div>

        {consents.length > 0 && (
          <div className="divide-y divide-mist dark:divide-dark-outline-variant text-xs">
            {consents.map((c) => (
              <div key={c.id} className="py-2.5 flex items-center justify-between gap-3">
                <span className="font-mono font-semibold">{c.purpose}</span>
                <span className="font-mono text-ink-muted">
                  {c.withdrawnAt ? `Withdrawn ${c.withdrawnAt.slice(0, 10)}` : `Active since ${c.givenAt.slice(0, 10)}`}
                </span>
              </div>
            ))}
          </div>
        )}

        <div className="border-t border-mist dark:border-dark-outline-variant pt-4 flex flex-col gap-2">
          <label className="font-label text-xs font-semibold text-ink dark:text-dark-on-surface">
            Request Erasure (anonymizes mutable user_profiles; audit hash chain stays intact)
          </label>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={erasureDetails}
              onChange={(e) => setErasureDetails(e.target.value)}
              placeholder="Reason or scope for DPDP erasure request"
              className="flex-1 min-w-[220px] min-h-[38px] px-3 rounded-lg border border-mist dark:border-dark-outline-variant bg-white dark:bg-dark-surface text-xs"
            />
            <button
              type="button"
              disabled={submitting || !erasureDetails.trim()}
              onClick={() => void handleRequestErasure()}
              className="min-h-[38px] px-4 rounded-lg border border-danger/40 text-danger text-xs font-label font-semibold disabled:opacity-50"
            >
              Submit Erasure Request
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
