import React, { useEffect, useState } from 'react';
import { ArrowLeft, Globe, Lock, Rocket, ShieldCheck } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiClient } from '../services/apiClient';

interface ShowcaseSnapshot {
  id: string;
  code: string;
  title: string;
  abstract?: string;
  category?: string;
  primaryVertical?: string;
  domain?: string;
  sdgTags?: string[];
  teamInitials?: string[];
  status?: string;
}

export const PublicShowcasePage: React.FC = () => {
  const { navigate } = useApp();
  const [items, setItems] = useState<ShowcaseSnapshot[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    void apiClient
      .listShowcase<{ items: ShowcaseSnapshot[] }>()
      .then((res) => {
        if (mounted) setItems(Array.isArray(res?.items) ? res.items : []);
      })
      .catch(() => {
        if (mounted) setItems([]);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  return (
    <div className="min-h-screen bg-paper dark:bg-dark-surface text-ink dark:text-dark-on-surface">
      <header className="border-b border-mist dark:border-dark-outline-variant bg-white/80 dark:bg-dark-surface/80 backdrop-blur sticky top-0 z-10">
        <div className="max-w-[1200px] mx-auto px-4 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-ink dark:bg-electric-violet flex items-center justify-center text-lime dark:text-white">
              <Rocket className="w-4 h-4" />
            </div>
            <span className="font-headline text-lg font-bold">IIC Launchpad Showcase</span>
          </div>
          <button
            type="button"
            onClick={() => navigate('signin')}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-lg bg-electric-violet text-white text-xs font-label font-semibold"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Sign in</span>
          </button>
        </div>
      </header>

      <main className="max-w-[1200px] mx-auto px-4 lg:px-8 py-10 flex flex-col gap-8">
        <section className="flex flex-col gap-3 max-w-2xl">
          <span className="inline-flex items-center gap-1.5 self-start px-3 py-1 rounded-md bg-mint-tint text-on-mint text-xs font-label font-semibold">
            <Globe className="w-3.5 h-3.5" />
            <span>Allow-listed Public Snapshots</span>
          </span>
          <h1 className="font-display text-3xl lg:text-5xl font-bold tracking-tight">
            Published Campus Innovations
          </h1>
          <p className="font-body text-sm sm:text-base text-ink-muted leading-relaxed">
            Projects under active IP Hold or awaiting guardian consent are strictly excluded from
            this public gallery.
          </p>
        </section>

        {loading ? (
          <p className="font-mono text-xs text-ink-muted">Loading published showcase...</p>
        ) : items.length === 0 ? (
          <div className="rounded-2xl border border-mist dark:border-dark-outline-variant bg-white dark:bg-dark-surface p-10 text-center flex flex-col items-center gap-2">
            <Lock className="w-6 h-6 text-ink-muted" />
            <p className="font-label text-sm font-semibold">No projects are currently published</p>
            <p className="font-body text-xs text-ink-muted">
              Only approved PUBLIC_SHOWCASE records with IP Hold cleared appear here.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {items.map((proj) => (
              <article
                key={proj.id}
                className="rounded-2xl border border-mist dark:border-dark-outline-variant bg-white dark:bg-dark-surface p-5 flex flex-col gap-3 shadow-sm"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-electric-violet font-semibold">
                    {proj.code}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-on-mint dark:text-mint">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Cleared</span>
                  </span>
                </div>
                <h2 className="font-title text-lg font-bold leading-snug">{proj.title}</h2>
                {proj.abstract && (
                  <p className="font-body text-sm text-ink-muted line-clamp-3">{proj.abstract}</p>
                )}
                <div className="pt-2 mt-auto flex flex-wrap gap-2 text-[11px] font-mono text-ink-muted">
                  {proj.category && <span>{proj.category}</span>}
                  {proj.primaryVertical && <span>· {proj.primaryVertical}</span>}
                </div>
              </article>
            ))}
          </div>
        )}
      </main>
    </div>
  );
};
