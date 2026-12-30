import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BadgeCheck,
  Edit3,
  Lock,
  PlusCircle,
  RefreshCw,
  Rocket,
  Route,
  Search,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiClient } from '../services/apiClient';
import { JourneyPath } from '../components/JourneyPath';
import {
  LiveIprRequest,
  ReferenceData,
  extractErrorMessage,
  formatDateTime,
  formatShortDate,
  healthBadgeClass,
  humanizeCode,
  stageBadgeClass,
  stageProgressPct,
  stageToJourneyNumber,
} from '../utils/portalDisplay';

interface ProjectActivityEvent {
  id: string;
  eventType?: string;
  type?: string;
  summary?: string;
  actorName?: string;
  actorId?: string;
  occurredAt?: string;
  createdAt?: string;
}

export const StudentHomePage: React.FC = () => {
  const {
    currentUser,
    apiReady,
    apiActor,
    apiProjects,
    apiError,
    refreshApiSession,
    syncApiProjects,
    navigate,
    pushToast,
  } = useApp();

  const [reference, setReference] = useState<ReferenceData | null>(null);
  const [iprRequests, setIprRequests] = useState<LiveIprRequest[]>([]);
  const [activity, setActivity] = useState<ProjectActivityEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [programmeId, setProgrammeId] = useState('prog-mca');
  const [category, setCategory] = useState<'SOFTWARE' | 'HARDWARE' | 'THEORY_RESEARCH' | 'SERVICE_BUSINESS'>('SOFTWARE');
  const [primaryVertical, setPrimaryVertical] = useState('INNOVATION');
  const [abstract, setAbstract] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const loadHomeData = useCallback(async () => {
    if (!apiReady) return;
    setLoading(true);
    setLoadError(null);
    try {
      const [refRes, iprRes] = await Promise.all([
        apiClient.getReference<ReferenceData>().catch(() => null),
        apiClient.listIprRequests<{ items: LiveIprRequest[] }>().catch(() => ({ items: [] })),
      ]);
      if (refRes) setReference(refRes);
      const list = Array.isArray(iprRes.items) ? iprRes.items : [];
      setIprRequests(list);

      const firstProjectId = apiProjects[0]?.id;
      if (firstProjectId) {
        const actRes = await apiClient
          .getProjectActivity<{ items: ProjectActivityEvent[] }>(firstProjectId)
          .catch(() => ({ items: [] }));
        setActivity(Array.isArray(actRes.items) ? actRes.items : []);
      } else {
        setActivity([]);
      }
    } catch (err) {
      setLoadError(extractErrorMessage(err, 'Unable to load dashboard summary.'));
    } finally {
      setLoading(false);
    }
  }, [apiReady, apiProjects]);

  useEffect(() => {
    if (apiReady) void loadHomeData();
  }, [apiReady, apiActor?.user.id, loadHomeData]);

  useEffect(() => {
    if (apiActor?.user.programmeId) {
      setProgrammeId(apiActor.user.programmeId);
    }
  }, [apiActor?.user.programmeId]);

  const userNameMap = useMemo(() => {
    const map = new Map<string, string>();
    reference?.demoAccounts.forEach((u) => map.set(u.id, u.name));
    return map;
  }, [reference]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return apiProjects.filter((p) => {
      if (categoryFilter !== 'ALL' && p.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        (p.abstract ?? '').toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
      );
    });
  }, [apiProjects, searchQuery, categoryFilter]);

  const displayedProjects = filteredProjects.slice(0, 6);
  const focusProject = apiProjects[0] || null;
  const focusIpr =
    iprRequests.find((r) => focusProject && r.projectId === focusProject.id) || iprRequests[0] || null;
  const ipHoldCount = apiProjects.filter((p) => p.ipHold).length;
  const activeIprCount = iprRequests.filter((r) => r.stage !== 'CLOSED' && r.stage !== 'WITHDRAWN').length;

  const displayName = (apiActor?.user.name || currentUser.name).split(' ')[0];

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setCreateError('Please enter a project title.');
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const created = await apiClient.createProject<{ id: string; code: string; title: string }>({
        title: title.trim(),
        abstract: abstract.trim() || 'Initial prototype vault created from Student Home.',
        category,
        programmeId,
        primaryVertical,
        domain: humanizeCode(category),
        applyMilestoneTemplate: true,
      });
      await syncApiProjects();
      setTitle('');
      setAbstract('');
      setCreateOpen(false);
      pushToast('Project vault created', `${created.code} initialized in IP Hold`, 'success');
      navigate('workspace', created.id);
    } catch (err) {
      setCreateError(extractErrorMessage(err, 'Could not create project vault.'));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="p-4 lg:p-8 max-w-[1200px] w-full mx-auto flex flex-col gap-8">
      {/* Greeting Header */}
      <section className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-3xl lg:text-[44px] lg:leading-[50px] font-bold tracking-tight text-ink dark:text-dark-on-surface">
            Welcome back, {displayName}
          </h1>
          <p className="font-body text-sm sm:text-base text-ink-muted dark:text-dark-on-surface-variant">
            {apiProjects.length} active repositories · {ipHoldCount} protected in IP Hold · {activeIprCount} open IPR requests
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-ink text-lime font-label text-xs font-semibold">
            <Lock className="w-3.5 h-3.5" />
            <span>
              {apiProjects.length > 0 && ipHoldCount === apiProjects.length
                ? 'All vaults in IP Hold'
                : `${ipHoldCount} vaults in IP Hold`}
            </span>
          </span>
          <button
            type="button"
            onClick={() => {
              if (!apiReady) void refreshApiSession();
              else {
                void syncApiProjects();
                void loadHomeData();
              }
            }}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-full bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant font-label text-xs font-semibold text-ink dark:text-dark-on-surface hover:bg-light-surface-container-low"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </section>

      {(!apiReady || apiError || loadError) && (
        <div
          role="alert"
          className="rounded-2xl bg-amber-tint dark:bg-amber-950/40 border border-amber/50 p-4 flex flex-wrap items-center justify-between gap-3 text-on-amber dark:text-amber-100"
        >
          <div className="flex items-center gap-2.5 text-sm">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{loadError || apiError || 'Connecting to live portal API...'}</span>
          </div>
          <button
            type="button"
            onClick={() => void refreshApiSession()}
            className="px-3.5 py-1.5 rounded-full bg-amber text-on-amber font-label text-xs font-semibold"
          >
            Reconnect
          </button>
        </div>
      )}

      {/* Bento Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* My Projects (8 cols) */}
        <section className="lg:col-span-8 bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 shadow-sm flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-headline text-2xl font-bold text-ink dark:text-dark-on-surface">
              My projects
            </h2>
            <button
              type="button"
              onClick={() => navigate('projects')}
              className="font-label text-sm font-semibold text-electric-violet dark:text-dark-on-primary-container hover:underline px-1 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-electric-violet rounded-md"
            >
              View all ({apiProjects.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search title or code..."
                className="w-full min-h-[38px] pl-9 pr-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-sm text-ink dark:text-dark-on-surface"
              />
            </div>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label="Filter projects by category"
              className="min-h-[38px] px-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-xs font-label font-semibold text-ink dark:text-dark-on-surface"
            >
              <option value="ALL">All Categories</option>
              <option value="SOFTWARE">Software</option>
              <option value="HARDWARE">Hardware</option>
              <option value="THEORY_RESEARCH">Theory &amp; Research</option>
              <option value="SERVICE_BUSINESS">Service / Business</option>
            </select>
          </div>

          {displayedProjects.length === 0 ? (
            <div className="p-8 rounded-xl border border-dashed border-mist dark:border-dark-outline-variant text-center text-sm text-ink-muted dark:text-dark-on-surface-variant">
              {apiProjects.length === 0
                ? 'No projects in your scope yet. Create a new project vault to begin.'
                : 'No projects match your search or category filter.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-stretch">
              {displayedProjects.map((p) => {
                const linkedIpr = iprRequests.find((r) => r.projectId === p.id);
                const pct = linkedIpr ? stageProgressPct(linkedIpr.stage) : 20;
                const barColor = p.ipHold
                  ? 'bg-electric-violet'
                  : pct >= 85
                  ? 'bg-mint'
                  : 'bg-spark-coral';
                const statusLabel = linkedIpr
                  ? humanizeCode(linkedIpr.stage)
                  : humanizeCode(p.status || 'ACTIVE');

                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => navigate('workspace', p.id)}
                    className="text-left h-full bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant rounded-2xl p-4 transition-transform duration-200 hover:-translate-y-0.5 flex flex-col justify-between gap-4 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-electric-violet"
                  >
                    <div className="flex flex-col gap-2 w-full">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-label text-[11px] font-semibold ${
                            p.ipHold ? 'bg-ink text-lime' : 'bg-mint-tint text-on-mint'
                          }`}
                        >
                          {p.ipHold ? <Lock className="w-3 h-3" /> : <BadgeCheck className="w-3 h-3" />}
                          <span>{p.ipHold ? 'IP Hold' : 'Open'}</span>
                        </span>
                        <span className="font-mono text-[11px] text-ink-muted dark:text-dark-on-surface-variant tabular-nums truncate">
                          {p.code}
                        </span>
                      </div>
                      <h3 className="font-title text-sm font-semibold text-ink dark:text-dark-on-surface line-clamp-2">
                        {p.title}
                      </h3>
                      <p className="font-body text-xs text-ink-muted dark:text-dark-on-surface-variant">
                        {humanizeCode(p.category)} · {formatShortDate(p.updatedAt)}
                      </p>
                    </div>
                    <div className="flex flex-col gap-1.5 w-full">
                      <div className="flex items-center justify-between font-mono text-[11px] text-ink dark:text-dark-on-surface tabular-nums gap-2">
                        <span className="truncate">{statusLabel}</span>
                        <span>{pct}%</span>
                      </div>
                      <div className="h-2 rounded-full bg-mist dark:bg-dark-surface-variant overflow-hidden">
                        <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Highlighted Card: Start a new project (4 cols) */}
        <section className="lg:col-span-4 bg-spark-coral text-ink rounded-2xl p-6 shadow-sm transition-transform duration-200 hover:-translate-y-0.5 flex flex-col justify-between gap-6">
          <div className="flex flex-col gap-2">
            <span className="inline-flex items-center gap-1.5 self-start px-3 py-1 rounded-full bg-ink text-lime font-label text-xs font-semibold">
              <PlusCircle className="w-3.5 h-3.5" />
              <span>New Innovation</span>
            </span>
            <h2 className="font-headline text-3xl font-bold text-ink mt-1">
              Start a new project
            </h2>
            <p className="font-body text-sm text-ink/90 leading-relaxed">
              Log a software, hardware, research, or startup venture privately in IP Hold with milestone templates.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setCreateError(null);
              setCreateOpen(true);
            }}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] w-full px-5 py-2.5 rounded-full bg-ink text-lime font-label text-sm font-semibold transition-transform duration-150 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ink"
          >
            <Rocket className="w-4 h-4" />
            <span>Create Project Vault</span>
          </button>
        </section>

        {/* IPR Journey Tile (7 cols) */}
        <section className="lg:col-span-7 bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 shadow-sm flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-headline text-2xl font-bold text-ink dark:text-dark-on-surface">
                IPR Journey
              </h2>
              <p className="font-body text-sm text-ink-muted dark:text-dark-on-surface-variant">
                {focusIpr
                  ? `${focusIpr.code} · ${humanizeCode(focusIpr.type)} · ${humanizeCode(focusIpr.stage)}`
                  : focusProject
                  ? `${focusProject.title} · No IPR request started yet`
                  : 'Create or open a project to track IPR filings'}
              </p>
            </div>
            {focusIpr && (
              <button
                type="button"
                onClick={() => navigate('ipr', focusIpr.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-label text-xs font-semibold hover:opacity-90 ${stageBadgeClass(
                  focusIpr.stage
                )}`}
              >
                <Route className="w-3.5 h-3.5" />
                <span>Stage {stageToJourneyNumber(focusIpr.stage)} of 5</span>
              </button>
            )}
          </div>

          <JourneyPath
            stageNumber={focusIpr ? stageToJourneyNumber(focusIpr.stage) : 1}
            nextActor={focusIpr ? humanizeCode(focusIpr.stage) : 'Team'}
            compact
          />

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {focusIpr ? (
              <>
                <button
                  type="button"
                  onClick={() => navigate('editor', focusIpr.id)}
                  className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-full bg-electric-violet text-white font-label text-xs font-semibold"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Open Draft Editor</span>
                </button>
                <button
                  type="button"
                  onClick={() => navigate('ipr', focusIpr.id)}
                  className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-ink dark:text-dark-on-surface font-label text-xs font-semibold"
                >
                  <span>View IPR Details</span>
                </button>
              </>
            ) : focusProject ? (
              <button
                type="button"
                onClick={() => navigate('ipr', focusProject.id)}
                className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-full bg-electric-violet text-white font-label text-xs font-semibold"
              >
                <span>Start IPR Request</span>
              </button>
            ) : null}
          </div>
        </section>

        {/* Active IPR Requests Tile (5 cols) */}
        <section className="lg:col-span-5 bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 shadow-sm flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-headline text-xl font-bold text-ink dark:text-dark-on-surface">
              Open IPR requests
            </h2>
            <span className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant tabular-nums">
              {iprRequests.length} total
            </span>
          </div>

          {iprRequests.length === 0 ? (
            <p className="font-body text-sm text-ink-muted dark:text-dark-on-surface-variant py-4">
              No IPR requests linked to your scoped projects yet.
            </p>
          ) : (
            <ul className="divide-y divide-mist dark:divide-dark-outline-variant">
              {iprRequests.slice(0, 4).map((r) => (
                <li key={r.id} className="py-2.5 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    onClick={() => navigate('ipr', r.id)}
                    className="w-full text-left flex items-center justify-between gap-3 hover:opacity-85"
                  >
                    <div className="min-w-0">
                      <p className="font-label text-sm font-semibold text-ink dark:text-dark-on-surface truncate">
                        {r.ideaForm?.title || r.code}
                      </p>
                      <p className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant truncate">
                        {r.code} · {humanizeCode(r.type)}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 px-2.5 py-0.5 rounded-full font-label text-[11px] font-semibold ${stageBadgeClass(
                        r.stage
                      )}`}
                    >
                      {humanizeCode(r.stage)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Live Project Activity Feed (12 cols) */}
        <section className="lg:col-span-12 bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 shadow-sm flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-headline text-2xl font-bold text-ink dark:text-dark-on-surface">
                Recent activity
              </h2>
              {focusProject && (
                <p className="font-body text-xs text-ink-muted dark:text-dark-on-surface-variant">
                  Latest events for {focusProject.code} — {focusProject.title}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => navigate('monitoring')}
                className="font-label text-xs font-semibold text-electric-violet dark:text-dark-on-primary-container hover:underline"
              >
                Open Monitoring
              </button>
              <span className="text-mist dark:text-dark-outline-variant">·</span>
              <button
                type="button"
                onClick={() => navigate('understanding')}
                className="font-label text-xs font-semibold text-electric-violet dark:text-dark-on-primary-container hover:underline"
              >
                Open Understanding
              </button>
            </div>
          </div>

          {activity.length === 0 ? (
            <p className="font-body text-sm text-ink-muted dark:text-dark-on-surface-variant">
              No recent activity recorded for this project yet.
            </p>
          ) : (
            <div className="flex flex-col divide-y divide-mist dark:divide-dark-outline-variant">
              {activity.slice(0, 5).map((ev) => {
                const actorLabel =
                  ev.actorName || (ev.actorId ? userNameMap.get(ev.actorId) || ev.actorId : 'System');
                const label = ev.summary || humanizeCode(ev.eventType || ev.type || 'PROJECT_UPDATED');
                return (
                  <div key={ev.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${healthBadgeClass(
                          'ON_TRACK'
                        )}`}
                      >
                        <Activity className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="font-body text-sm text-ink dark:text-dark-on-surface truncate">
                          {actorLabel} · {label}
                        </p>
                        <p className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant">
                          {humanizeCode(ev.eventType || ev.type)}
                        </p>
                      </div>
                    </div>
                    <span className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant shrink-0 tabular-nums hidden sm:inline">
                      {formatDateTime(ev.occurredAt || ev.createdAt)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Create Project Vault Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4"
          onClick={() => setCreateOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-vault-title"
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant shadow-xl p-6 flex flex-col gap-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2
                  id="create-vault-title"
                  className="font-headline text-2xl font-bold text-ink dark:text-dark-on-surface"
                >
                  Create Project Vault
                </h2>
                <p className="font-body text-sm text-ink-muted dark:text-dark-on-surface-variant mt-1">
                  Created directly via the live portal API in private IP Hold mode.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                aria-label="Close dialog"
                className="w-9 h-9 rounded-full flex items-center justify-center text-ink-muted hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {createError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-rose-tint border border-rose text-on-rose text-xs font-medium"
              >
                {createError}
              </div>
            )}

            <form onSubmit={handleCreate} className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label className="font-label text-sm font-semibold text-ink dark:text-dark-on-surface">
                  Project title
                </label>
                <input
                  required
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Cold-Chain Crate Sensor & Firmware"
                  className="min-h-[44px] w-full px-3.5 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-sm text-ink dark:text-dark-on-surface focus:border-electric-violet focus:outline-none focus:ring-[3px] focus:ring-electric-violet/25"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className="font-label text-sm font-semibold text-ink dark:text-dark-on-surface">
                    Programme
                  </label>
                  <select
                    value={programmeId}
                    onChange={(e) => setProgrammeId(e.target.value)}
                    className="min-h-[44px] w-full px-3.5 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-sm text-ink dark:text-dark-on-surface focus:border-electric-violet focus:outline-none"
                  >
                    {(reference?.programmes?.length
                      ? reference.programmes
                      : [
                          { id: 'prog-bba', code: 'BBA', name: 'BBA' },
                          { id: 'prog-bca', code: 'BCA', name: 'BCA' },
                          { id: 'prog-baeco', code: 'BAECO', name: 'BAECO' },
                          { id: 'prog-mca', code: 'MCA', name: 'MCA' },
                          { id: 'prog-pgdm', code: 'PGDM', name: 'PGDM' },
                        ]
                    ).map((pr) => (
                      <option key={pr.id} value={pr.id}>
                        {pr.code} — {pr.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="font-label text-sm font-semibold text-ink dark:text-dark-on-surface">
                    Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) =>
                      setCategory(
                        e.target.value as 'SOFTWARE' | 'HARDWARE' | 'THEORY_RESEARCH' | 'SERVICE_BUSINESS'
                      )
                    }
                    className="min-h-[44px] w-full px-3.5 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-sm text-ink dark:text-dark-on-surface focus:border-electric-violet focus:outline-none"
                  >
                    <option value="SOFTWARE">Software</option>
                    <option value="HARDWARE">Hardware</option>
                    <option value="THEORY_RESEARCH">Theory &amp; Research</option>
                    <option value="SERVICE_BUSINESS">Service / Business</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="font-label text-sm font-semibold text-ink dark:text-dark-on-surface">
                  Primary vertical
                </label>
                <select
                  value={primaryVertical}
                  onChange={(e) => setPrimaryVertical(e.target.value)}
                  className="min-h-[44px] w-full px-3.5 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-sm text-ink dark:text-dark-on-surface focus:border-electric-violet focus:outline-none"
                >
                  {(reference?.verticals?.length
                    ? reference.verticals
                    : [
                        { id: 'vert-innovation', code: 'INNOVATION', name: 'Innovation & Prototyping' },
                        { id: 'vert-startup', code: 'STARTUP', name: 'Startup & Entrepreneurship' },
                        { id: 'vert-ipr', code: 'IPR', name: 'Intellectual Property Rights' },
                        { id: 'vert-rd', code: 'RD', name: 'Research & Development' },
                      ]
                  ).map((v) => (
                    <option key={v.id} value={v.code}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="font-label text-sm font-semibold text-ink dark:text-dark-on-surface">
                  Short abstract
                </label>
                <textarea
                  rows={3}
                  value={abstract}
                  onChange={(e) => setAbstract(e.target.value)}
                  placeholder="Describe the core technical problem and prototype approach..."
                  className="w-full p-3.5 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-sm text-ink dark:text-dark-on-surface focus:border-electric-violet focus:outline-none focus:ring-[3px] focus:ring-electric-violet/25"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="min-h-[44px] px-5 rounded-full border border-mist dark:border-dark-outline-variant font-label text-sm font-semibold text-ink dark:text-dark-on-surface hover:bg-light-surface-container-low"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="min-h-[44px] px-6 rounded-full bg-electric-violet text-white font-label text-sm font-semibold hover:-translate-y-0.5 transition-transform disabled:opacity-60"
                >
                  {creating ? 'Creating...' : 'Create Vault'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
