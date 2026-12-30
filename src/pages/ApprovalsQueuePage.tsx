import React, { useCallback, useEffect, useState } from 'react';
import { Check, Clock, RefreshCw, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiClient } from '../services/apiClient';

interface LiveApproval {
  id: string;
  action?: string;
  type?: string;
  targetType?: string;
  targetId?: string;
  requestedBy?: string;
  approverRole?: string;
  status: string;
  comment?: string | null;
  warning?: string | null;
  createdAt?: string;
}

export const ApprovalsQueuePage: React.FC = () => {
  const { apiReady, navigate, pushToast } = useApp();
  const [approvals, setApprovals] = useState<LiveApproval[]>([]);
  const [loading, setLoading] = useState(false);
  const [commentById, setCommentById] = useState<Record<string, string>>({});
  const [submittingId, setSubmittingId] = useState<string | null>(null);

  const loadApprovals = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiClient.listApprovals<{ items: LiveApproval[] }>();
      setApprovals(Array.isArray(res?.items) ? res.items : []);
    } catch (err) {
      pushToast('Approvals load failed', err instanceof Error ? err.message : 'Unable to fetch approvals', 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    if (!apiReady) return;
    void loadApprovals();
  }, [apiReady, loadApprovals]);

  const handleDecision = async (approvalId: string, decision: 'APPROVED' | 'REJECTED') => {
    setSubmittingId(approvalId);
    try {
      await apiClient.decideApproval(approvalId, {
        decision,
        comment: commentById[approvalId]?.trim() || undefined,
      });
      pushToast(`Approval ${decision.toLowerCase()}`, `Record ${approvalId}`, 'success');
      await loadApprovals();
    } catch (err) {
      pushToast('Decision failed', err instanceof Error ? err.message : 'Permission denied', 'error');
    } finally {
      setSubmittingId(null);
    }
  };

  const pendingCount = approvals.filter((a) => String(a.status).toUpperCase() === 'PENDING').length;

  return (
    <div className="p-4 lg:p-8 max-w-[1200px] w-full mx-auto flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <span className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant">
            LIVE GOVERNANCE &amp; ACCESS CONTROL
          </span>
          <h1 className="font-display text-3xl lg:text-[32px] font-bold text-ink dark:text-dark-on-surface">
            Approvals Queue
          </h1>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => navigate('review')}
            className="min-h-[38px] px-4 rounded-lg border border-mist dark:border-dark-outline-variant bg-white dark:bg-dark-surface font-label text-xs font-semibold text-ink dark:text-dark-on-surface hover:border-electric-violet"
          >
            Expert Review
          </button>
          <button
            type="button"
            onClick={() => void loadApprovals()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-lg border border-mist dark:border-dark-outline-variant bg-white dark:bg-dark-surface text-xs font-label font-semibold text-ink dark:text-dark-on-surface hover:border-electric-violet"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-spark-coral-tint text-light-on-secondary-container font-label text-xs font-semibold tabular-nums">
            <Clock className="w-3.5 h-3.5" />
            <span>{pendingCount} pending</span>
          </span>
        </div>
      </div>

      <section className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 flex flex-col gap-4">
        {approvals.length === 0 ? (
          <p className="font-body text-sm text-ink-muted py-6 text-center">
            No live approval requests in queue.
          </p>
        ) : (
          <div className="divide-y divide-mist dark:divide-dark-outline-variant">
            {approvals.map((item) => {
              const isPending = String(item.status).toUpperCase() === 'PENDING';
              return (
                <div key={item.id} className="py-4 flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-label text-sm font-semibold text-ink dark:text-dark-on-surface">
                        {item.action || item.type || 'Approval request'}
                      </p>
                      <p className="font-mono text-xs text-ink-muted">
                        Target: {item.targetType || 'RECORD'} / {item.targetId || item.id} · Role: {item.approverRole || 'CONVENER'}
                      </p>
                    </div>
                    <span className="px-2.5 py-1 rounded-md text-xs font-mono font-semibold bg-light-surface-container-low dark:bg-dark-surface-container text-ink dark:text-dark-on-surface">
                      {item.status}
                    </span>
                  </div>
                  {item.warning && (
                    <p className="text-xs font-body text-amber">{item.warning}</p>
                  )}
                  {isPending && (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={commentById[item.id] ?? ''}
                        onChange={(e) =>
                          setCommentById((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                        placeholder="Optional decision note"
                        className="flex-1 min-w-[200px] min-h-[38px] px-3 rounded-lg border border-mist dark:border-dark-outline-variant bg-white dark:bg-dark-surface text-xs text-ink dark:text-dark-on-surface"
                      />
                      <button
                        type="button"
                        disabled={submittingId === item.id}
                        onClick={() => void handleDecision(item.id, 'APPROVED')}
                        className="inline-flex items-center gap-1 min-h-[38px] px-3.5 rounded-lg bg-mint text-on-mint text-xs font-label font-semibold disabled:opacity-60"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Approve</span>
                      </button>
                      <button
                        type="button"
                        disabled={submittingId === item.id}
                        onClick={() => void handleDecision(item.id, 'REJECTED')}
                        className="inline-flex items-center gap-1 min-h-[38px] px-3.5 rounded-lg border border-danger/40 text-danger text-xs font-label font-semibold disabled:opacity-60"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Reject</span>
                      </button>
                    </div>
                  )}
                  {item.comment && (
                    <p className="text-xs font-body text-ink-muted">Note: {item.comment}</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
