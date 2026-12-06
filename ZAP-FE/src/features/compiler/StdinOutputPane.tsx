"use client";

import React, { useState } from "react";
import { Check, Copy, Loader2, Terminal } from "lucide-react";
import { ResizableSplitPane } from "@/components/ResizableSplitPane";
import { Badge, type BadgeVariant } from "@/components/ui/Badge";
import type { CompilerRunResult } from "@/types/compiler";

export interface StdinOutputPaneProps {
  stdin: string;
  onStdinChange: (value: string) => void;
  isRunning: boolean;
  result: CompilerRunResult | null;
}

const COMPILER_STATUS_BADGES: Record<
  CompilerRunResult["status"],
  { label: string; variant: BadgeVariant }
> = {
  SUCCESS: { label: "SUCCESS", variant: "easy" },
  COMPILE_ERROR: { label: "COMPILE_ERROR", variant: "warning" },
  RUNTIME_ERROR: { label: "RUNTIME_ERROR", variant: "danger" },
  TIME_LIMIT_EXCEEDED: { label: "TIME_LIMIT_EXCEEDED", variant: "warning" },
  ERROR: { label: "ERROR", variant: "danger" },
};

export const StdinOutputPane: React.FC<StdinOutputPaneProps> = ({
  stdin,
  onStdinChange,
  isRunning,
  result,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopyOutput = async () => {
    const text = result?.stdout || result?.stderr || "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard write may be restricted in non-HTTPS contexts
    }
  };

  const statusBadge = result ? COMPILER_STATUS_BADGES[result.status] : null;
  const hasOutputText = Boolean(result?.stdout || result?.stderr);

  const stdinPane = (
    <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden bg-[var(--bg)]">
      <div className="h-9 shrink-0 border-b border-[var(--border)] bg-[var(--bg-elevated)] px-3.5 flex items-center justify-between text-xs">
        <span className="font-medium text-[var(--muted)]">
          Standard Input (stdin)
        </span>
        {stdin && (
          <button
            type="button"
            onClick={() => onStdinChange("")}
            className="text-[11px] font-medium text-[var(--muted)] hover:text-[var(--hard)] transition-colors cursor-pointer"
          >
            Clear
          </button>
        )}
      </div>

      <div className="flex-1 min-h-0 p-3">
        <textarea
          aria-label="Standard input"
          value={stdin}
          onChange={(e) => onStdinChange(e.target.value)}
          placeholder="Enter optional standard input passed to stdin…"
          className="h-full w-full resize-none rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3 font-mono text-xs text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]"
        />
      </div>
    </div>
  );

  const outputPane = (
    <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden bg-[var(--bg)]">
      <div className="h-9 shrink-0 border-b border-[var(--border)] bg-[var(--bg-elevated)] px-3.5 flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <Terminal className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
          <span className="font-medium text-[var(--ink)]">Output</span>
          {statusBadge && (
            <Badge
              variant={statusBadge.variant}
              size="sm"
              className="font-mono text-[10px]"
            >
              {statusBadge.label}
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {result && (
            <span className="font-mono text-[11px] text-[var(--muted)] tabular-nums">
              {result.executionTimeMs} ms
            </span>
          )}
          {hasOutputText && (
            <button
              type="button"
              onClick={() => void handleCopyOutput()}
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
                  <span>Copy</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 p-3.5 overflow-y-auto font-mono text-xs leading-relaxed">
        {isRunning ? (
          <div className="h-full flex items-center justify-center gap-2 text-[var(--muted)]">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
            <span className="font-sans text-xs">Executing code in sandbox…</span>
          </div>
        ) : result ? (
          <div className="space-y-3">
            {result.stdout && (
              <div>
                <p className="mb-1 font-sans text-[11px] font-medium text-[var(--muted)]">
                  Standard Output
                </p>
                <pre className="rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3 text-[var(--ink)] whitespace-pre-wrap break-words select-text">
                  {result.stdout}
                </pre>
              </div>
            )}

            {result.stderr && (
              <div>
                <p className="mb-1 font-sans text-[11px] font-medium text-[var(--hard)]">
                  Error Output
                </p>
                <pre className="rounded-xl border border-[var(--hard)]/30 bg-[var(--hard-bg)] p-3 text-[var(--hard)] whitespace-pre-wrap break-words select-text">
                  {result.stderr}
                </pre>
              </div>
            )}

            {!result.stdout && !result.stderr && (
              <div className="rounded-xl border border-[var(--border-muted)] bg-[var(--surface)] p-4 text-center font-sans text-xs text-[var(--muted)]">
                Process exited with code{" "}
                <span className="font-mono text-[var(--ink)]">
                  {result.exitCode}
                </span>{" "}
                (no output).
              </div>
            )}
          </div>
        ) : (
          <div className="h-full flex items-center justify-center text-center font-sans text-xs text-[var(--subtle)]">
            <span>Run your code (⌘/Ctrl+Enter) to view output here.</span>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <ResizableSplitPane
      direction="vertical"
      defaultRatio={0.4}
      storageKey="zap.split.compiler.v"
      minPrimaryPx={130}
      minSecondaryPx={160}
      minPrimaryRatio={0.22}
      maxPrimaryRatio={0.72}
      ariaLabel="Resize standard input and output panels"
      className="flex-1 bg-[var(--bg)]"
      primary={stdinPane}
      secondary={outputPane}
    />
  );
};
