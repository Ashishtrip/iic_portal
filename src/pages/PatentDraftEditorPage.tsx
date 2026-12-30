import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  Bold,
  BookOpen,
  CheckCircle2,
  Circle,
  ClipboardCheck,
  CloudCheck,
  Contrast,
  Edit3,
  FilePenLine,
  Hash,
  Info,
  Italic,
  List,
  Lock,
  Redo2,
  RefreshCw,
  Save,
  Send,
  ThumbsDown,
  ThumbsUp,
  Undo2,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiClient } from '../services/apiClient';
import {
  countReferenceNumerals,
  countWords,
  detectPromotionalTerms,
} from '../utils/crypto';
import {
  LiveIprRequest,
  extractErrorMessage,
  humanizeCode,
} from '../utils/portalDisplay';

interface TemplateSection {
  key: string;
  label: string;
  type: string;
  required?: boolean;
  maxWords?: number;
  helpText?: string;
  goodExample?: string;
  badExample?: string;
  sourceRef?: string;
  validators?: string[];
}

interface LiveDraft {
  id: string;
  requestId: string;
  draftNo: 1 | 2;
  status?: string;
  optimisticVersion: number;
  contentJson: Record<string, unknown>;
  figures?: unknown[];
  contentHash?: string | null;
}

interface DraftResponse {
  draft: LiveDraft;
  template: {
    id: string;
    version?: number;
    name?: string;
    sections: TemplateSection[];
  } | null;
}

interface ValidationIssue {
  validator: string;
  sectionKey?: string;
  severity: 'BLOCKING' | 'ADVISORY' | string;
  message: string;
}

interface ValidationResult {
  passed: boolean;
  blockingCount: number;
  advisoryCount: number;
  issues: ValidationIssue[];
  checkedAt?: string;
}

export const PatentDraftEditorPage: React.FC = () => {
  const {
    activeProjectId,
    setActiveProjectId,
    apiReady,
    apiActor,
    navigate,
    toggleDarkMode,
    currentUser,
    pushToast,
  } = useApp();

  const [requests, setRequests] = useState<LiveIprRequest[]>([]);
  const [selectedIprId, setSelectedIprId] = useState<string>('');
  const [draftNo, setDraftNo] = useState<1 | 2>(1);
  const [draft, setDraft] = useState<LiveDraft | null>(null);
  const [sections, setSections] = useState<TemplateSection[]>([]);
  const [contentMap, setContentMap] = useState<Record<string, string>>({});
  const [activeSectionKey, setActiveSectionKey] = useState<string>('');
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [savedLabel, setSavedLabel] = useState<string>('Synced with server');
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [redoStack, setRedoStack] = useState<string[]>([]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const loadRequests = useCallback(async () => {
    if (!apiReady) return;
    try {
      const res = await apiClient.listIprRequests<{ items: LiveIprRequest[] }>();
      const items = Array.isArray(res.items) ? res.items : [];
      setRequests(items);
      setSelectedIprId((prev) => {
        if (prev && items.some((r) => r.id === prev)) return prev;
        const exact = items.find((r) => r.id === activeProjectId);
        if (exact) return exact.id;
        const byProject = items.find((r) => r.projectId === activeProjectId);
        if (byProject) return byProject.id;
        return items[0]?.id || '';
      });
    } catch (err) {
      setError(extractErrorMessage(err, 'Could not load IPR requests.'));
    }
  }, [apiReady, activeProjectId]);

  const loadDraft = useCallback(async (iprId: string, num: 1 | 2) => {
    if (!apiReady || !iprId) return;
    setLoading(true);
    setError(null);
    setValidation(null);
    setDirty(false);
    try {
      const res = await apiClient.getIprDraft<DraftResponse>(iprId, num);
      setDraft(res.draft);
      const tplSections = res.template?.sections ?? [];
      setSections(tplSections);
      const raw = res.draft.contentJson ?? {};
      const normalized: Record<string, string> = {};
      for (const s of tplSections) {
        const val = raw[s.key];
        normalized[s.key] = typeof val === 'string' ? val : val ? JSON.stringify(val) : '';
      }
      Object.entries(raw).forEach(([k, v]) => {
        if (!(k in normalized)) normalized[k] = typeof v === 'string' ? v : v ? JSON.stringify(v) : '';
      });
      setContentMap(normalized);
      setActiveSectionKey((prev) =>
        prev && tplSections.some((s) => s.key === prev) ? prev : tplSections[0]?.key || ''
      );
      setUndoStack([]);
      setRedoStack([]);
      setSavedLabel(`v${res.draft.optimisticVersion} loaded`);
    } catch (err) {
      setDraft(null);
      setSections([]);
      setError(extractErrorMessage(err, 'Draft not accessible for this role or request.'));
    } finally {
      setLoading(false);
    }
  }, [apiReady]);

  useEffect(() => {
    if (apiReady) void loadRequests();
  }, [apiReady, apiActor?.user.id, loadRequests]);

  useEffect(() => {
    if (apiReady && selectedIprId) void loadDraft(selectedIprId, draftNo);
  }, [apiReady, selectedIprId, draftNo, loadDraft]);

  const currentRequest = requests.find((r) => r.id === selectedIprId) || null;
  const activeSection = useMemo(
    () => sections.find((s) => s.key === activeSectionKey) || sections[0] || null,
    [sections, activeSectionKey]
  );

  const activeText = activeSection ? contentMap[activeSection.key] || '' : '';
  const wordLimit = activeSection?.maxWords || 500;
  const wordCount = countWords(activeText);
  const overWordLimit = Boolean(activeSection?.maxWords && wordCount > activeSection.maxWords);
  const refNumeralCount = countReferenceNumerals(activeText);
  const promoTerms = detectPromotionalTerms(activeText);
  const localBlocking = (overWordLimit ? 1 : 0) + (promoTerms.length > 0 ? 1 : 0);

  const completedSectionsCount = sections.filter((s) => countWords(contentMap[s.key] || '') > 0).length;
  const readinessPct = sections.length > 0 ? Math.round((completedSectionsCount / sections.length) * 100) : 0;

  const applyChange = (nextVal: string) => {
    if (!activeSection) return;
    setUndoStack((prev) => [...prev.slice(-20), activeText]);
    setRedoStack([]);
    setContentMap((prev) => ({ ...prev, [activeSection.key]: nextVal }));
    setDirty(true);
    setSavedLabel('Unsaved changes');
  };

  const handleInsertText = (insertion: string, wrap = false) => {
    const el = textareaRef.current;
    if (!el) {
      applyChange(`${activeText}${insertion}`);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = activeText.slice(start, end);
    const replacement = wrap ? `${insertion}${selected || 'term'}${insertion}` : insertion;
    const next = activeText.slice(0, start) + replacement + activeText.slice(end);
    applyChange(next);
    window.setTimeout(() => {
      el.focus();
      const pos = start + replacement.length;
      el.setSelectionRange(pos, pos);
    }, 0);
  };

  const handleSave = async (): Promise<LiveDraft | null> => {
    if (!draft || !selectedIprId) return null;
    setSaving(true);
    setError(null);
    try {
      const updated = await apiClient.saveIprDraft<LiveDraft>(selectedIprId, draft.id, {
        contentJson: { ...draft.contentJson, ...contentMap },
        figures: draft.figures,
        expectedOptimisticVersion: draft.optimisticVersion,
      });
      setDraft(updated);
      setDirty(false);
      setSavedLabel(`Saved v${updated.optimisticVersion}`);
      pushToast('Draft saved', `Version ${updated.optimisticVersion} persisted`, 'success');
      return updated;
    } catch (err) {
      setError(extractErrorMessage(err, 'Save failed — reload to resolve version conflicts.'));
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleRunChecks = async (): Promise<ValidationResult | null> => {
    if (!selectedIprId || !draft) return null;
    setError(null);
    const currentDraft = dirty ? await handleSave() : draft;
    if (!currentDraft) return null;
    try {
      const res = await apiClient.validateIprDraft<ValidationResult>(selectedIprId, currentDraft.id);
      setValidation(res);
      pushToast(
        res.passed ? 'Validation passed' : `${res.blockingCount} blocking issue(s)`,
        `${res.advisoryCount} advisory note(s)`,
        res.passed ? 'success' : 'error'
      );
      return res;
    } catch (err) {
      setError(extractErrorMessage(err, 'Validation check failed.'));
      return null;
    }
  };

  const handleSubmit = async () => {
    if (!selectedIprId || !draft) return;
    const saved = dirty ? await handleSave() : draft;
    if (!saved) return;
    const val = await handleRunChecks();
    if (!val || !val.passed) return;
    setSaving(true);
    setError(null);
    try {
      const transition = draftNo === 1 ? 'SUBMIT_DRAFT1' : 'SUBMIT_DRAFT2';
      await apiClient.transitionIpr(selectedIprId, transition, {});
      pushToast('Submitted for review', `Draft ${draftNo} transitioned`, 'success');
      navigate('review', selectedIprId);
    } catch (err) {
      setError(extractErrorMessage(err, 'Could not submit draft for review.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-paper dark:bg-dark-background text-ink dark:text-dark-on-background">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-20 bg-white dark:bg-dark-surface border-b border-mist dark:border-dark-outline-variant px-4 lg:px-6 h-16 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => navigate('ipr', selectedIprId || activeProjectId)}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container border border-mist dark:border-dark-outline-variant font-label text-xs font-semibold shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>IPR Request</span>
          </button>
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-ink dark:bg-electric-violet flex items-center justify-center text-lime dark:text-white shrink-0">
              <FilePenLine className="w-4 h-4" />
            </div>
            <div className="min-w-0 hidden sm:block">
              <p className="font-headline text-sm font-bold truncate">
                {currentRequest?.ideaForm?.title || currentRequest?.code || 'Draft Studio'}
              </p>
              <p className="font-mono text-[11px] text-ink-muted truncate">
                {currentRequest ? `${currentRequest.code} · ${humanizeCode(currentRequest.stage)}` : 'Live Draft Editor'}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {requests.length > 0 && (
            <select
              value={selectedIprId}
              onChange={(e) => {
                setSelectedIprId(e.target.value);
                setActiveProjectId(e.target.value);
              }}
              aria-label="Switch IPR request"
              className="hidden md:block min-h-[36px] px-2.5 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist text-xs max-w-[200px]"
            >
              {requests.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.code}
                </option>
              ))}
            </select>
          )}
          <div className="flex items-center rounded-full bg-light-surface-container-low dark:bg-dark-surface-container border border-mist p-0.5 text-xs font-label font-semibold">
            {([1, 2] as const).map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setDraftNo(n)}
                className={`px-3 py-1 rounded-full ${draftNo === n ? 'bg-electric-violet text-white' : 'text-ink-muted'}`}
              >
                Draft {n}
              </button>
            ))}
          </div>
          <span className="hidden lg:inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-ink text-lime font-label text-[11px] font-semibold">
            <Lock className="w-3 h-3" />
            <span>IP Hold</span>
          </span>
          <button
            type="button"
            onClick={toggleDarkMode}
            aria-label="Toggle dark mode"
            className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container border border-mist"
          >
            <Contrast className="w-4 h-4" />
          </button>
          <span className="hidden sm:inline-flex items-center justify-center w-8 h-8 rounded-full bg-electric-violet text-white font-label text-xs font-bold">
            {currentUser.initials}
          </span>
        </div>
      </header>

      {error && (
        <div role="alert" className="mx-4 lg:mx-6 mt-4 p-3.5 rounded-2xl bg-rose-tint border border-rose text-on-rose text-sm flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => selectedIprId && void loadDraft(selectedIprId, draftNo)}
            className="inline-flex items-center gap-1 text-xs font-label font-semibold underline shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Reload
          </button>
        </div>
      )}

      {loading && !draft ? (
        <div className="flex-1 flex items-center justify-center text-sm text-ink-muted p-10">
          Loading live Draft {draftNo} template...
        </div>
      ) : !draft || !activeSection ? (
        <div className="flex-1 flex items-center justify-center text-sm text-ink-muted p-10">
          No editable draft available for the selected IPR request.
        </div>
      ) : (
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0">
          {/* LEFT: Template Sections */}
          <aside className="lg:col-span-3 bg-white dark:bg-dark-surface border-b lg:border-b-0 lg:border-r border-mist dark:border-dark-outline-variant p-4 flex flex-col gap-4">
            <div className="flex items-center justify-between px-2">
              <h2 className="font-headline text-base font-bold">Draft {draftNo} Sections</h2>
              <span className="font-mono text-xs text-ink-muted tabular-nums">
                {completedSectionsCount} / {sections.length}
              </span>
            </div>

            <nav className="flex flex-col gap-1">
              {sections.map((s) => {
                const isSelected = s.key === activeSection.key;
                const wc = countWords(contentMap[s.key] || '');
                const sectionIssues = validation?.issues.filter((i) => i.sectionKey === s.key && i.severity === 'BLOCKING') ?? [];
                return (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => {
                      setActiveSectionKey(s.key);
                      setUndoStack([]);
                      setRedoStack([]);
                    }}
                    className={`w-full text-left flex items-center justify-between gap-2 min-h-[42px] px-3 py-2 rounded-xl transition-colors ${
                      isSelected
                        ? 'bg-electric-violet-tint dark:bg-dark-primary-container border border-electric-violet/30'
                        : 'hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container border border-transparent'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {sectionIssues.length > 0 ? (
                        <Ban className="w-4 h-4 text-rose shrink-0" />
                      ) : isSelected ? (
                        <Edit3 className="w-4 h-4 text-spark-coral shrink-0" />
                      ) : wc > 0 ? (
                        <CheckCircle2 className="w-4 h-4 text-mint shrink-0" />
                      ) : (
                        <Circle className="w-4 h-4 text-ink-muted shrink-0" />
                      )}
                      <span className="font-label text-xs font-semibold truncate">{s.label}</span>
                    </span>
                    <span className="font-mono text-[11px] text-ink-muted tabular-nums shrink-0">
                      {wc}{s.maxWords ? `/${s.maxWords}` : ''}
                    </span>
                  </button>
                );
              })}
            </nav>

            <div className="mt-auto p-4 rounded-2xl bg-light-surface-container-low dark:bg-dark-surface-container border border-mist flex flex-col gap-2">
              <div className="flex items-center justify-between text-xs font-label font-semibold">
                <span>Draft {draftNo} completion</span>
                <span className="font-mono tabular-nums">{readinessPct}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-mist overflow-hidden">
                <div className="h-full bg-spark-coral rounded-full transition-all" style={{ width: `${readinessPct}%` }} />
              </div>
            </div>
          </aside>

          {/* CENTER: Editor */}
          <main className="lg:col-span-5 p-6 flex flex-col gap-4 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-mono text-xs text-ink-muted">
                  {activeSection.required ? 'REQUIRED SECTION' : 'OPTIONAL SECTION'}
                </span>
                <h1 className="font-display text-2xl sm:text-3xl font-bold">{activeSection.label}</h1>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-mono text-xs tabular-nums ${
                  overWordLimit ? 'bg-rose-tint text-on-rose' : 'bg-mint-tint text-on-mint'
                }`}
              >
                {overWordLimit ? <AlertCircle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                <span>
                  {wordCount}
                  {activeSection.maxWords ? ` / ${activeSection.maxWords}` : ''} words
                </span>
              </span>
            </div>

            <div className="flex-1 bg-white dark:bg-dark-surface border border-mist dark:border-dark-outline-variant rounded-2xl shadow-sm flex flex-col overflow-hidden min-h-[380px]">
              <div className="px-3 py-2 border-b border-mist dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container flex flex-wrap items-center gap-1">
                <button type="button" aria-label="Bold" onClick={() => handleInsertText('**', true)} className="w-9 h-9 rounded-lg inline-flex items-center justify-center hover:bg-white dark:hover:bg-dark-surface-variant">
                  <Bold className="w-4 h-4" />
                </button>
                <button type="button" aria-label="Italic" onClick={() => handleInsertText('_', true)} className="w-9 h-9 rounded-lg inline-flex items-center justify-center hover:bg-white dark:hover:bg-dark-surface-variant">
                  <Italic className="w-4 h-4" />
                </button>
                <button type="button" aria-label="Bullet" onClick={() => handleInsertText('\n• ')} className="w-9 h-9 rounded-lg inline-flex items-center justify-center hover:bg-white dark:hover:bg-dark-surface-variant">
                  <List className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleInsertText(` (${10 + (refNumeralCount + 1) * 2})`)}
                  className="h-9 px-2.5 rounded-lg inline-flex items-center gap-1 text-electric-violet font-label text-xs font-semibold hover:bg-white dark:hover:bg-dark-surface-variant"
                >
                  <Hash className="w-3.5 h-3.5" />
                  <span>Ref #</span>
                </button>
                <div className="ml-auto flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Undo"
                    disabled={undoStack.length === 0}
                    onClick={() => {
                      const prev = undoStack[undoStack.length - 1];
                      setRedoStack((r) => [...r, activeText]);
                      setUndoStack((u) => u.slice(0, -1));
                      setContentMap((m) => ({ ...m, [activeSection.key]: prev }));
                      setDirty(true);
                    }}
                    className="w-9 h-9 rounded-lg inline-flex items-center justify-center disabled:opacity-40"
                  >
                    <Undo2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Redo"
                    disabled={redoStack.length === 0}
                    onClick={() => {
                      const next = redoStack[redoStack.length - 1];
                      setUndoStack((u) => [...u, activeText]);
                      setRedoStack((r) => r.slice(0, -1));
                      setContentMap((m) => ({ ...m, [activeSection.key]: next }));
                      setDirty(true);
                    }}
                    className="w-9 h-9 rounded-lg inline-flex items-center justify-center disabled:opacity-40"
                  >
                    <Redo2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="p-6 flex-1 flex flex-col gap-3">
                <textarea
                  ref={textareaRef}
                  rows={12}
                  value={activeText}
                  onChange={(e) => applyChange(e.target.value)}
                  placeholder={`Write ${activeSection.label.toLowerCase()} following the template guidance...`}
                  className="w-full flex-1 resize-none border-0 bg-transparent p-0 font-body text-base text-ink dark:text-dark-on-surface focus:ring-0 focus:outline-none leading-relaxed"
                />
                {promoTerms.length > 0 && (
                  <div className="rounded-xl bg-rose-tint border border-rose p-3 text-on-rose text-xs">
                    Promotional term detected: <strong>&ldquo;{promoTerms[0]}&rdquo;</strong>. Replace with measurable technical language.
                  </div>
                )}
              </div>
            </div>
          </main>

          {/* RIGHT: Guidance & Live Server Validation */}
          <aside className="lg:col-span-4 bg-light-surface-container-low dark:bg-dark-surface-container-low border-t lg:border-t-0 lg:border-l border-mist dark:border-dark-outline-variant p-6 flex flex-col gap-4">
            <section className="bg-white dark:bg-dark-surface border border-mist rounded-2xl p-4 flex flex-col gap-1.5">
              <div className="flex items-center gap-2 text-electric-violet">
                <BookOpen className="w-4 h-4 shrink-0" />
                <h2 className="font-headline text-sm font-bold text-ink dark:text-dark-on-surface">
                  Template Guidance
                </h2>
              </div>
              <p className="font-body text-sm text-ink-muted leading-relaxed">
                {activeSection.helpText || 'Provide concise, verifiable technical detail.'}
              </p>
              {activeSection.sourceRef && (
                <p className="font-mono text-[11px] text-ink-muted pt-1">{activeSection.sourceRef}</p>
              )}
            </section>

            {activeSection.goodExample && (
              <section className="rounded-2xl bg-mint-tint border border-mint p-4 text-on-mint flex flex-col gap-1">
                <div className="flex items-center gap-1.5 font-label text-xs font-semibold">
                  <ThumbsUp className="w-3.5 h-3.5" />
                  <span>Good example</span>
                </div>
                <p className="font-body text-xs leading-relaxed">{activeSection.goodExample}</p>
              </section>
            )}

            {activeSection.badExample && (
              <section className="rounded-2xl bg-rose-tint border border-rose p-4 text-on-rose flex flex-col gap-1">
                <div className="flex items-center gap-1.5 font-label text-xs font-semibold">
                  <ThumbsDown className="w-3.5 h-3.5" />
                  <span>Bad example</span>
                </div>
                <p className="font-body text-xs leading-relaxed">{activeSection.badExample}</p>
              </section>
            )}

            <section className="bg-white dark:bg-dark-surface border border-mist rounded-2xl p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h2 className="font-headline text-sm font-bold">Server Validation</h2>
                <span className="font-mono text-xs text-ink-muted tabular-nums">
                  {validation ? `${validation.blockingCount} blocking` : `${localBlocking} local`}
                </span>
              </div>

              {!validation ? (
                <p className="text-xs text-ink-muted">
                  Click <strong>Run checks</strong> to validate every template rule on the server.
                </p>
              ) : validation.issues.length === 0 ? (
                <div className="flex items-center gap-2 text-xs text-on-mint bg-mint-tint p-3 rounded-xl font-medium">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>All template checks passed.</span>
                </div>
              ) : (
                <ul className="flex flex-col gap-2">
                  {validation.issues.map((issue, idx) => (
                    <li
                      key={`${issue.validator}-${idx}`}
                      className={`p-2.5 rounded-xl text-xs flex items-start gap-2 ${
                        issue.severity === 'BLOCKING'
                          ? 'bg-rose-tint text-on-rose'
                          : 'bg-amber-tint text-on-amber'
                      }`}
                    >
                      {issue.severity === 'BLOCKING' ? (
                        <Ban className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      ) : (
                        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      )}
                      <span>{issue.message}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </aside>
        </div>
      )}

      {/* Footer Bar */}
      <footer className="sticky bottom-0 z-20 bg-white dark:bg-dark-surface border-t border-mist dark:border-dark-outline-variant px-4 lg:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-ink-muted">
          <CloudCheck className={`w-4 h-4 ${dirty ? 'text-amber' : 'text-mint'}`} />
          <span className="font-mono">{savedLabel}</span>
          {wordLimit > 0 && <span className="hidden sm:inline">· Ref numerals: {refNumeralCount}</span>}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!draft || saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container border border-mist font-label text-xs font-semibold disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Saving...' : 'Save draft'}</span>
          </button>
          <button
            type="button"
            disabled={!draft || saving}
            onClick={() => void handleRunChecks()}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-full bg-white dark:bg-dark-surface border border-electric-violet text-electric-violet font-label text-xs font-semibold disabled:opacity-50"
          >
            <ClipboardCheck className="w-4 h-4" />
            <span>Run checks</span>
          </button>
          <button
            type="button"
            disabled={!draft || saving}
            onClick={() => void handleSubmit()}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-5 rounded-full bg-electric-violet text-white font-label text-xs font-semibold disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
            <span>Submit Draft {draftNo}</span>
          </button>
        </div>
      </footer>
    </div>
  );
};
