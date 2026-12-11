"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Loader2,
  XCircle,
} from "lucide-react";
import { MonacoCodeEditor } from "@/components/editor/MonacoCodeEditor";
import { Badge } from "@/components/ui/Badge";
import type { TranspileResult } from "@/lib/pythonToJava";

export interface ConvertedJavaViewerProps {
  isConverting: boolean;
  result: TranspileResult | null;
  emptyMessage?: string;
}

export const ConvertedJavaViewer: React.FC<ConvertedJavaViewerProps> = ({
  isConverting,
  result,
  emptyMessage = 'Select Python and click "Convert to Java" near Wrap to transpile your code in-browser.',
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!result || !result.ok) return;
    try {
      await navigator.clipboard.writeText(result.javaCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard write may be restricted in non-HTTPS contexts
    }
  };

  if (isConverting) {
    return (
      <div className="h-full min-h-[180px] flex flex-col items-center justify-center gap-2.5 text-[var(--muted)]">
        <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)]" />
        <div className="text-center">
          <p className="text-xs font-semibold text-[var(--ink)]">
            Converting Python AST to Java…
          </p>
          <p className="text-[11px] text-[var(--muted)] mt-0.5">
            Parsing syntax tree and inferring Java types
          </p>
        </div>
      </div>
    );
  }

  if (!result) {
    return (
      <div className="h-full min-h-[160px] flex flex-col items-center justify-center gap-2 text-center px-4 text-[var(--subtle)]">
        <Code2 className="w-5 h-5 text-[var(--muted)] opacity-70" />
        <p className="text-xs max-w-sm">{emptyMessage}</p>
      </div>
    );
  }

  if (result.ok === false) {
    const { error } = result as Extract<TranspileResult, { ok: false }>;
    const caretOffset = Math.max(0, error.column - 1);
    return (
      <div className="space-y-3">
        <div className="rounded-xl border border-[var(--hard)]/35 bg-[var(--hard-bg)] p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <XCircle className="w-4 h-4 text-[var(--hard)] shrink-0" />
              <Badge variant="danger" size="sm" className="font-mono text-[10px]">
                {error.kind}
              </Badge>
              <span className="font-mono text-[11px] text-[var(--hard)]">
                Line {error.line}, Col {error.column}
              </span>
            </div>
            <span className="font-mono text-[11px] text-[var(--muted)] tabular-nums">
              {result.durationMs} ms
            </span>
          </div>

          <p className="text-xs text-[var(--ink)] leading-relaxed font-sans">
            {error.message}
          </p>

          {error.sourceLine !== undefined && (
            <pre className="rounded-lg border border-[var(--hard)]/25 bg-[var(--inset)] p-2.5 font-mono text-[11px] text-[var(--ink)] overflow-x-auto">
              <code>
                {error.sourceLine}
                {"\n"}
                {" ".repeat(caretOffset)}^
              </code>
            </pre>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full min-h-[220px] flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="easy" size="sm" className="font-mono text-[10px]">
            Java (Transpiled)
          </Badge>
          <span className="font-mono text-[11px] text-[var(--muted)] tabular-nums">
            {result.astNodeCount} AST nodes · {result.durationMs} ms
          </span>
        </div>

        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-[var(--easy)]" />
              <span className="text-[var(--easy)]">Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>Copy Java</span>
            </>
          )}
        </button>
      </div>

      {result.warnings.length > 0 && (
        <div className="rounded-lg border border-[var(--med)]/30 bg-[var(--med-bg)] px-3 py-2 text-[11px] text-[var(--med)] space-y-1 shrink-0">
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>Transpiler Notes</span>
          </div>
          <ul className="list-disc list-inside space-y-0.5">
            {result.warnings.map((w, idx) => (
              <li key={idx}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex-1 min-h-[180px] rounded-xl border border-[var(--border)] overflow-hidden bg-[var(--inset)]">
        <MonacoCodeEditor
          language="java"
          value={result.javaCode}
          onChange={() => {}}
          readOnly
          showControls={false}
          options={{
            lineNumbers: "on",
            folding: true,
            domReadOnly: true,
          }}
        />
      </div>
    </div>
  );
};
