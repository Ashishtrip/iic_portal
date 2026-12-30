import React, { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, Download, Link2Off, RefreshCw, ShieldCheck } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiClient } from '../services/apiClient';
import { downloadTextFile, shortHash } from '../utils/crypto';

interface ServerAuditEvent {
  id: string;
  at: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  action: string;
  recordType: string;
  recordId: string;
  prevHash: string;
  hash: string;
  anonymised?: boolean;
}

interface ServerVerification {
  valid: boolean;
  checkedCount: number;
  brokenEventId?: string | null;
  reason?: string | null;
}

export const AuditLogPage: React.FC = () => {
  const { apiReady, pushToast } = useApp();
  const [events, setEvents] = useState<ServerAuditEvent[]>([]);
  const [verification, setVerification] = useState<ServerVerification | null>(null);
  const [loading, setLoading] = useState(false);
  const [verifying, setVerifying] = useState(false);

  const loadAudit = useCallback(async () => {
    setLoading(true);
    try {
      const [listRes, verifyRes] = await Promise.all([
        apiClient.searchAudit<{ items: ServerAuditEvent[] }>(),
        apiClient.verifyAudit<ServerVerification>(),
      ]);
      setEvents(Array.isArray(listRes?.items) ? listRes.items : []);
      setVerification(verifyRes);
    } catch (err) {
      pushToast('Audit fetch failed', err instanceof Error ? err.message : 'Unable to load ledger', 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    if (!apiReady) return;
    void loadAudit();
  }, [apiReady, loadAudit]);

  const handleVerify = async () => {
    setVerifying(true);
    try {
      const res = await apiClient.verifyAudit<ServerVerification>();
      setVerification(res);
      pushToast(
        res.valid ? 'Chain verified' : 'Chain mismatch detected',
        res.valid
          ? `All ${res.checkedCount} immutable audit rows verified.`
          : res.reason || `Broken at ${res.brokenEventId}`,
        res.valid ? 'success' : 'error'
      );
    } finally {
      setVerifying(false);
    }
  };

  const handleExportCsv = async () => {
    try {
      const csv = await apiClient.getText('/audit/export');
      downloadTextFile('iic-audit-export.csv', csv, 'text/csv');
      pushToast('Audit CSV exported', 'Downloaded live tamper-evident ledger.', 'success');
    } catch (err) {
      pushToast('Export failed', err instanceof Error ? err.message : 'Permission denied', 'error');
    }
  };

  return (
    <div className="p-4 lg:p-8 max-w-[1200px] w-full mx-auto flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <span className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant">
            IMMUTABLE APPEND-ONLY LEDGER · ZERO INLINE PII
          </span>
          <h1 className="font-display text-3xl lg:text-[32px] font-bold text-ink dark:text-dark-on-surface">
            Cryptographic Audit Log
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={verifying}
            onClick={() => void handleVerify()}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-lg bg-electric-violet text-white text-xs font-label font-semibold disabled:opacity-60"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{verifying ? 'Verifying...' : 'Verify SHA-256 Chain'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-lg border border-mist dark:border-dark-outline-variant bg-white dark:bg-dark-surface text-xs font-label font-semibold text-ink dark:text-dark-on-surface"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadAudit()}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg border border-mist dark:border-dark-outline-variant bg-white dark:bg-dark-surface text-xs font-label font-semibold text-ink dark:text-dark-on-surface"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {verification && (
        <section
          className={`rounded-2xl border p-5 flex items-center justify-between gap-4 ${
            verification.valid
              ? 'border-mint/40 bg-mint-tint/40 dark:bg-mint/10'
              : 'border-danger/40 bg-danger/10'
          }`}
        >
          <div className="flex items-center gap-3">
            {verification.valid ? (
              <BadgeCheck className="w-6 h-6 text-on-mint dark:text-mint shrink-0" />
            ) : (
              <Link2Off className="w-6 h-6 text-danger shrink-0" />
            )}
            <div>
              <p className="font-label text-sm font-bold text-ink dark:text-dark-on-surface">
                {verification.valid
                  ? `Chain intact (${verification.checkedCount} immutable events verified)`
                  : `Integrity mismatch at ${verification.brokenEventId}`}
              </p>
              <p className="font-body text-xs text-ink-muted">
                {verification.reason ||
                  'Actor display names are joined from the mutable user_profiles lookup so DPDP erasure never mutates hash-chained rows.'}
              </p>
            </div>
          </div>
        </section>
      )}

      <section className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-mist dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container font-mono text-ink-muted">
                <th className="py-3 px-4">Time (UTC)</th>
                <th className="py-3 px-4">Actor</th>
                <th className="py-3 px-4">Action</th>
                <th className="py-3 px-4">Record</th>
                <th className="py-3 px-4">Prev Hash</th>
                <th className="py-3 px-4">Digest</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-mist dark:divide-dark-outline-variant">
              {events.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 px-4 text-center text-ink-muted">
                    No audit events recorded yet.
                  </td>
                </tr>
              ) : (
                events.map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-3 px-4 font-mono whitespace-nowrap">{ev.at.slice(0, 19).replace('T', ' ')}</td>
                    <td className="py-3 px-4 font-label font-medium">
                      {ev.anonymised ? 'Erased User' : ev.actorName || ev.actorId}
                      <span className="block font-mono text-[10px] text-ink-muted">{ev.actorRole}</span>
                    </td>
                    <td className="py-3 px-4 font-mono font-semibold text-electric-violet dark:text-dark-on-primary-container">
                      {ev.action}
                    </td>
                    <td className="py-3 px-4 font-mono text-ink-muted">
                      {ev.recordType}/{ev.recordId}
                    </td>
                    <td className="py-3 px-4 font-mono text-ink-muted">{shortHash(ev.prevHash)}</td>
                    <td className="py-3 px-4 font-mono">{shortHash(ev.hash)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
