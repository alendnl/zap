"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OnMount } from "@monaco-editor/react";
import { BookOpen, CheckCircle2, ChevronDown, ChevronUp, Code2, History, Keyboard, Terminal } from "lucide-react";
import { AuthModal } from "@/components/AuthModal";
import { EditorPane } from "@/components/EditorPane";
import { ConvertToJavaButton } from "@/components/editor/ConvertToJavaButton";
import { ConvertedJavaViewer } from "@/components/editor/ConvertedJavaViewer";
import { OnScreenKeyboard, type KeyboardAction } from "@/components/OnScreenKeyboard";
import { ResizableSplitPane } from "@/components/ResizableSplitPane";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/ToastProvider";
import { SUPPORTED_LANGUAGES, getLanguageConfig, normalizeLanguageId, type SupportedLanguageId } from "@/config/languages";
import { getVerdictStyle } from "@/config/statusStyles";
import { useAuthSession } from "@/hooks/useAuthSession";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { usePythonToJava } from "@/hooks/usePythonToJava";
import { useSubmissionPolling, type UseSubmissionPollingOptions } from "@/hooks/useSubmissionPolling";
import { cn } from "@/lib/cn";
import { mergeSubmissionIntoHistory } from "@/lib/submissionHistory";
import { submissionsApi, type Submission, type SubmissionMode, type SubmissionSummary } from "@/services/submissionsApi";
import { QuestionPane, type QuestionData } from "./QuestionPane";
import { SolutionsPane } from "./SolutionsPane";
import { SubmissionDetailsModal } from "./SubmissionDetailsModal";
import { SubmissionsTab } from "./SubmissionsTab";
import { SyntaxHelperPanel } from "./SyntaxHelperPanel";
import { TestResultsViewer } from "./TestResultsViewer";
import { WorkspaceHeader } from "./WorkspaceHeader";

export interface StudentWorkspaceProps {
  question: QuestionData;
  initialSubmissions?: SubmissionSummary[];
  initialSolved?: boolean;
  onBackToCatalog?: () => void;
  contestMode?: boolean;
  hideHeader?: boolean;
  contestId?: string;
  initialCodes?: Record<string, string>;
  initialLanguage?: string;
  onCodeChange?: (language: string, code: string) => void;
  onExecute?: (mode: SubmissionMode, language: string, code: string, submittedAt?: string, timeSpentSeconds?: number) => void;
  onExecuteCode?: (mode: SubmissionMode, language: string, code: string, submittedAt?: string, timeSpentSeconds?: number) => void;
  onSend?: UseSubmissionPollingOptions["onSend"];
  onSubmissionComplete?: (sub: Submission) => void;
  preventCopyPaste?: boolean;
  enableOnScreenKeyboard?: boolean;
  enableSyntaxHelper?: boolean;
}

const draftKey = (qId: string, lang: string) => `zap.practice.draft.${qId}.${lang}`;
const readDraft = (qId: string, lang: string): string | null => {
  try { return typeof window !== "undefined" ? localStorage.getItem(draftKey(qId, lang)) : null; } catch { return null; }
};
const writeDraft = (qId: string, lang: string, code: string) => {
  try { if (typeof window !== "undefined") localStorage.setItem(draftKey(qId, lang), code); } catch {}
};
const removeDraft = (qId: string, lang: string) => {
  try { if (typeof window !== "undefined") localStorage.removeItem(draftKey(qId, lang)); } catch {}
};

function dispatchEditorKeyboardAction(editor: Parameters<OnMount>[0] | null, action: KeyboardAction) {
  if (!editor) return;
  editor.focus();
  if (action.type === "char") editor.trigger("keyboard", "type", { text: action.value });
  else if (action.type === "space") editor.trigger("keyboard", "type", { text: " " });
  else if (action.type === "enter") editor.trigger("keyboard", "type", { text: "\n" });
  else if (action.type === "tab") editor.trigger("keyboard", "tab", null);
  else if (action.type === "backspace") editor.trigger("keyboard", "deleteLeft", null);
  else if (action.type === "delete") editor.trigger("keyboard", "deleteRight", null);
  else {
    const cmd = { left: "cursorLeft", right: "cursorRight", up: "cursorUp", down: "cursorDown", home: "cursorHome", end: "cursorEnd" } as const;
    editor.trigger("keyboard", cmd[action.direction], null);
  }
}

export const StudentWorkspace: React.FC<StudentWorkspaceProps> = ({
  question, initialSubmissions, initialSolved = false, onBackToCatalog, contestMode = false, hideHeader = false,
  contestId, initialCodes, initialLanguage, onCodeChange, onExecute, onExecuteCode,
  onSend, onSubmissionComplete, preventCopyPaste = false, enableOnScreenKeyboard = false, enableSyntaxHelper = false,
}) => {
  const isPractice = !contestMode && !contestId;
  const shouldHideHeader = Boolean(contestMode || hideHeader);
  const { student, isAdmin, logout } = useAuthSession({ skipAdminCheck: !isPractice });
  const canUsePythonToJava = isPractice && isAdmin;
  // Never in a contest, also not for an admin.
  const canSeeSolutions = isPractice && isAdmin;
  const [leftTab, setLeftTab] = useState<"description" | "solutions">("description");
  const isDesktop = useMediaQuery("(min-width: 768px)", true);
  const toast = useToast();

  const availableLanguages = useMemo(() => {
    if (!question.supportedLanguages?.length) return SUPPORTED_LANGUAGES;
    const allowed = new Set<SupportedLanguageId>(question.supportedLanguages.map(normalizeLanguageId));
    const filtered = SUPPORTED_LANGUAGES.filter((cfg) => allowed.has(cfg.id));
    return filtered.length > 0 ? filtered : SUPPORTED_LANGUAGES;
  }, [question.supportedLanguages]);

  const resolveInitialLang = useCallback((): SupportedLanguageId => {
    const req = normalizeLanguageId(initialLanguage || availableLanguages[0]?.id);
    return availableLanguages.some((c) => c.id === req) ? req : (availableLanguages[0]?.id ?? "python");
  }, [availableLanguages, initialLanguage]);

  const [language, setLanguage] = useState<SupportedLanguageId>(resolveInitialLang);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [restoredNotice, setRestoredNotice] = useState<string | null>(null);
  const [selectedCaseIdx, setSelectedCaseIdx] = useState(0);
  const [customInputEnabled, setCustomInputEnabled] = useState(false);
  const [customInput, setCustomInput] = useState("");
  const [bottomTab, setBottomTab] = useState<"console" | "submissions" | "syntax" | "converted" | "keyboard">("console");
  const { isConverting, conversionResult, convert, resetConversion } = usePythonToJava();
  const [isDrawerOpen, setIsDrawerOpen] = useState(true);
  const [mobileTab, setMobileTab] = useState<"problem" | "code" | "results">("problem");
  const HISTORY_PAGE_SIZE = 20;
  const [submissionsHistory, setSubmissionsHistory] = useState<SubmissionSummary[]>(() => initialSubmissions ?? []);
  const [submissionsLoaded, setSubmissionsLoaded] = useState(Boolean(initialSubmissions));
  const [loadingSubmissions, setLoadingSubmissions] = useState(false);
  const [loadingMoreSubmissions, setLoadingMoreSubmissions] = useState(false);
  const [hasMoreSubmissions, setHasMoreSubmissions] = useState(false);
  const [solvedLocally, setSolvedLocally] = useState(initialSolved);
  const [viewingSubmission, setViewingSubmission] = useState<Submission | null>(null);
  const [loadingDetailsSubId, setLoadingDetailsSubId] = useState<string | null>(null);

  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const problemOpenedAtRef = useRef<number>(Date.now());
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const executeCbRef = useRef(onExecute ?? onExecuteCode);
  executeCbRef.current = onExecute ?? onExecuteCode;

  useEffect(() => {
    if (isDesktop || mobileTab !== "code") return undefined;
    const raf = requestAnimationFrame(() => editorRef.current?.layout());
    return () => cancelAnimationFrame(raf);
  }, [isDesktop, mobileTab]);

  const getStarter = useCallback((lang: string) => question.starterCode?.[lang] ?? getLanguageConfig(lang).starterFallback, [question.starterCode]);

  const computeInitialCodes = useCallback((): Record<string, string> => {
    const next: Record<string, string> = {};
    for (const cfg of SUPPORTED_LANGUAGES) {
      if (initialCodes?.[cfg.id] !== undefined) next[cfg.id] = initialCodes[cfg.id];
      else {
        const saved = isPractice ? readDraft(question.id, cfg.id) : null;
        next[cfg.id] = saved !== null ? saved : getStarter(cfg.id);
      }
    }
    return next;
  }, [getStarter, initialCodes, isPractice, question.id]);

  const [codes, setCodes] = useState<Record<string, string>>(computeInitialCodes);

  useEffect(() => {
    if (!initialCodes) return;
    setCodes((prev) => {
      let changed = false;
      const merged = { ...prev };
      for (const [k, v] of Object.entries(initialCodes)) {
        if (v !== undefined && merged[k] !== v) { merged[k] = v; changed = true; }
      }
      return changed ? merged : prev;
    });
  }, [initialCodes]);

  const flashNotice = useCallback((msg: string) => {
    setRestoredNotice(msg);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setRestoredNotice(null), 3200);
  }, []);
  useEffect(() => () => { if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current); }, []);

  const loadSubmissions = useCallback(async (opts?: { append?: boolean }) => {
    if (!student) return;
    const append = Boolean(opts?.append);
    if (append) setLoadingMoreSubmissions(true);
    else setLoadingSubmissions(true);
    try {
      const userId = student.id || student._id || student.email || student.studentId;
      const skip = append ? submissionsHistory.length : 0;
      const list = (await submissionsApi.list({
        questionId: question.id,
        userId,
        mode: "SUBMIT",
        contestId,
        limit: HISTORY_PAGE_SIZE,
        skip,
      })) || [];
      const submitsOnly = list.filter((s) => s.mode === "SUBMIT");
      setHasMoreSubmissions(list.length === HISTORY_PAGE_SIZE);
      setSubmissionsHistory((prev) => {
        if (!append) return submitsOnly;
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...submitsOnly.filter((item) => !seen.has(item.id))];
      });
      setSubmissionsLoaded(true);
    } catch (err) { console.error("Failed to load submissions history", err); }
    finally {
      if (append) setLoadingMoreSubmissions(false);
      else setLoadingSubmissions(false);
    }
  }, [contestId, question.id, student, submissionsHistory.length]);

  const polling = useSubmissionPolling({
    onSend,
    onComplete: (sub) => {
      if (sub.testResults?.length) {
        const failIdx = sub.testResults.findIndex((tc) => !tc.passed);
        setSelectedCaseIdx(failIdx >= 0 ? failIdx : 0);
      }
      if (sub.verdict === "ACCEPTED" && !contestId) {
        setSolvedLocally(true);
      }
      if (sub.mode === "SUBMIT" && sub.id) {
        setSubmissionsHistory((prev) =>
          mergeSubmissionIntoHistory(prev, sub, {
            userId: student?.id || "",
            userEmail: student?.email,
            contestId,
          })
        );
      }
      onSubmissionComplete?.(sub);
    },
  });

  const resetPollingRef = useRef(polling.reset);
  resetPollingRef.current = polling.reset;

  useEffect(() => {
    setSolvedLocally(initialSolved);
  }, [initialSolved]);

  useEffect(() => {
    problemOpenedAtRef.current = Date.now();
    setLeftTab("description");
    setLanguage(resolveInitialLang());
    setCodes(computeInitialCodes());
    setSelectedCaseIdx(0);
    setViewingSubmission(null);
    resetPollingRef.current();
    resetConversion();
    setSubmissionsHistory(initialSubmissions ?? []);
    setSubmissionsLoaded(Boolean(initialSubmissions));
    setHasMoreSubmissions(false);
    setSolvedLocally(initialSolved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [question.id]);

  const currentCode = codes[language] ?? getStarter(language);

  const handleCodeChange = useCallback((newCode: string) => {
    setCodes((prev) => ({ ...prev, [language]: newCode }));
    if (isPractice) writeDraft(question.id, language, newCode);
    onCodeChange?.(language, newCode);
  }, [isPractice, language, onCodeChange, question.id]);

  const handleConfirmReset = useCallback(() => {
    const template = getStarter(language);
    setCodes((prev) => ({ ...prev, [language]: template }));
    if (isPractice) removeDraft(question.id, language);
    onCodeChange?.(language, template);
    setResetConfirmOpen(false);
    const label = getLanguageConfig(language).shortLabel;
    flashNotice(`Reset ${label} code`);
    toast.info(`Reset ${label} code to starter template`);
  }, [flashNotice, getStarter, isPractice, language, onCodeChange, question.id, toast]);

  const restoreSubmissionToEditor = useCallback((sub: Submission) => {
    if (typeof sub.sourceCode !== "string") {
      toast.error("Source code could not be loaded for this submission.");
      return;
    }
    const targetLang = normalizeLanguageId(sub.language);
    setLanguage(targetLang);
    setCodes((prev) => ({ ...prev, [targetLang]: sub.sourceCode ?? "" }));
    if (isPractice) writeDraft(question.id, targetLang, sub.sourceCode);
    onCodeChange?.(targetLang, sub.sourceCode);
    setViewingSubmission(null);
    flashNotice(`Restored ${getLanguageConfig(targetLang).shortLabel} code`);
  }, [flashNotice, isPractice, onCodeChange, question.id, toast]);

  const triggerExecution = useCallback(async (mode: SubmissionMode) => {
    if (polling.isRunning) return;
    if (!student) { toast.warning("Sign in required", "Please sign in to execute code."); setAuthModalOpen(true); return; }
    const useCustom = mode === "RUN" && customInputEnabled;
    if (!useCustom || selectedCaseIdx !== -1) {
      setSelectedCaseIdx(0);
    }
    setBottomTab("console"); setIsDrawerOpen(true); setMobileTab("results");
    const now = Date.now();
    const timeSpentSeconds = Math.max(0, Math.round((now - problemOpenedAtRef.current) / 1000));
    const submittedAt = new Date(now).toISOString();
    executeCbRef.current?.(mode, language, currentCode, submittedAt, timeSpentSeconds);
    const userId = student.id || student._id || student.email || student.studentId;
    const completed = await polling.execute({
      questionId: question.id,
      language,
      mode,
      sourceCode: currentCode,
      userId,
      contestId,
      submittedAt,
      timeSpentSeconds,
      ...(useCustom ? { customInput } : {}),
    });
    if (useCustom && completed?.testResults) {
      const customIdx = completed.testResults.findIndex((tc) => tc.visibility === "CUSTOM");
      if (customIdx >= 0) setSelectedCaseIdx(customIdx);
    }
  }, [contestId, currentCode, customInput, customInputEnabled, language, polling, question.id, selectedCaseIdx, student, toast]);

  const fetchFullSub = useCallback(async (subId: string, onSuccess: (sub: Submission) => void, failMsg: string) => {
    setLoadingDetailsSubId(subId);
    try { onSuccess(await submissionsApi.get(subId)); }
    catch (err: unknown) { toast.error(err instanceof Error ? err.message : failMsg); }
    finally { setLoadingDetailsSubId(null); }
  }, [toast]);

  const handleConvertToJava = useCallback(() => {
    if (!canUsePythonToJava) return;
    setBottomTab("converted");
    setIsDrawerOpen(true);
    setMobileTab("results");
    convert(currentCode);
  }, [canUsePythonToJava, convert, currentCode]);

  const handleOpenSyntaxHelper = useCallback(() => {
    if (!enableSyntaxHelper) return;
    setBottomTab("syntax");
    setIsDrawerOpen(true);
    setMobileTab("results");
  }, [enableSyntaxHelper]);

  const isSolved = solvedLocally || submissionsHistory.some((s) => s.verdict === "ACCEPTED");
  const verdictMeta = getVerdictStyle(polling.currentSubmission?.verdict || polling.currentSubmission?.status);
  const activeLangConfig = getLanguageConfig(language);

  const drawerTabItems = [
    { id: "console" as const, label: "Test results", icon: Terminal, badge: polling.currentSubmission?.status ? `(${verdictMeta.label})` : null },
    { id: "submissions" as const, label: "Submissions", icon: History, count: submissionsLoaded ? submissionsHistory.length : "•", solved: isSolved },
    ...(enableSyntaxHelper ? [{ id: "syntax" as const, label: "Syntax", icon: BookOpen, badge: `(${activeLangConfig.shortLabel})` }] : []),
    ...(canUsePythonToJava ? [{ id: "converted" as const, label: "Converted Java", icon: Code2, badge: isConverting ? "(Converting…)" : conversionResult ? (conversionResult.ok ? "(Java)" : "(Error)") : null }] : []),
    ...(enableOnScreenKeyboard ? [{ id: "keyboard" as const, label: "Keyboard", icon: Keyboard }] : []),
  ];

  const drawerTabs = (
    <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto no-scrollbar">
      {drawerTabItems.map((tab) => {
        const Icon = tab.icon;
        const active = bottomTab === tab.id && (isDrawerOpen || !isDesktop);
        return (
          <button
            key={tab.id} type="button"
            onClick={() => { setBottomTab(tab.id); setIsDrawerOpen(true); if (tab.id === "submissions" && !submissionsLoaded) void loadSubmissions(); }}
            className={cn("flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer shrink-0", active ? "bg-[var(--surface)] text-[var(--ink)] border border-[var(--border)]" : "text-[var(--muted)] hover:text-[var(--ink)]")}
          >
            <Icon className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
            <span>{tab.label}</span>
            {"badge" in tab && tab.badge && <span className="text-[10px] font-mono text-[var(--muted)]">{tab.badge}</span>}
            {"count" in tab && <span className="text-[10px] bg-[var(--inset)] text-[var(--muted)] px-1.5 py-0.5 rounded border border-[var(--border)] tabular-nums">{tab.count}</span>}
            {"solved" in tab && tab.solved && <CheckCircle2 className="w-3 h-3 text-[var(--easy)] shrink-0" />}
          </button>
        );
      })}
    </div>
  );

  const drawerBody = (
    <div className="flex-1 min-h-0 bg-[var(--bg)] px-4 py-3 overflow-y-auto">
      {bottomTab === "console" && (
        <TestResultsViewer
          submission={polling.currentSubmission}
          isRunning={polling.isRunning}
          isCancelling={polling.isCancelling}
          onCancel={() => void polling.cancel()}
          selectedCaseIdx={selectedCaseIdx}
          onSelectCaseIdx={setSelectedCaseIdx}
          rateLimitWarning={polling.rateLimitWarning}
          errorNotice={polling.error}
          allowCustomInput
          customInputEnabled={customInputEnabled}
          customInput={customInput}
          onToggleCustomInput={setCustomInputEnabled}
          onCustomInputChange={setCustomInput}
        />
      )}
      {bottomTab === "submissions" && (
        <SubmissionsTab
          submissions={submissionsHistory}
          loading={loadingSubmissions}
          loadingMore={loadingMoreSubmissions}
          hasMore={hasMoreSubmissions}
          loadingDetailsSubId={loadingDetailsSubId}
          onRefresh={() => void loadSubmissions()}
          onLoadMore={() => void loadSubmissions({ append: true })}
          onViewDetails={(id) => void fetchFullSub(id, setViewingSubmission, "Failed to load submission details.")}
          onRestore={(sub) => void fetchFullSub(sub.id, restoreSubmissionToEditor, "Failed to restore submission.")}
        />
      )}
      {bottomTab === "syntax" && enableSyntaxHelper && (
        <SyntaxHelperPanel language={language} />
      )}
      {bottomTab === "converted" && canUsePythonToJava && (
        <ConvertedJavaViewer isConverting={isConverting} result={conversionResult} />
      )}
      {bottomTab === "keyboard" && enableOnScreenKeyboard && (
        <OnScreenKeyboard onKeyAction={(act) => dispatchEditorKeyboardAction(editorRef.current, act)} />
      )}
    </div>
  );

  const editorNode = (
    <EditorPane
      language={language} onLanguageChange={(l) => { setLanguage(normalizeLanguageId(l)); setSelectedCaseIdx(0); }}
      supportedLanguages={question.supportedLanguages} code={currentCode} onCodeChange={handleCodeChange}
      onRun={() => void triggerExecution("RUN")} onSubmit={() => void triggerExecution("SUBMIT")} onCancel={() => void polling.cancel()} onReset={() => setResetConfirmOpen(true)}
      isRunning={polling.isRunning} isCancelling={polling.isCancelling} statusText={polling.isRunning ? verdictMeta.label : undefined}
      warningNotice={polling.rateLimitWarning} onDismissWarning={polling.clearWarning} preventCopyPaste={preventCopyPaste}
      onOpenSyntaxHelper={enableSyntaxHelper ? handleOpenSyntaxHelper : undefined}
      controlsExtra={canUsePythonToJava && normalizeLanguageId(language) === "python" ? <ConvertToJavaButton onClick={handleConvertToJava} isConverting={isConverting} disabled={polling.isRunning} /> : undefined}
      onEditorMount={(ed) => { editorRef.current = ed; }}
    />
  );

  const questionPane = <QuestionPane question={question} language={language} preventCopyPaste={preventCopyPaste} />;
  const problemNode = !canSeeSolutions ? questionPane : (
    <div className="h-full min-h-0 flex flex-col">
      <div className="h-10 px-3 flex items-center gap-1.5 border-b border-[var(--border)] bg-[var(--bg-elevated)] shrink-0">
        {(["description", "solutions"] as const).map((tab) => (
          <button
            key={tab} type="button" aria-pressed={leftTab === tab} onClick={() => setLeftTab(tab)}
            className={cn("px-3 py-1 rounded-lg text-xs font-semibold capitalize cursor-pointer transition-colors", leftTab === tab ? "bg-[var(--surface)] text-[var(--ink)] border border-[var(--border)]" : "text-[var(--muted)] hover:text-[var(--ink)]")}
          >
            {tab}
          </button>
        ))}
      </div>
      <div className="flex-1 min-h-0">
        {leftTab === "solutions" ? <SolutionsPane questionId={question.id} language={language} /> : questionPane}
      </div>
    </div>
  );

  return (
    <div className={cn(shouldHideHeader || contestId ? "h-full" : "h-screen", "flex flex-col overflow-hidden bg-[var(--bg)] text-[var(--ink)]")}>
      {!shouldHideHeader && (
        <WorkspaceHeader question={question} isSolved={isSolved} student={student} onBackToCatalog={onBackToCatalog} onOpenAuthModal={() => setAuthModalOpen(true)} onLogout={() => { logout(); onBackToCatalog?.(); }} restoredNotice={restoredNotice} rateLimitWarning={polling.rateLimitWarning} errorNotice={polling.error} />
      )}

      {!isDesktop && (
        <div className="flex items-center justify-around bg-[var(--bg-elevated)] border-b border-[var(--border)] p-1 shrink-0 text-xs">
          {(["problem", "code", "results"] as const).map((tab) => (
            <button key={tab} type="button" onClick={() => { setMobileTab(tab); if (tab === "results") setIsDrawerOpen(true); }}
              className={cn("flex-1 py-1.5 text-center font-semibold rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1.5 capitalize", mobileTab === tab ? "bg-[var(--surface)] text-[var(--ink)] border border-[var(--border)]" : "text-[var(--muted)]")}
            >
              <span>{tab}</span>
              {tab === "results" && polling.currentSubmission?.verdict && (
                <span className={cn("w-2 h-2 rounded-full", polling.currentSubmission.verdict === "ACCEPTED" ? "bg-[var(--easy)]" : "bg-[var(--hard)]")} />
              )}
            </button>
          ))}
        </div>
      )}

      {isDesktop ? (
        <ResizableSplitPane
          direction="horizontal" defaultRatio={0.4} storageKey={isPractice ? "zap.workspace.split.horizontal" : undefined}
          minPrimaryPx={280} minSecondaryPx={400} minPrimaryRatio={0.24} maxPrimaryRatio={0.58}
          ariaLabel="Resize problem statement and coding workspace" className="flex-1"
          primary={problemNode}
          secondary={
            <ResizableSplitPane
              direction="vertical" defaultRatio={0.62} storageKey={isPractice ? "zap.workspace.split.vertical" : undefined}
              minPrimaryPx={220} minSecondaryPx={200} minPrimaryRatio={0.38} maxPrimaryRatio={0.74}
              secondaryCollapsed={!isDrawerOpen} ariaLabel="Resize code editor and test results drawer" className="flex-1"
              primary={editorNode}
              secondary={
                <div className={cn(isDrawerOpen ? "flex-1 min-h-0" : "border-t border-[var(--border)]", "bg-[var(--bg-elevated)] flex flex-col")}>
                  <div className="h-10 px-3 sm:px-4 flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--bg-elevated)] shrink-0">
                    {drawerTabs}
                    <button type="button" onClick={() => setIsDrawerOpen((p) => !p)} title={isDrawerOpen ? "Collapse drawer" : "Expand drawer"}
                      className="text-[var(--muted)] hover:text-[var(--ink)] p-1 rounded-lg hover:bg-[var(--surface-hover)] transition-colors cursor-pointer shrink-0">
                      {isDrawerOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
                    </button>
                  </div>
                  {isDrawerOpen && drawerBody}
                </div>
              }
            />
          }
        />
      ) : (
        <div className="flex flex-1 min-h-0 overflow-hidden flex-col">
          <div className={cn("flex-1 min-h-0 overflow-hidden", mobileTab !== "problem" && "hidden")}>
            {problemNode}
          </div>
          <div className={cn("flex-1 min-h-0 overflow-hidden flex flex-col", mobileTab !== "code" && "hidden")}>{editorNode}</div>
          <div className={cn("flex-1 min-h-0 overflow-hidden flex flex-col", mobileTab !== "results" && "hidden")}>
            <div className="h-10 px-4 flex items-center justify-between border-b border-[var(--border)] bg-[var(--bg-elevated)] shrink-0">{drawerTabs}</div>
            {drawerBody}
          </div>
        </div>
      )}

      <SubmissionDetailsModal submission={viewingSubmission} onClose={() => setViewingSubmission(null)} onRestore={restoreSubmissionToEditor} preventCopyPaste={preventCopyPaste} />
      <ConfirmDialog open={resetConfirmOpen} onClose={() => setResetConfirmOpen(false)} onConfirm={handleConfirmReset} variant="warning" title={`Reset ${getLanguageConfig(language).shortLabel} code?`} description="This will replace your current editor buffer for this language with the starter template." confirmLabel="Reset code" />
      <AuthModal isOpen={authModalOpen} onClose={() => setAuthModalOpen(false)} onSuccess={() => setAuthModalOpen(false)} />
    </div>
  );
};
