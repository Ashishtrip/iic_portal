import React, { useCallback, useEffect, useState } from 'react';
import { EyeOff, FolderArchive, PackageCheck, RefreshCw } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiClient } from '../services/apiClient';
import { downloadTextFile } from '../utils/crypto';

interface LiveMatrixDashboard {
  cachedAt?: string;
  visibleProjectsCount: number;
  hiddenProjectsTotalOnly: number;
  byProgramme: Record<string, number>;
  byCategory: Record<string, number>;
  byVertical: Record<string, number>;
  byDepartment: Record<string, number>;
  byStatus: Record<string, number>;
  mentorLoad: Array<{ mentorId: string; mentorName: string; projectCount: number }>;
  stalledProjects: Array<{
    id: string;
    code: string;
    title: string;
    programmeId: string;
    category: string;
    primaryVertical: string;
    lastActivityAt: string;
  }>;
  iprPipelineByStage: Record<string, number>;
  iprTotalInScope: number;
  iprHiddenTotalOnly: number;
}

export const ConvenerDashboardPage: React.FC = () => {
  const { pushToast, apiReady, navigate } = useApp();
  const [dashboard, setDashboard] = useState<LiveMatrixDashboard | null>(null);
  const [liveHealthTotal, setLiveHealthTotal] = useState<number>(0);
  const [liveAtRisk, setLiveAtRisk] = useState<number>(0);
  const [liveUnderstandingRuns, setLiveUnderstandingRuns] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [exporting, setExporting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [matrix, health, understanding] = await Promise.all([
        apiClient.getMatrixDashboard<LiveMatrixDashboard>(),
        apiClient
          .getHealthDashboard<{ countInScope?: number; countsByStatus?: Record<string, number> }>()
          .catch(() => null),
        apiClient
          .getUnderstandingDashboard<{ softwareProjectsWithGraph?: number }>()
          .catch(() => null),
      ]);
      setDashboard(matrix);
      if (health) {
        setLiveHealthTotal(health.countInScope ?? 0);
        setLiveAtRisk((health.countsByStatus?.AT_RISK ?? 0) + (health.countsByStatus?.STALLED ?? 0));
      }
      if (understanding) {
        setLiveUnderstandingRuns(understanding.softwareProjectsWithGraph ?? 0);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!apiReady) return;
    void loadData();
  }, [apiReady, loadData]);

  const handleGenerateEvidencePack = async () => {
    setExporting(true);
    try {
      const out = await apiClient.post<{
        exportRecord?: { id?: string };
        csvContent?: string;
        htmlContent?: string;
      }>('/exports/evidence-pack', {
        quarter: 'ALL',
        category: 'ALL',
        programmeId: 'ALL',
        verticalId: 'ALL',
        projectCategory: 'ALL',
      });
      if (out?.csvContent) {
        downloadTextFile('IIC-Evidence-Pack.csv', out.csvContent, 'text/csv');
      } else {
        downloadTextFile('IIC-Evidence-Pack.json', JSON.stringify(out, null, 2), 'application/json');
      }
      pushToast('Evidence pack exported', 'Generated from live server records (no private IPR drafts).', 'success');
    } catch (err) {
      pushToast('Export failed', err instanceof Error ? err.message : 'Could not generate evidence pack.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const deptEntries = Object.entries(dashboard?.byProgramme ?? {}).sort((a, b) => b[1] - a[1]);
  const maxDeptCount = Math.max(1, ...deptEntries.map(([, c]) => c));
  const stageEntries = Object.entries(dashboard?.iprPipelineByStage ?? {}).sort((a, b) => b[1] - a[1]);
  const maxStageCount = Math.max(1, ...stageEntries.map(([, c]) => c));

  return (
    <div className="p-4 lg:p-8 max-w-[1200px] w-full mx-auto flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <span className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant">
            LIVE SCOPED CAMPUS INNOVATION OVERVIEW
          </span>
          <h1 className="font-display text-3xl lg:text-[32px] font-bold text-ink dark:text-dark-on-surface">
            Convener Dashboard
          </h1>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant text-ink-muted dark:text-dark-on-surface-variant">
            <EyeOff className="w-4 h-4 shrink-0" />
            <span className="font-label text-xs font-semibold">
              No private IPR draft content shown
            </span>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-lg border border-mist dark:border-dark-outline-variant bg-white dark:bg-dark-surface text-xs font-label font-semibold text-ink dark:text-dark-on-surface hover:border-electric-violet disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-danger/30 bg-danger/10 p-4 text-xs font-body text-danger">
          {error}
        </div>
      )}

      {/* KPI Row — 100% live counts */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-5 flex flex-col gap-1">
          <span className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant">
            Projects in scope
          </span>
          <span className="font-display text-3xl font-bold text-ink dark:text-dark-on-surface tabular-nums">
            {dashboard?.visibleProjectsCount ?? 0}
          </span>
          <span className="font-body text-xs text-ink-muted">
            {dashboard?.hiddenProjectsTotalOnly ?? 0} restricted total-only
          </span>
        </div>

        <div className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-5 flex flex-col gap-1">
          <span className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant">
            IPR pipeline in scope
          </span>
          <span className="font-display text-3xl font-bold text-electric-violet dark:text-dark-on-primary-container tabular-nums">
            {dashboard?.iprTotalInScope ?? 0}
          </span>
          <span className="font-body text-xs text-ink-muted">
            {dashboard?.iprHiddenTotalOnly ?? 0} draft-locked total-only
          </span>
        </div>

        <div className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-5 flex flex-col gap-1">
          <span className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant">
            Monitored / at-risk
          </span>
          <span className="font-display text-3xl font-bold text-spark-coral tabular-nums">
            {liveAtRisk}
          </span>
          <button
            type="button"
            onClick={() => navigate('monitoring')}
            className="text-left font-body text-xs text-electric-violet hover:underline"
          >
            {liveHealthTotal} monitored projects
          </button>
        </div>

        <div className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-5 flex flex-col gap-1">
          <span className="font-mono text-xs text-ink-muted dark:text-dark-on-surface-variant">
            Architecture graphs
          </span>
          <span className="font-display text-3xl font-bold text-on-mint dark:text-mint tabular-nums">
            {liveUnderstandingRuns}
          </span>
          <button
            type="button"
            onClick={() => navigate('understanding')}
            className="text-left font-body text-xs text-electric-violet hover:underline"
          >
            Open Project Understanding
          </button>
        </div>
      </div>

      {/* Distribution Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 flex flex-col gap-4">
          <h2 className="font-title text-lg font-bold text-ink dark:text-dark-on-surface">
            Projects by Programme
          </h2>
          {deptEntries.length === 0 ? (
            <p className="font-body text-sm text-ink-muted">No projects in scope yet.</p>
          ) : (
            <div className="flex flex-col gap-3">
              {deptEntries.map(([prog, count]) => (
                <div key={prog} className="flex flex-col gap-1">
                  <div className="flex justify-between text-xs font-label">
                    <span className="font-semibold text-ink dark:text-dark-on-surface">{prog}</span>
                    <span className="font-mono text-ink-muted tabular-nums">{count}</span>
                  </div>
                  <div className="h-2.5 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container overflow-hidden">
                    <div
                      className="h-full bg-electric-violet rounded-md"
                      style={{ width: `${Math.max(4, Math.round((count / maxDeptCount) * 100))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 flex flex-col gap-4">
          <h2 className="font-title text-lg font-bold text-ink dark:text-dark-on-surface">
            IPR Pipeline by Stage
          </h2>
          {stageEntries.length === 0 ? (
            <p className="font-body text-sm text-ink-muted">No IPR records in scope yet.</p>
          ) : (
            <div className="flex flex-col gap-3">
              {stageEntries.map(([stage, count]) => (
                <div key={stage} className="flex flex-col gap-1">
                  <div className="flex justify-between text-xs font-label">
                    <span className="font-semibold text-ink dark:text-dark-on-surface">{stage}</span>
                    <span className="font-mono text-ink-muted tabular-nums">{count}</span>
                  </div>
                  <div className="h-2.5 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container overflow-hidden">
                    <div
                      className="h-full bg-mint rounded-md"
                      style={{ width: `${Math.max(4, Math.round((count / maxStageCount) * 100))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Mentor Load & Stalled */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 flex flex-col gap-4">
          <h2 className="font-title text-lg font-bold text-ink dark:text-dark-on-surface">
            Mentor Workload
          </h2>
          {(dashboard?.mentorLoad ?? []).length === 0 ? (
            <p className="font-body text-sm text-ink-muted">No mentor assignments recorded yet.</p>
          ) : (
            <div className="divide-y divide-mist dark:divide-dark-outline-variant">
              {(dashboard?.mentorLoad ?? []).map((m) => (
                <div key={m.mentorId} className="py-2.5 flex items-center justify-between text-sm">
                  <span className="font-label font-medium text-ink dark:text-dark-on-surface">
                    {m.mentorName}
                  </span>
                  <span className="font-mono text-xs text-ink-muted tabular-nums">
                    {m.projectCount} project{m.projectCount === 1 ? '' : 's'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl p-6 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h2 className="font-title text-lg font-bold text-ink dark:text-dark-on-surface">
              Evidence Pack Export
            </h2>
            <FolderArchive className="w-5 h-5 text-electric-violet" />
          </div>
          <p className="font-body text-sm text-ink-muted leading-relaxed">
            Generates a server-side CSV &amp; metadata dossier from live records with zero private
            IPR draft content included.
          </p>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleGenerateEvidencePack()}
            className="inline-flex items-center justify-center gap-2 self-start min-h-[42px] px-5 rounded-xl bg-electric-violet text-white text-sm font-label font-semibold hover:-translate-y-0.5 transition-transform disabled:opacity-60"
          >
            <PackageCheck className="w-4 h-4" />
            <span>{exporting ? 'Generating...' : 'Export live evidence pack'}</span>
          </button>
        </section>
      </div>
    </div>
  );
};
