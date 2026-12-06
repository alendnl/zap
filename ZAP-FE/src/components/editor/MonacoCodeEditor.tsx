"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { EditorProps, OnMount } from "@monaco-editor/react";
import { Minus, Plus, WrapText } from "lucide-react";
import { getLanguageConfig, getMonacoLanguage } from "@/config/languages";
import { useTheme } from "@/context/ThemeContext";
import { cn } from "@/lib/cn";
import {
  defineZapMonacoThemes,
  MAX_EDITOR_FONT_SIZE,
  MIN_EDITOR_FONT_SIZE,
} from "./monacoThemes";

const MonacoEditor = dynamic(() => import("@monaco-editor/react"), {
  ssr: false,
  loading: () => (
    <div className="flex-1 h-full w-full flex items-center justify-center bg-[var(--inset)] text-[var(--muted)] font-mono text-xs">
      Loading editor...
    </div>
  ),
});

export type CopyPasteBlockedAction = "COPY" | "CUT" | "PASTE";

export interface MonacoCodeEditorProps {
  language: string;
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
  preventCopyPaste?: boolean;
  onCopyPasteBlocked?: (action: CopyPasteBlockedAction) => void;
  onRunShortcut?: () => void;
  onSubmitShortcut?: () => void;
  fontSize?: number;
  onFontSizeChange?: (nextSize: number) => void;
  wordWrap?: "on" | "off";
  onWordWrapChange?: (nextWrap: "on" | "off") => void;
  showControls?: boolean;
  controlsExtra?: React.ReactNode;
  onMount?: OnMount;
  height?: string | number;
  className?: string;
  options?: EditorProps["options"];
}

export const MonacoCodeEditor: React.FC<MonacoCodeEditorProps> = ({
  language,
  value,
  onChange,
  readOnly = false,
  preventCopyPaste = false,
  onCopyPasteBlocked,
  onRunShortcut,
  onSubmitShortcut,
  fontSize: controlledFontSize,
  onFontSizeChange,
  wordWrap: controlledWordWrap,
  onWordWrapChange,
  showControls = true,
  controlsExtra,
  onMount,
  height = "100%",
  className,
  options,
}) => {
  const { theme } = useTheme();
  const [internalFontSize, setInternalFontSize] = useState<number>(13);
  const [internalWordWrap, setInternalWordWrap] = useState<"on" | "off">("off");

  const fontSize = controlledFontSize ?? internalFontSize;
  const wordWrap = controlledWordWrap ?? internalWordWrap;

  const runShortcutRef = useRef(onRunShortcut);
  const submitShortcutRef = useRef(onSubmitShortcut);
  const preventCopyPasteRef = useRef(preventCopyPaste);
  const copyPasteBlockedRef = useRef(onCopyPasteBlocked);
  const cleanupListenersRef = useRef<(() => void) | null>(null);

  runShortcutRef.current = onRunShortcut;
  submitShortcutRef.current = onSubmitShortcut;
  preventCopyPasteRef.current = preventCopyPaste;
  copyPasteBlockedRef.current = onCopyPasteBlocked;

  useEffect(() => {
    return () => {
      cleanupListenersRef.current?.();
      cleanupListenersRef.current = null;
    };
  }, []);

  const updateFontSize = useCallback(
    (delta: number) => {
      const next = Math.min(
        MAX_EDITOR_FONT_SIZE,
        Math.max(MIN_EDITOR_FONT_SIZE, fontSize + delta)
      );
      if (onFontSizeChange) onFontSizeChange(next);
      else setInternalFontSize(next);
    },
    [fontSize, onFontSizeChange]
  );

  const toggleWordWrap = useCallback(() => {
    const next: "on" | "off" = wordWrap === "on" ? "off" : "on";
    if (onWordWrapChange) onWordWrapChange(next);
    else setInternalWordWrap(next);
  }, [wordWrap, onWordWrapChange]);

  const handleMount: OnMount = useCallback(
    (editor, monaco) => {
      cleanupListenersRef.current?.();

      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
        runShortcutRef.current?.();
      });

      editor.addCommand(
        monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | monaco.KeyCode.Enter,
        () => {
          submitShortcutRef.current?.();
        }
      );

      const keyDisposable = editor.onKeyDown((event) => {
        if (!preventCopyPasteRef.current) return;
        const isMod = event.ctrlKey || event.metaKey;
        const code = event.keyCode;
        if (
          isMod &&
          (code === monaco.KeyCode.KeyC ||
            code === monaco.KeyCode.KeyX ||
            code === monaco.KeyCode.KeyV)
        ) {
          event.preventDefault();
          event.stopPropagation();
          const action: CopyPasteBlockedAction =
            code === monaco.KeyCode.KeyC
              ? "COPY"
              : code === monaco.KeyCode.KeyX
                ? "CUT"
                : "PASTE";
          copyPasteBlockedRef.current?.(action);
        }
      });

      const domNode = editor.getDomNode();
      const handleClipboard =
        (action: CopyPasteBlockedAction) => (e: ClipboardEvent) => {
          if (!preventCopyPasteRef.current) return;
          e.preventDefault();
          e.stopPropagation();
          copyPasteBlockedRef.current?.(action);
        };

      const onCopy = handleClipboard("COPY");
      const onCut = handleClipboard("CUT");
      const onPaste = handleClipboard("PASTE");

      if (domNode) {
        domNode.addEventListener("copy", onCopy, true);
        domNode.addEventListener("cut", onCut, true);
        domNode.addEventListener("paste", onPaste, true);
      }

      cleanupListenersRef.current = () => {
        keyDisposable.dispose();
        if (domNode) {
          domNode.removeEventListener("copy", onCopy, true);
          domNode.removeEventListener("cut", onCut, true);
          domNode.removeEventListener("paste", onPaste, true);
        }
      };

      onMount?.(editor, monaco);
    },
    [onMount]
  );

  const langConfig = getLanguageConfig(language);
  const monacoTheme = theme === "light" ? "zap-paper" : "zap-dusk";

  return (
    <div
      className={cn(
        "flex h-full min-h-0 min-w-0 w-full flex-col bg-[var(--inset)]",
        className
      )}
    >
      {showControls && (
        <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-muted)] bg-[var(--bg-elevated)] px-3 text-[11px] text-[var(--muted)]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-mono font-medium text-[var(--ink)] truncate">
              {langConfig.filename}
            </span>
            {(onRunShortcut || onSubmitShortcut) && (
              <span className="hidden sm:inline font-mono text-[10px] text-[var(--subtle)]">
                {onRunShortcut ? "⌘/Ctrl+Enter Run" : ""}
                {onRunShortcut && onSubmitShortcut ? " · " : ""}
                {onSubmitShortcut ? "⌘/Ctrl+Alt+Enter Submit" : ""}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {controlsExtra}
            <button
              type="button"
              onClick={toggleWordWrap}
              aria-pressed={wordWrap === "on"}
              title={wordWrap === "on" ? "Disable word wrap" : "Enable word wrap"}
              className={cn(
                "inline-flex items-center gap-1 h-6 px-2 rounded border text-[11px] font-medium transition-colors cursor-pointer",
                wordWrap === "on"
                  ? "bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]"
                  : "bg-[var(--surface)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--ink)]"
              )}
            >
              <WrapText className="w-3 h-3" />
              <span className="hidden sm:inline">Wrap</span>
            </button>

            <div className="inline-flex items-center h-6 rounded border border-[var(--border)] bg-[var(--surface)]">
              <button
                type="button"
                onClick={() => updateFontSize(-1)}
                disabled={fontSize <= MIN_EDITOR_FONT_SIZE}
                aria-label="Decrease editor font size"
                title="Decrease font size"
                className="inline-flex items-center justify-center w-6 h-full text-[var(--muted)] hover:text-[var(--ink)] disabled:opacity-40 cursor-pointer"
              >
                <Minus className="w-3 h-3" />
              </button>
              <span className="px-1.5 font-mono text-[10px] tabular-nums text-[var(--ink)] border-x border-[var(--border-muted)]">
                {fontSize}px
              </span>
              <button
                type="button"
                onClick={() => updateFontSize(1)}
                disabled={fontSize >= MAX_EDITOR_FONT_SIZE}
                aria-label="Increase editor font size"
                title="Increase font size"
                className="inline-flex items-center justify-center w-6 h-full text-[var(--muted)] hover:text-[var(--ink)] disabled:opacity-40 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="relative flex-1 min-h-0 min-w-0 w-full">
        <div className="absolute inset-0">
          <MonacoEditor
            height={height}
            width="100%"
            language={getMonacoLanguage(language)}
            theme={monacoTheme}
            value={value}
            onChange={(val) => onChange(val ?? "")}
            beforeMount={defineZapMonacoThemes}
            onMount={handleMount}
            options={{
              minimap: { enabled: false },
              fontSize,
              fontFamily: "var(--font-mono)",
              wordWrap,
              scrollBeyondLastLine: false,
              automaticLayout: true,
              tabSize: 4,
              padding: { top: 10, bottom: 10 },
              readOnly,
              contextmenu: !preventCopyPaste,
              renderLineHighlight: "line",
              smoothScrolling: true,
              ...options,
            }}
          />
        </div>
      </div>
    </div>
  );
};
