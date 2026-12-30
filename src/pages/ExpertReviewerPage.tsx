import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  CheckCircle2,
  GitCompareArrows,
  Hourglass,
  Lock,
  MessageSquarePlus,
  RefreshCw,
  Undo2,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiClient } from '../services/apiClient';
import {
  LiveIprRequest,
  ReferenceData,
  extractErrorMessage,
  formatDateTime,
  getInitials,
  humanizeCode,
  stageBadgeClass,
} from '../utils/portalDisplay';

interface DiffToken {
  type: 'same' | 'add' | 'remove';
  text: string;
}

interface SectionDiff {
  sectionKey: string;
  changed: boolean;
  previousText: string;
  currentText: string;
  tokens: DiffToken[];
}

interface LiveComment {
  id: string;
  authorId?: string;
  createdBy?: string;
  refType?: string;
  refId?: string;
  body: string;
  createdAt?: string;
}

interface IprDetailPayload {
  request: LiveIprRequest;
  reviews: Array<{
    id: string;
    reviewerId?: string;
    reviewerRole?: string;
    decision?: string;
    comment?: string;
    createdAt?: string;
  }>;
}

type QueueFilter = 'ALL' | 'NEEDS_REVIEW' | 'APPROVED' | 'FILED';

export const ExpertReviewerPage: React.FC = () => {
  const {
    activeProjectId,
    setActiveProjectId,
    apiReady,
    apiActor,
    navigate,
    pushToast,
  } = useApp();

  const [reference, setReference] = useState<ReferenceData | null>(null);
  const [requests, setRequests] = useState<LiveIprRequest[]>([]);
  const [queueFilter, setQueueFilter] = useState<QueueFilter>('ALL');
  const [selectedId, setSelectedId] = useState<string>('');
  const [detail, setDetail] = useState<IprDetailPayload | null>(null);
  const [diffs, setDiffs] = useState<SectionDiff[]>([]);
  const [comments, setComments] = useState<LiveComment[]>([]);
  const [activeKey, setActiveKey] = useState<string>('');
  const [decisionComment, setDecisionComment] = useState('');
  const [newNoteText, setNewNoteText] = useState('');
  const [showAddNote, setShowAddNote] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!apiReady) return;
    void apiClient.getReference<ReferenceData>().then(setReference).catch(() => null);
  }, [apiReady]);

  const loadQueue = useCallback(async () => {
    if (!apiReady) return;
    try {
      const res = await apiClient.listIprRequests<{ items: LiveIprRequest[] }>();
      const items = Array.isArray(res.items) ? res.items : [];
      setRequests(items);
      setSelectedId((prev) => {
        if (prev && items.some((r) => r.id === prev)) return prev;
        const exact = items.find((r) => r.id === activeProjectId);
        if (exact) return exact.id;
        const byProject = items.find((r) => r.projectId === activeProjectId);
        if (byProject) return byProject.id;
        const submitted = items.find((r) => r.stage.includes('SUBMITTED'));
        return submitted?.id || items[0]?.id || '';
      });
    } catch (err) {
      setError(extractErrorMessage(err, 'Unable to load review queue.'));
    }
  }, [apiReady, activeProjectId]);

  const loadReviewData = useCallback(async (iprId: string) => {
    if (!apiReady || !iprId) return;
    setLoading(true);
    setError(null);
    try {
      const [det, diffRes] = await Promise.all([
        apiClient.getIprRequest<IprDetailPayload>(iprId),
        apiClient.compareIprDrafts<{ diffs: SectionDiff[] }>(iprId).catch(() => ({ diffs: [] })),
      ]);
      setDetail(det);
      const diffList = Array.isArray(diffRes.diffs) ? diffRes.diffs : [];
      setDiffs(diffList);
      setActiveKey((prev) => {
        if (prev && diffList.some((d) => d.sectionKey === prev)) return prev;
        const changed = diffList.find((d) => d.changed);
        return changed?.sectionKey || diffList[0]?.sectionKey || '';
      });

      const projRes = await apiClient
        .getProject<{ comments: LiveComment[] }>(det.request.projectId)
        .catch(() => ({ comments: [] }));
      const allComments = Array.isArray(projRes.comments) ? projRes.comments : [];
      setComments(allComments.filter((c) => !c.refId || c.refId === iprId || c.refType === 'PROJECT'));
    } catch (err) {
      setDetail(null);
      setDiffs([]);
      setComments([]);
      setError(extractErrorMessage(err, 'Unable to load draft comparison for review.'));
    } finally {
      setLoading(false);
    }
  }, [apiReady]);

  useEffect(() => {
    if (apiReady) void loadQueue();
  }, [apiReady, apiActor?.user.id, loadQueue]);

  useEffect(() => {
    if (apiReady && selectedId) void loadReviewData(selectedId);
  }, [apiReady, selectedId, loadReviewData]);

  const userMap = useMemo(() => {
    const map = new Map<string, string>();
    reference?.demoAccounts.forEach((u) => map.set(u.id, u.name));
    return map;
  }, [reference]);

  const filteredQueue = useMemo(() => {
    return requests.filter((r) => {
      if (queueFilter === 'NEEDS_REVIEW') return r.stage.includes('SUBMITTED');
      if (queueFilter === 'APPROVED') return r.stage.includes('APPROVED') || r.stage.includes('ACCEPTED') || r.stage === 'FILING_READY';
      if (queueFilter === 'FILED') return r.stage === 'FILED' || r.stage === 'CLOSED';
      return true;
    });
  }, [requests, queueFilter]);

  const req = detail?.request || null;
  const activeDiff = diffs.find((d) => d.sectionKey === activeKey) || diffs[0] || null;
  const changedCount = diffs.filter((d) => d.changed).length;

  const decisionPair = useMemo(() => {
    if (!req) return null;
    if (req.stage === 'IDEA_SUBMITTED') {
      return { approve: 'APPROVE_IDEA', approveLabel: 'Approve Idea', ret: 'RETURN_IDEA', retLabel: 'Return Idea' };
    }
    if (req.stage === 'DRAFT1_SUBMITTED') {
      return { approve: 'ACCEPT_DRAFT1', approveLabel: 'Accept Draft 1', ret: 'RETURN_DRAFT1', retLabel: 'Return Draft 1' };
    }
    if (req.stage === 'DRAFT2_SUBMITTED') {
      return { approve: 'APPROVE_DRAFT2', approveLabel: 'Approve & Seal Draft 2', ret: 'RETURN_DRAFT2', retLabel: 'Return for Revision' };
    }
    return null;
  }, [req]);

  const handleDecision = async (kind: 'approve' | 'return') => {
    if (!req || !decisionPair) return;
    if (!decisionComment.trim()) {
      setError('Decision comment is required for both Approve and Return actions.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const transition = kind === 'approve' ? decisionPair.approve : decisionPair.ret;
      await apiClient.transitionIpr(req.id, transition, { comment: decisionComment.trim() });
      setDecisionComment('');
      pushToast('Review recorded', `${req.code} · ${humanizeCode(transition)}`, 'success');
      await loadQueue();
      await loadReviewData(req.id);
    } catch (err) {
      setError(extractErrorMessage(err, 'Review decision rejected by role permissions or stage guard.'));
    } finally {
      setBusy(false);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!req || !newNoteText.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await apiClient.addComment({
        projectId: req.projectId,
        refType: 'IPR_REQUEST',
        refId: req.id,
        body: `[${humanizeCode(activeDiff?.sectionKey || 'General')}] ${newNoteText.trim()}`,
      });
      setNewNoteText('');
      setShowAddNote(false);
      pushToast('Note added', 'Anchored to review thread', 'success');
      await loadReviewData(req.id);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to post anchored note.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-4 lg:p-8 max-w-[1200px] w-full mx-auto flex flex-col gap-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav className="flex items-center gap-2 font-label text-xs font-semibold text-ink-muted">
          <button type="button" onClick={() => navigate('approvals')} className="hover:text-ink dark:hover:text-dark-on-surface">
            Approvals
          </button>
          <span aria-hidden="true">/</span>
          <span className="font-mono text-ink dark:text-dark-on-surface">{req?.code || 'Review'}</span>
        </nav>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={queueFilter}
            onChange={(e) => setQueueFilter(e.target.value as QueueFilter)}
            aria-label="Filter review queue"
            className="min-h-[38px] px-3 rounded-xl bg-white dark:bg-dark-surface border border-mist text-xs font-label font-semibold"
          >
            <option value="ALL">All ({requests.length})</option>
            <option value="NEEDS_REVIEW">Needs Review</option>
            <option value="APPROVED">Approved</option>
            <option value="FILED">Filed</option>
          </select>
          <select
            value={selectedId}
            onChange={(e) => {
              setSelectedId(e.target.value);
              setActiveProjectId(e.target.value);
            }}
            aria-label="Select submission"
            className="min-h-[38px] px-3 rounded-xl bg-white dark:bg-dark-surface border border-mist text-xs font-label font-semibold max-w-xs"
          >
            {filteredQueue.map((r) => (
              <option key={r.id} value={r.id}>
                {r.code} — {humanizeCode(r.stage)}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => selectedId && void loadReviewData(selectedId)}
            className="inline-flex items-center justify-center min-h-[38px] px-3 rounded-xl bg-white dark:bg-dark-surface border border-mist"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="p-4 rounded-2xl bg-rose-tint border border-rose text-on-rose text-sm flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError(null)} className="text-xs font-semibold underline">
            Dismiss
          </button>
        </div>
      )}

      {loading && !req ? (
        <div className="p-10 rounded-2xl bg-white dark:bg-dark-surface border border-mist text-center text-sm text-ink-muted">
          Loading draft comparison...
        </div>
      ) : !req ? (
        <div className="p-10 rounded-2xl bg-white dark:bg-dark-surface border border-dashed border-mist text-center text-sm text-ink-muted">
          No IPR submissions available to review in your scope.
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-ink text-lime font-label text-xs font-semibold">
                  <Lock className="w-3.5 h-3.5" />
                  <span>Protected until filing</span>
                </span>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-spark-coral-tint text-light-on-secondary-container font-label text-xs font-semibold">
                  <GitCompareArrows className="w-3.5 h-3.5" />
                  <span>{changedCount} changed section{changedCount === 1 ? '' : 's'}</span>
                </span>
                <span className={`px-3 py-1 rounded-full font-label text-xs font-semibold ${stageBadgeClass(req.stage)}`}>
                  {humanizeCode(req.stage)}
                </span>
              </div>
              <h1 className="font-display text-3xl lg:text-[32px] font-bold text-ink dark:text-dark-on-surface">
                {req.ideaForm?.title || req.code}
              </h1>
            </div>

            <div className="flex items-center gap-2 shrink-0 text-xs font-label font-semibold">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-tint text-on-rose">
                <span className="w-2 h-2 rounded-full bg-rose" />
                Removed
              </span>
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-lime text-on-lime">
                <span className="w-2 h-2 rounded-full bg-ink" />
                Added
              </span>
            </div>
          </div>

          {/* Section Tabs */}
          {diffs.length > 0 && (
            <div className="border-b border-mist dark:border-dark-outline-variant flex items-center gap-2 overflow-x-auto" role="tablist">
              {diffs.map((d) => {
                const active = d.sectionKey === activeDiff?.sectionKey;
                return (
                  <button
                    key={d.sectionKey}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveKey(d.sectionKey)}
                    className={`min-h-[42px] px-4 py-2 font-label text-xs font-semibold border-b-2 whitespace-nowrap flex items-center gap-1.5 ${
                      active
                        ? 'text-electric-violet border-electric-violet'
                        : 'text-ink-muted border-transparent hover:text-ink dark:hover:text-dark-on-surface'
                    }`}
                  >
                    <span>{humanizeCode(d.sectionKey)}</span>
                    {d.changed && <span className="w-1.5 h-1.5 rounded-full bg-spark-coral" />}
                  </button>
                );
              })}
            </div>
          )}

          {/* Main Split */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-8 flex flex-col gap-6">
              {!activeDiff ? (
                <div className="p-8 rounded-2xl bg-white dark:bg-dark-surface border border-mist text-sm text-ink-muted text-center">
                  No draft versions available to compare yet. Open Draft Editor to save Draft 1.
                </div>
              ) : (
                <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <article className="bg-white dark:bg-dark-surface border border-mist rounded-2xl p-4 shadow-sm flex flex-col gap-3">
                    <div className="flex items-center justify-between pb-2.5 border-b border-mist">
                      <span className="font-headline text-sm font-bold">Draft 1 · Baseline</span>
                      <span className="px-2 py-0.5 rounded-full bg-light-surface-container-low font-label text-[11px] font-semibold text-ink-muted">
                        Previous
                      </span>
                    </div>
                    <p className="font-body text-sm leading-relaxed">
                      {(activeDiff.tokens ?? []).filter((t) => t.type !== 'add').length === 0 ? (
                        <span className="text-ink-muted">{activeDiff.previousText || 'Empty baseline section.'}</span>
                      ) : (
                        activeDiff.tokens
                          .filter((tok) => tok.type !== 'add')
                          .map((tok, i) =>
                            tok.type === 'remove' ? (
                              <del key={i} className="bg-rose-tint text-on-rose px-1 rounded mr-1">
                                {tok.text}
                              </del>
                            ) : (
                              <span key={i} className="mr-1">{tok.text}</span>
                            )
                          )
                      )}
                    </p>
                  </article>

                  <article className="bg-white dark:bg-dark-surface border-2 border-electric-violet/40 rounded-2xl p-4 shadow-sm flex flex-col gap-3">
                    <div className="flex items-center justify-between pb-2.5 border-b border-mist">
                      <span className="font-headline text-sm font-bold">Latest Draft</span>
                      <span className="px-2 py-0.5 rounded-full bg-electric-violet-tint text-light-on-primary-container font-label text-[11px] font-semibold">
                        Current
                      </span>
                    </div>
                    <p className="font-body text-sm leading-relaxed">
                      {(activeDiff.tokens ?? []).filter((t) => t.type !== 'remove').length === 0 ? (
                        <span className="text-ink-muted">{activeDiff.currentText || 'Empty current section.'}</span>
                      ) : (
                        activeDiff.tokens
                          .filter((tok) => tok.type !== 'remove')
                          .map((tok, i) =>
                            tok.type === 'add' ? (
                              <ins key={i} className="no-underline bg-lime text-on-lime px-1 rounded font-medium mr-1">
                                {tok.text}
                              </ins>
                            ) : (
                              <span key={i} className="mr-1">{tok.text}</span>
                            )
                          )
                      )}
                    </p>
                  </article>
                </section>
              )}

              {/* Anchored Comments */}
              <section className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-headline text-xl font-bold">Review Notes ({comments.length})</h2>
                  <button
                    type="button"
                    onClick={() => setShowAddNote((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container border border-mist font-label text-xs font-semibold"
                  >
                    <MessageSquarePlus className="w-3.5 h-3.5" />
                    <span>Add anchored note</span>
                  </button>
                </div>

                {showAddNote && (
                  <form onSubmit={handleAddNote} className="bg-white dark:bg-dark-surface border border-mist rounded-2xl p-4 flex flex-col gap-3">
                    <textarea
                      rows={2}
                      value={newNoteText}
                      onChange={(e) => setNewNoteText(e.target.value)}
                      placeholder={`Note for ${humanizeCode(activeDiff?.sectionKey || 'general')}...`}
                      className="w-full p-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist text-sm"
                    />
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setShowAddNote(false)} className="px-4 py-1.5 text-xs font-semibold text-ink-muted">
                        Cancel
                      </button>
                      <button type="submit" disabled={busy} className="px-4 py-1.5 rounded-full bg-electric-violet text-white text-xs font-semibold disabled:opacity-60">
                        Post note
                      </button>
                    </div>
                  </form>
                )}

                {comments.length === 0 ? (
                  <p className="text-sm text-ink-muted">No review comments recorded yet.</p>
                ) : (
                  comments.map((c) => {
                    const authorId = c.authorId || c.createdBy || '';
                    const authorName = userMap.get(authorId) || authorId || 'Reviewer';
                    return (
                      <article key={c.id} className="bg-white dark:bg-dark-surface border border-mist rounded-2xl p-4 shadow-sm flex flex-col gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="w-7 h-7 rounded-full bg-electric-violet text-white font-label text-xs font-bold flex items-center justify-center">
                            {getInitials(authorName)}
                          </span>
                          <span className="font-label text-sm font-semibold">{authorName}</span>
                          <span className="font-mono text-xs text-ink-muted">· {formatDateTime(c.createdAt)}</span>
                        </div>
                        <p className="font-body text-sm leading-relaxed whitespace-pre-wrap">{c.body}</p>
                      </article>
                    );
                  })
                )}
              </section>
            </div>

            {/* Right: Dual Approval Status & Decision */}
            <aside className="lg:col-span-4 flex flex-col gap-4">
              <section className="bg-white dark:bg-dark-surface border border-mist rounded-2xl p-5 shadow-sm flex flex-col gap-3">
                <h2 className="font-headline text-lg font-bold">Dual Approval Status</h2>
                <ul className="flex flex-col gap-2.5 text-xs">
                  <li className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2">
                      {req.draft2ExpertApproved ? (
                        <CheckCircle2 className="w-4 h-4 text-mint" />
                      ) : (
                        <Hourglass className="w-4 h-4 text-amber" />
                      )}
                      <span>IP Expert Sign-off</span>
                    </span>
                    <span className={`px-2 py-0.5 rounded-full font-semibold ${req.draft2ExpertApproved ? 'bg-mint-tint text-on-mint' : 'bg-amber-tint text-on-amber'}`}>
                      {req.draft2ExpertApproved ? 'Approved' : 'Pending'}
                    </span>
                  </li>
                  <li className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2">
                      {req.draft2CoordinatorApproved ? (
                        <CheckCircle2 className="w-4 h-4 text-mint" />
                      ) : (
                        <Hourglass className="w-4 h-4 text-amber" />
                      )}
                      <span>IPR Coordinator Sign-off</span>
                    </span>
                    <span className={`px-2 py-0.5 rounded-full font-semibold ${req.draft2CoordinatorApproved ? 'bg-mint-tint text-on-mint' : 'bg-amber-tint text-on-amber'}`}>
                      {req.draft2CoordinatorApproved ? 'Approved' : 'Pending'}
                    </span>
                  </li>
                </ul>
              </section>

              <section className="bg-white dark:bg-dark-surface border border-mist rounded-2xl p-5 shadow-sm flex flex-col gap-4">
                <h2 className="font-headline text-lg font-bold">Reviewer decision</h2>
                {!decisionPair ? (
                  <p className="text-xs text-ink-muted leading-relaxed">
                    This request is currently in <strong>{humanizeCode(req.stage)}</strong> and does not have an active review decision gate right now.
                  </p>
                ) : (
                  <>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="live-review-comment" className="font-label text-xs font-semibold">
                        Decision comment <span className="text-rose">*</span>
                      </label>
                      <textarea
                        id="live-review-comment"
                        rows={4}
                        value={decisionComment}
                        onChange={(e) => setDecisionComment(e.target.value)}
                        placeholder="Required: note what is approved or what must be revised..."
                        className="w-full rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist p-3 text-sm"
                      />
                    </div>
                    <div className="flex flex-col gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDecision('approve')}
                        className="w-full inline-flex items-center justify-center gap-2 min-h-[42px] px-5 rounded-full bg-electric-violet text-white font-label text-xs font-semibold disabled:opacity-60"
                      >
                        <BadgeCheck className="w-4 h-4" />
                        <span>{decisionPair.approveLabel}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDecision('return')}
                        className="w-full inline-flex items-center justify-center gap-2 min-h-[42px] px-5 rounded-full bg-rose-tint border border-rose text-on-rose font-label text-xs font-semibold disabled:opacity-60"
                      >
                        <Undo2 className="w-4 h-4" />
                        <span>{decisionPair.retLabel}</span>
                      </button>
                    </div>
                  </>
                )}
              </section>
            </aside>
          </div>
        </>
      )}
    </div>
  );
};
