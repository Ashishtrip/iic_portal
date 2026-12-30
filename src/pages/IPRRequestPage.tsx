import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  CheckCircle2,
  FileText,
  Gavel,
  Hourglass,
  Lock,
  Plus,
  RefreshCw,
  Route,
  Upload,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiClient } from '../services/apiClient';
import { JourneyPath } from '../components/JourneyPath';
import { SealStamp } from '../components/SealStamp';
import { shortHash } from '../utils/crypto';
import {
  LiveIprRequest,
  ReferenceData,
  extractErrorMessage,
  formatDateTime,
  formatShortDate,
  getInitials,
  humanizeCode,
  stageBadgeClass,
  stageToJourneyNumber,
} from '../utils/portalDisplay';

interface LiveDraftMeta {
  id: string;
  draftNo: number;
  status?: string;
  optimisticVersion?: number;
  contentHash?: string | null;
  updatedAt?: string;
}

interface LiveInventor {
  id: string;
  userId?: string | null;
  externalName?: string | null;
  externalEmail?: string | null;
  contribution?: string;
  confirmedAt?: string | null;
  confirmedHash?: string | null;
}

interface LiveReview {
  id: string;
  reviewerId?: string;
  reviewerRole?: string;
  decision?: string;
  comment?: string;
  stage?: string;
  createdAt?: string;
}

interface IprDetailPayload {
  request: LiveIprRequest;
  drafts: LiveDraftMeta[];
  inventors: LiveInventor[];
  reviews: LiveReview[];
}

interface LiveDeadlineItem {
  ruleId: string;
  label: string;
  dueDate: string;
  daysRemaining: number;
  overdue: boolean;
  stale: boolean;
  verificationStatus: string;
}

interface LiveFeeItem {
  id: string;
  formCode: string;
  label: string;
  amountInr: number;
  verificationStatus: string;
}

const STAGE_ACTIONS: Record<string, Array<{ name: string; label: string; primary?: boolean }>> = {
  DRAFT_IDEA: [{ name: 'SUBMIT_IDEA', label: 'Submit Idea Form', primary: true }],
  IDEA_RETURNED: [{ name: 'SUBMIT_IDEA', label: 'Resubmit Idea Form', primary: true }],
  IDEA_SUBMITTED: [
    { name: 'APPROVE_IDEA', label: 'Approve Idea', primary: true },
    { name: 'RETURN_IDEA', label: 'Return Idea' },
  ],
  IDEA_APPROVED: [{ name: 'SUBMIT_DRAFT1', label: 'Submit Draft 1', primary: true }],
  DRAFT1_RETURNED: [{ name: 'SUBMIT_DRAFT1', label: 'Resubmit Draft 1', primary: true }],
  DRAFT1_SUBMITTED: [
    { name: 'ACCEPT_DRAFT1', label: 'Accept Draft 1', primary: true },
    { name: 'RETURN_DRAFT1', label: 'Return Draft 1' },
  ],
  DRAFT1_ACCEPTED: [{ name: 'SUBMIT_DRAFT2', label: 'Submit Draft 2', primary: true }],
  DRAFT2_RETURNED: [{ name: 'SUBMIT_DRAFT2', label: 'Resubmit Draft 2', primary: true }],
  DRAFT2_SUBMITTED: [
    { name: 'APPROVE_DRAFT2', label: 'Approve Draft 2', primary: true },
    { name: 'RETURN_DRAFT2', label: 'Return Draft 2' },
  ],
  DRAFT2_APPROVED: [{ name: 'MARK_FILING_READY', label: 'Mark Filing Ready', primary: true }],
};

export const IPRRequestPage: React.FC = () => {
  const {
    activeProjectId,
    setActiveProjectId,
    apiReady,
    apiActor,
    apiProjects,
    apiError,
    refreshApiSession,
    navigate,
    pushToast,
  } = useApp();

  const [reference, setReference] = useState<ReferenceData | null>(null);
  const [requests, setRequests] = useState<LiveIprRequest[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [detail, setDetail] = useState<IprDetailPayload | null>(null);
  const [deadlines, setDeadlines] = useState<LiveDeadlineItem[]>([]);
  const [fees, setFees] = useState<LiveFeeItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [commentNote, setCommentNote] = useState('');

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newProjectId, setNewProjectId] = useState('');
  const [newType, setNewType] = useState<'PATENT' | 'COPYRIGHT' | 'DESIGN' | 'TRADEMARK'>('COPYRIGHT');
  const [newTitle, setNewTitle] = useState('');
  const [newProblem, setNewProblem] = useState('');
  const [newSolution, setNewSolution] = useState('');
  const [newNovelty, setNewNovelty] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    if (!apiReady) return;
    void apiClient.getReference<ReferenceData>().then(setReference).catch(() => null);
  }, [apiReady]);

  const loadList = useCallback(async () => {
    if (!apiReady) return;
    try {
      const res = await apiClient.listIprRequests<{ items: LiveIprRequest[] }>();
      const items = Array.isArray(res.items) ? res.items : [];
      setRequests(items);
      setSelectedId((prev) => {
        if (prev && items.some((r) => r.id === prev)) return prev;
        const byExact = items.find((r) => r.id === activeProjectId);
        if (byExact) return byExact.id;
        const byProject = items.find((r) => r.projectId === activeProjectId);
        if (byProject) return byProject.id;
        return items[0]?.id || '';
      });
    } catch (err) {
      setActionError(extractErrorMessage(err, 'Unable to load IPR requests.'));
    }
  }, [apiReady, activeProjectId]);

  const loadDetail = useCallback(
    async (iprId: string) => {
      if (!apiReady || !iprId) return;
      setLoading(true);
      setActionError(null);
      try {
        const [det, dl] = await Promise.all([
          apiClient.getIprRequest<IprDetailPayload>(iprId),
          apiClient
            .getIprDeadlines<{ deadlines: LiveDeadlineItem[]; fees: LiveFeeItem[] }>(iprId)
            .catch(() => ({ deadlines: [], fees: [] })),
        ]);
        setDetail(det);
        setDeadlines(Array.isArray(dl.deadlines) ? dl.deadlines : []);
        setFees(Array.isArray(dl.fees) ? dl.fees : []);
      } catch (err) {
        setDetail(null);
        setDeadlines([]);
        setFees([]);
        setActionError(extractErrorMessage(err, 'Unable to load IPR request details.'));
      } finally {
        setLoading(false);
      }
    },
    [apiReady]
  );

  useEffect(() => {
    if (apiReady) void loadList();
  }, [apiReady, apiActor?.user.id, loadList]);

  useEffect(() => {
    if (apiReady && selectedId) void loadDetail(selectedId);
  }, [apiReady, selectedId, loadDetail]);

  useEffect(() => {
    if (apiProjects.length > 0 && !newProjectId) {
      setNewProjectId(apiProjects[0].id);
    }
  }, [apiProjects, newProjectId]);

  const userMap = useMemo(() => {
    const map = new Map<string, string>();
    reference?.demoAccounts.forEach((u) => map.set(u.id, u.name));
    return map;
  }, [reference]);

  const req = detail?.request || null;
  const inventors = detail?.inventors ?? [];
  const drafts = detail?.drafts ?? [];
  const reviews = detail?.reviews ?? [];
  const confirmedCount = inventors.filter((i) => Boolean(i.confirmedAt)).length;
  const actions = req ? STAGE_ACTIONS[req.stage] ?? [] : [];

  const handleTransition = async (transitionName: string) => {
    if (!req) return;
    if (transitionName.startsWith('RETURN_') && !commentNote.trim()) {
      setActionError('Please enter a rationale comment before returning this request.');
      return;
    }
    setBusy(true);
    setActionError(null);
    try {
      await apiClient.transitionIpr(req.id, transitionName, {
        comment: commentNote.trim() || undefined,
      });
      setCommentNote('');
      pushToast('Stage updated', `${req.code} · ${humanizeCode(transitionName)}`, 'success');
      await loadList();
      await loadDetail(req.id);
    } catch (err) {
      setActionError(extractErrorMessage(err, 'Transition blocked by workflow guard or role permissions.'));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmInventor = async (inventorId: string) => {
    if (!req) return;
    setBusy(true);
    setActionError(null);
    try {
      await apiClient.confirmInventor(req.id, inventorId);
      pushToast('Inventor confirmed', 'Cryptographic confirmation recorded', 'success');
      await loadDetail(req.id);
    } catch (err) {
      setActionError(extractErrorMessage(err, 'Only the named inventor can confirm their own record.'));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateIpr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjectId || !newTitle.trim() || !newProblem.trim() || !newSolution.trim()) {
      setCreateError('Select a project and fill in title, problem, and solution.');
      return;
    }
    setBusy(true);
    setCreateError(null);
    try {
      const created = await apiClient.createIprRequest<LiveIprRequest>({
        projectId: newProjectId,
        type: newType,
        ideaForm: {
          title: newTitle.trim(),
          problem: newProblem.trim(),
          solution: newSolution.trim(),
          novelty: newNovelty.trim() || 'Novel institutional prototype.',
          applications: 'Academic and industrial deployments.',
        },
      });
      setCreateOpen(false);
      setNewTitle('');
      setNewProblem('');
      setNewSolution('');
      setNewNovelty('');
      pushToast('IPR request created', `${created.code} initialized`, 'success');
      await loadList();
      setSelectedId(created.id);
      setActiveProjectId(created.id);
    } catch (err) {
      setCreateError(extractErrorMessage(err, 'Failed to create IPR request.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-4 lg:p-8 max-w-[1200px] w-full mx-auto flex flex-col gap-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-2 font-label text-xs font-semibold text-ink-muted dark:text-dark-on-surface-variant"
        >
          <button
            type="button"
            onClick={() => navigate('projects')}
            className="hover:text-ink dark:hover:text-dark-on-surface"
          >
            IPR Requests
          </button>
          <span aria-hidden="true">/</span>
          <span className="font-mono text-ink dark:text-dark-on-surface">{req?.code || '—'}</span>
        </nav>

        <div className="flex flex-wrap items-center gap-2">
          {requests.length > 0 && (
            <select
              value={selectedId}
              onChange={(e) => {
                setSelectedId(e.target.value);
                setActiveProjectId(e.target.value);
              }}
              aria-label="Select IPR request"
              className="min-h-[38px] px-3 rounded-xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-xs font-label font-semibold text-ink dark:text-dark-on-surface max-w-xs"
            >
              {requests.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.code} — {r.ideaForm?.title || humanizeCode(r.type)} ({humanizeCode(r.stage)})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => {
              setCreateError(null);
              setCreateOpen(true);
            }}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-full bg-electric-violet text-white font-label text-xs font-semibold"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Request</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (!apiReady) void refreshApiSession();
              else {
                void loadList();
                if (selectedId) void loadDetail(selectedId);
              }
            }}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-full bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant font-label text-xs font-semibold"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {(!apiReady || apiError || actionError) && (
        <div
          role="alert"
          className="rounded-2xl bg-rose-tint border border-rose p-4 flex items-center justify-between gap-3 text-on-rose text-sm"
        >
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{actionError || apiError || 'API session disconnected.'}</span>
          </div>
          {actionError && (
            <button type="button" onClick={() => setActionError(null)} className="text-xs font-semibold underline">
              Dismiss
            </button>
          )}
        </div>
      )}

      {loading && !req ? (
        <div className="p-10 rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-center text-sm text-ink-muted">
          Loading live IPR request...
        </div>
      ) : !req ? (
        <div className="p-10 rounded-2xl bg-white dark:bg-dark-surface border border-dashed border-mist dark:border-dark-outline-variant text-center text-sm text-ink-muted flex flex-col items-center gap-3">
          <p>No IPR requests available in your current scope yet.</p>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="px-5 py-2.5 rounded-full bg-electric-violet text-white font-label text-xs font-semibold"
          >
            Create First IPR Request
          </button>
        </div>
      ) : (
        <>
          {/* Header */}
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-ink text-lime font-label text-xs font-semibold">
                  <Lock className="w-3.5 h-3.5" />
                  <span>{req.officialNumber ? `Filed · ${req.officialNumber}` : 'Protected until filing'}</span>
                </span>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-electric-violet-tint dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container font-label text-xs font-semibold">
                  <Gavel className="w-3.5 h-3.5" />
                  <span>{humanizeCode(req.type)}{req.route ? ` · ${humanizeCode(req.route)}` : ''}</span>
                </span>
                <span className={`px-3 py-1 rounded-full font-label text-xs font-semibold ${stageBadgeClass(req.stage)}`}>
                  {humanizeCode(req.stage)}
                </span>
              </div>
              <h1 className="font-display text-3xl lg:text-[32px] font-bold text-ink dark:text-dark-on-surface">
                {req.ideaForm?.title || req.code}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => navigate('workspace', req.projectId)}
                className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-full bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-ink dark:text-dark-on-surface font-label text-xs font-semibold"
              >
                <FileText className="w-4 h-4" />
                <span>Workspace</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('editor', req.id)}
                className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-full bg-electric-violet text-white font-label text-xs font-semibold"
              >
                <Upload className="w-4 h-4" />
                <span>Draft Editor</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('review', req.id)}
                className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant font-label text-xs font-semibold"
              >
                <span>Open Review</span>
              </button>
            </div>
          </div>

          {req.expertMatchWarning && (
            <div className="rounded-2xl bg-amber-tint border border-amber p-4 text-on-amber text-sm flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{req.expertMatchWarning}</span>
            </div>
          )}

          {/* Journey Path */}
          <section className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 shadow-sm flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Route className="w-5 h-5 text-spark-coral" />
                <h2 className="font-headline text-xl font-bold text-ink dark:text-dark-on-surface">
                  The Journey Path
                </h2>
              </div>
              <span className="font-mono text-xs text-ink-muted tabular-nums">
                Stage {stageToJourneyNumber(req.stage)} of 5 · Updated {formatShortDate(req.updatedAt)}
              </span>
            </div>
            <JourneyPath stageNumber={stageToJourneyNumber(req.stage)} nextActor={humanizeCode(req.stage)} />
          </section>

          {/* Workflow Actions Card */}
          {actions.length > 0 && (
            <section className="rounded-2xl bg-spark-coral-tint dark:bg-dark-secondary-container border border-spark-coral p-6 flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-label text-xs font-semibold uppercase tracking-wide text-light-on-secondary-container dark:text-dark-on-secondary-container">
                    Stage transition
                  </span>
                  <h2 className="font-headline text-xl font-bold text-light-on-secondary-container dark:text-dark-on-secondary-container">
                    Current stage: {humanizeCode(req.stage)}
                  </h2>
                </div>
                <span className="font-mono text-xs text-light-on-secondary-container dark:text-dark-on-secondary-container">
                  Role-guarded server workflow
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={commentNote}
                  onChange={(e) => setCommentNote(e.target.value)}
                  placeholder="Optional note (required when returning a submission)..."
                  className="flex-1 min-w-[240px] min-h-[42px] px-3.5 rounded-xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant text-sm text-ink dark:text-dark-on-surface"
                />
                {actions.map((act) => (
                  <button
                    key={act.name}
                    type="button"
                    disabled={busy}
                    onClick={() => void handleTransition(act.name)}
                    className={`min-h-[42px] px-5 rounded-full font-label text-xs font-semibold disabled:opacity-60 ${
                      act.primary
                        ? 'bg-ink text-lime'
                        : 'bg-white dark:bg-dark-surface border border-mist text-ink dark:text-dark-on-surface'
                    }`}
                  >
                    {act.label}
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Two-Column Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 flex flex-col gap-6">
              {/* Idea Summary */}
              <section className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 shadow-sm flex flex-col gap-3">
                <h2 className="font-headline text-xl font-bold text-ink dark:text-dark-on-surface">
                  Invention Disclosure Summary
                </h2>
                <dl className="flex flex-col gap-3 text-sm">
                  <div>
                    <dt className="font-label text-xs font-semibold text-ink-muted">Problem Statement</dt>
                    <dd className="text-ink dark:text-dark-on-surface mt-0.5 leading-relaxed">
                      {req.ideaForm?.problem || 'Not provided'}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-label text-xs font-semibold text-ink-muted">Proposed Solution</dt>
                    <dd className="text-ink dark:text-dark-on-surface mt-0.5 leading-relaxed">
                      {req.ideaForm?.solution || 'Not provided'}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-label text-xs font-semibold text-ink-muted">Novelty / Differentiator</dt>
                    <dd className="text-ink dark:text-dark-on-surface mt-0.5 leading-relaxed">
                      {req.ideaForm?.novelty || 'Not provided'}
                    </dd>
                  </div>
                </dl>
              </section>

              {/* Deadlines & Fees */}
              <section className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 shadow-sm flex flex-col gap-4">
                <h2 className="font-headline text-xl font-bold text-ink dark:text-dark-on-surface">
                  Filing deadlines &amp; indicative fees
                </h2>
                {deadlines.length === 0 ? (
                  <p className="text-sm text-ink-muted">No statutory deadlines scheduled yet for this stage.</p>
                ) : (
                  <div className="divide-y divide-mist dark:divide-dark-outline-variant">
                    {deadlines.map((dl) => (
                      <div key={dl.ruleId} className="py-3 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="font-label text-sm font-semibold text-ink dark:text-dark-on-surface">{dl.label}</p>
                          <p className="font-mono text-xs text-ink-muted tabular-nums">
                            Due {dl.dueDate} · {dl.overdue ? 'Overdue' : `${dl.daysRemaining} days left`}
                          </p>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-label text-xs font-semibold ${
                            dl.stale || dl.verificationStatus === 'UNVERIFIED'
                              ? 'bg-amber-tint text-on-amber'
                              : 'bg-mint-tint text-on-mint'
                          }`}
                        >
                          {dl.stale || dl.verificationStatus === 'UNVERIFIED' ? (
                            <AlertTriangle className="w-3 h-3" />
                          ) : (
                            <BadgeCheck className="w-3 h-3" />
                          )}
                          <span>{dl.stale ? 'Verify Schedule' : humanizeCode(dl.verificationStatus)}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {fees.length > 0 && (
                  <div className="pt-3 border-t border-mist dark:border-dark-outline-variant">
                    <p className="font-label text-xs font-semibold text-ink-muted mb-2">Indicative Official Fees</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {fees.map((f) => (
                        <div
                          key={f.id}
                          className="p-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-label font-semibold text-ink dark:text-dark-on-surface truncate">{f.formCode}</p>
                            <p className="text-ink-muted truncate">{f.label}</p>
                          </div>
                          <span className="font-mono font-bold text-ink dark:text-dark-on-surface tabular-nums shrink-0">
                            ₹{f.amountInr.toLocaleString('en-IN')}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            </div>

            <div className="lg:col-span-5 flex flex-col gap-6">
              {/* Inventors */}
              <section className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 shadow-sm flex flex-col gap-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-headline text-xl font-bold text-ink dark:text-dark-on-surface">
                    Inventor confirmations
                  </h2>
                  <span className="font-mono text-xs text-ink-muted tabular-nums">
                    {confirmedCount} / {inventors.length} signed
                  </span>
                </div>
                {inventors.length === 0 ? (
                  <p className="text-sm text-ink-muted">No inventors listed yet.</p>
                ) : (
                  <ul className="flex flex-col gap-3">
                    {inventors.map((inv) => {
                      const name = inv.userId ? userMap.get(inv.userId) || inv.userId : inv.externalName || 'External';
                      return (
                        <li key={inv.id} className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="w-9 h-9 rounded-full bg-electric-violet text-white font-label text-xs font-bold flex items-center justify-center shrink-0">
                              {getInitials(name)}
                            </span>
                            <div className="min-w-0">
                              <p className="font-label text-sm font-semibold text-ink dark:text-dark-on-surface truncate">{name}</p>
                              <p className="font-body text-xs text-ink-muted truncate">{inv.contribution || 'Contributor'}</p>
                            </div>
                          </div>
                          {inv.confirmedAt ? (
                            <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-mint-tint text-on-mint font-label text-xs font-semibold">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Signed</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleConfirmInventor(inv.id)}
                              className="shrink-0 inline-flex items-center gap-1 px-3 py-1 rounded-full bg-amber-tint text-on-amber font-label text-xs font-semibold hover:opacity-90 disabled:opacity-60"
                            >
                              <Hourglass className="w-3 h-3" />
                              <span>Confirm</span>
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              {/* Seal Card */}
              <section className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 shadow-sm flex flex-col items-center text-center gap-4">
                <div className="flex items-center justify-between w-full">
                  <span className="font-headline text-xl font-bold text-ink dark:text-dark-on-surface">
                    Draft Seal
                  </span>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-mint-tint text-on-mint font-label text-xs font-semibold">
                    <BadgeCheck className="w-3.5 h-3.5" />
                    <span>{drafts.length} drafts</span>
                  </span>
                </div>

                <SealStamp
                  variant="jagged"
                  label={req.dossierHash ? 'SEALED' : 'WORKING'}
                  subLabel={humanizeCode(req.stage)}
                />

                <div className="w-full rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant p-3 flex flex-col gap-1">
                  <span className="font-label text-xs font-semibold text-ink-muted">{req.code}</span>
                  <span className="font-mono text-xs text-ink dark:text-dark-on-surface tabular-nums">
                    {req.dossierHash
                      ? `sha256:${shortHash(req.dossierHash)}`
                      : drafts[0]?.contentHash
                      ? `sha256:${shortHash(drafts[0].contentHash)}`
                      : 'Seal generated on submission'}
                  </span>
                  <span className="font-mono text-xs text-ink-muted tabular-nums">
                    {formatDateTime(req.dossierGeneratedAt || drafts[0]?.updatedAt || req.updatedAt)}
                  </span>
                </div>
              </section>

              {/* Review Log */}
              {reviews.length > 0 && (
                <section className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 shadow-sm flex flex-col gap-3">
                  <h2 className="font-headline text-lg font-bold text-ink dark:text-dark-on-surface">
                    Review History ({reviews.length})
                  </h2>
                  <ul className="divide-y divide-mist dark:divide-dark-outline-variant text-xs">
                    {reviews.map((rv) => (
                      <li key={rv.id} className="py-2.5 flex flex-col gap-0.5">
                        <span className="font-label font-semibold text-ink dark:text-dark-on-surface">
                          {humanizeCode(rv.decision)} · {rv.reviewerId ? userMap.get(rv.reviewerId) || rv.reviewerId : humanizeCode(rv.reviewerRole)}
                        </span>
                        {rv.comment && <p className="text-ink-muted">{rv.comment}</p>}
                        <span className="font-mono text-[11px] text-ink-muted">{formatDateTime(rv.createdAt)}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          </div>
        </>
      )}

      {/* Create IPR Request Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4"
          onClick={() => setCreateOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant shadow-xl p-6 flex flex-col gap-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-headline text-xl font-bold text-ink dark:text-dark-on-surface">
                  New IPR Request
                </h2>
                <p className="text-xs text-ink-muted mt-0.5">
                  Creates an invention disclosure and places the project in IP Hold.
                </p>
              </div>
              <button type="button" onClick={() => setCreateOpen(false)} className="w-8 h-8 rounded-full flex items-center justify-center text-ink-muted">
                <X className="w-4 h-4" />
              </button>
            </div>

            {createError && (
              <div className="p-3 rounded-xl bg-rose-tint border border-rose text-on-rose text-xs">{createError}</div>
            )}

            <form onSubmit={handleCreateIpr} className="flex flex-col gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select
                  value={newProjectId}
                  onChange={(e) => setNewProjectId(e.target.value)}
                  className="min-h-[42px] px-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist text-xs"
                >
                  {apiProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.title}
                    </option>
                  ))}
                </select>
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as 'PATENT' | 'COPYRIGHT' | 'DESIGN' | 'TRADEMARK')}
                  className="min-h-[42px] px-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist text-xs"
                >
                  <option value="COPYRIGHT">Copyright</option>
                  <option value="PATENT">Patent</option>
                  <option value="DESIGN">Design</option>
                  <option value="TRADEMARK">Trademark</option>
                </select>
              </div>
              <input
                required
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Invention / work title"
                className="min-h-[42px] px-3.5 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist text-sm"
              />
              <textarea
                required
                rows={2}
                value={newProblem}
                onChange={(e) => setNewProblem(e.target.value)}
                placeholder="Problem statement..."
                className="p-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist text-sm"
              />
              <textarea
                required
                rows={2}
                value={newSolution}
                onChange={(e) => setNewSolution(e.target.value)}
                placeholder="Technical solution..."
                className="p-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist text-sm"
              />
              <input
                type="text"
                value={newNovelty}
                onChange={(e) => setNewNovelty(e.target.value)}
                placeholder="Novelty / key differentiator (optional)"
                className="min-h-[42px] px-3.5 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist text-sm"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setCreateOpen(false)} className="px-4 py-2 rounded-full border border-mist text-xs font-semibold">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2 rounded-full bg-electric-violet text-white text-xs font-semibold disabled:opacity-60"
                >
                  {busy ? 'Creating...' : 'Create Request'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
