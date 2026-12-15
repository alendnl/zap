"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import type { OnMount } from "@monaco-editor/react";
import { ResizableSplitPane } from "@/components/ResizableSplitPane";
import { ConvertToJavaButton } from "@/components/editor/ConvertToJavaButton";
import { MonacoCodeEditor } from "@/components/editor/MonacoCodeEditor";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { getLanguageConfig, LANGUAGE_CONFIGS } from "@/config/languages";
import { useAuthSession } from "@/hooks/useAuthSession";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { usePythonToJava } from "@/hooks/usePythonToJava";
import { cn } from "@/lib/cn";
import { compilerApi } from "@/services/compilerApi";
import type { CompilerRunResult, SavedSnippet } from "@/types/compiler";
import { CompilerToolbar } from "./CompilerToolbar";
import { SavedSnippetsDrawer } from "./SavedSnippetsDrawer";
import { StdinOutputPane } from "./StdinOutputPane";

export type { SavedSnippet };

export interface VanillaCompilerProps {
  className?: string;
}

export const DEFAULT_TEMPLATES: Record<string, string> = {
  c: LANGUAGE_CONFIGS.c.defaultTemplate,
  cpp: LANGUAGE_CONFIGS.cpp.defaultTemplate,
  java: LANGUAGE_CONFIGS.java.defaultTemplate,
  python: LANGUAGE_CONFIGS.python.defaultTemplate,
  node: LANGUAGE_CONFIGS.node.defaultTemplate,
};

const STORAGE_SAVED_KEY = "zap_compiler_saved_snippets";
type MonacoEditorInstance = Parameters<OnMount>[0];

function readSavedSnippets(): SavedSnippet[] {
  try {
    const raw = localStorage.getItem(STORAGE_SAVED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedSnippet[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeSavedSnippets(snippets: SavedSnippet[]): void {
  try {
    localStorage.setItem(STORAGE_SAVED_KEY, JSON.stringify(snippets));
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

export const VanillaCompiler: React.FC<VanillaCompilerProps> = ({ className }) => {
  const isDesktop = useMediaQuery("(min-width: 768px)", true);
  const { isAdmin } = useAuthSession();
  const editorRef = useRef<MonacoEditorInstance | null>(null);

  const [language, setLanguage] = useState("c");
  const [codeMap, setCodeMap] = useState<Record<string, string>>(DEFAULT_TEMPLATES);
  const [stdin, setStdin] = useState("");
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<CompilerRunResult | null>(null);

  const [savedSnippets, setSavedSnippets] = useState<SavedSnippet[]>([]);
  const [snippetsDrawerOpen, setSnippetsDrawerOpen] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<"code" | "io">("code");
  const [outputTab, setOutputTab] = useState<"output" | "converted">("output");
  const [isOutputFullscreen, setIsOutputFullscreen] = useState(false);
  const { isConverting, conversionResult, convert } = usePythonToJava();

  useEffect(() => {
    setSavedSnippets(readSavedSnippets());
  }, []);

  useEffect(() => {
    if (isDesktop || mobileTab !== "code") return undefined;
    const raf = requestAnimationFrame(() => editorRef.current?.layout());
    return () => cancelAnimationFrame(raf);
  }, [isDesktop, mobileTab]);

  useEffect(() => {
    if (!isDesktop || isOutputFullscreen) return undefined;
    const raf = requestAnimationFrame(() => editorRef.current?.layout());
    return () => cancelAnimationFrame(raf);
  }, [isDesktop, isOutputFullscreen]);

  useEffect(() => {
    if (!isOutputFullscreen) return undefined;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsOutputFullscreen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOutputFullscreen]);

  const currentCode = codeMap[language] ?? DEFAULT_TEMPLATES[language] ?? "";

  const handleCodeChange = useCallback(
    (nextCode: string) => setCodeMap((prev) => ({ ...prev, [language]: nextCode })),
    [language]
  );

  const handleLanguageChange = useCallback((nextLang: string) => {
    setLanguage(nextLang);
    setCodeMap((prev) =>
      prev[nextLang] !== undefined
        ? prev
        : { ...prev, [nextLang]: DEFAULT_TEMPLATES[nextLang] ?? "" }
    );
  }, []);

  const handleConfirmReset = useCallback(() => {
    setCodeMap((prev) => ({ ...prev, [language]: DEFAULT_TEMPLATES[language] ?? "" }));
    setResetDialogOpen(false);
  }, [language]);

  const handleSaveSnippet = useCallback(() => {
    const snippet: SavedSnippet = {
      id: `snip-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      language,
      code: currentCode,
      savedAt: new Date().toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }),
    };
    setSavedSnippets((prev) => {
      const updated = [snippet, ...prev];
      writeSavedSnippets(updated);
      return updated;
    });
    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 1800);
  }, [language, currentCode]);

  const handleDeleteSnippet = useCallback((id: string) => {
    setSavedSnippets((prev) => {
      const updated = prev.filter((item) => item.id !== id);
      writeSavedSnippets(updated);
      return updated;
    });
  }, []);

  const handleLoadSnippet = useCallback((snippet: SavedSnippet) => {
    setLanguage(snippet.language);
    setCodeMap((prev) => ({ ...prev, [snippet.language]: snippet.code }));
    setSnippetsDrawerOpen(false);
    setMobileTab("code");
  }, []);

  const handleConvertToJava = useCallback(() => {
    if (!isAdmin) return;
    setOutputTab("converted");
    setMobileTab("io");
    convert(currentCode);
  }, [convert, currentCode, isAdmin]);

  const handleRun = useCallback(async () => {
    if (isRunning) return;
    setIsRunning(true);
    setResult(null);
    setOutputTab("output");
    setMobileTab("io");

    try {
      const res = await compilerApi.run({ language, sourceCode: currentCode, stdin, timeoutMs: 5000 });
      setResult(res);
    } catch (err: unknown) {
      setResult({
        status: "ERROR",
        stdout: "",
        stderr: err instanceof Error ? err.message : "Execution failed",
        exitCode: 1,
        executionTimeMs: 0,
      });
    } finally {
      setIsRunning(false);
    }
  }, [isRunning, language, currentCode, stdin]);

  const editorPane = (
    <MonacoCodeEditor
      language={language}
      value={currentCode}
      onChange={handleCodeChange}
      onRunShortcut={() => void handleRun()}
      controlsExtra={
        isAdmin && language === "python" ? (
          <ConvertToJavaButton
            onClick={handleConvertToJava}
            isConverting={isConverting}
            disabled={isRunning}
          />
        ) : undefined
      }
      onMount={(editor) => { editorRef.current = editor; }}
    />
  );

  const ioPane = (
    <StdinOutputPane
      stdin={stdin}
      onStdinChange={setStdin}
      isRunning={isRunning}
      result={result}
      showConvertedTab={isAdmin}
      activeOutputTab={isAdmin ? outputTab : "output"}
      onOutputTabChange={setOutputTab}
      isConverting={isConverting}
      conversionResult={conversionResult}
      isOutputFullscreen={isDesktop && isOutputFullscreen}
      onToggleOutputFullscreen={
        isDesktop ? () => setIsOutputFullscreen((prev) => !prev) : undefined
      }
    />
  );

  const mobileTabClass = (active: boolean) =>
    cn(
      "py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer",
      active ? "bg-[var(--surface)] text-[var(--ink)] font-semibold border border-[var(--border)] shadow-sm" : "text-[var(--muted)] hover:text-[var(--ink)] border border-transparent"
    );

  return (
    <div className={cn("h-full w-full flex flex-col bg-[var(--bg)] text-[var(--ink)] overflow-hidden", className)}>
      <CompilerToolbar
        language={language}
        onLanguageChange={handleLanguageChange}
        isRunning={isRunning}
        savedSuccess={savedSuccess}
        savedCount={savedSnippets.length}
        onSave={handleSaveSnippet}
        onOpenSaved={() => setSnippetsDrawerOpen(true)}
        onRequestReset={() => setResetDialogOpen(true)}
        onRun={() => void handleRun()}
      />

      {!isDesktop && (
        <div className="grid grid-cols-2 gap-1 border-b border-[var(--border)] bg-[var(--bg-elevated)] p-1 shrink-0">
          <button type="button" onClick={() => setMobileTab("code")} className={mobileTabClass(mobileTab === "code")}>
            Code
          </button>
          <button type="button" onClick={() => setMobileTab("io")} className={cn(mobileTabClass(mobileTab === "io"), "flex items-center justify-center gap-1.5")}>
            <span>Input &amp; Output</span>
            {result && <span aria-hidden="true" className={cn("h-2 w-2 rounded-full", result.status === "SUCCESS" ? "bg-[var(--easy)]" : "bg-[var(--hard)]")} />}
          </button>
        </div>
      )}

      {isDesktop ? (
        <ResizableSplitPane
          direction="horizontal"
          defaultRatio={0.56}
          storageKey="zap.split.compiler.h"
          minPrimaryPx={320}
          minSecondaryPx={320}
          minPrimaryRatio={0.32}
          maxPrimaryRatio={0.72}
          ariaLabel="Resize code editor and input/output panels"
          className="flex-1"
          primaryCollapsed={isOutputFullscreen}
          primaryClassName={isOutputFullscreen ? "hidden" : undefined}
          primary={editorPane}
          secondary={ioPane}
        />
      ) : (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className={mobileTab === "code" ? "flex-1 min-h-0 flex flex-col overflow-hidden" : "hidden"}>{editorPane}</div>
          <div className={mobileTab === "io" ? "flex-1 min-h-0 flex flex-col overflow-hidden" : "hidden"}>{ioPane}</div>
        </div>
      )}

      <SavedSnippetsDrawer
        open={snippetsDrawerOpen}
        onClose={() => setSnippetsDrawerOpen(false)}
        snippets={savedSnippets}
        onLoadSnippet={handleLoadSnippet}
        onDeleteSnippet={handleDeleteSnippet}
      />

      <ConfirmDialog
        open={resetDialogOpen}
        onClose={() => setResetDialogOpen(false)}
        onConfirm={handleConfirmReset}
        variant="warning"
        title={`Reset ${getLanguageConfig(language).label} template?`}
        description="Your current code in this language tab will be replaced with the starter Hello World template."
        confirmLabel="Reset Code"
        cancelLabel="Keep Editing"
      />
    </div>
  );
};
