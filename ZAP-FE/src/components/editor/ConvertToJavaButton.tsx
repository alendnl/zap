"use client";

import React from "react";
import { ArrowRightLeft, Loader2 } from "lucide-react";
import { cn } from "@/lib/cn";

export interface ConvertToJavaButtonProps {
  onClick: () => void;
  isConverting?: boolean;
  disabled?: boolean;
}

export const ConvertToJavaButton: React.FC<ConvertToJavaButtonProps> = ({
  onClick,
  isConverting = false,
  disabled = false,
}) => {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || isConverting}
      title="Convert Python code to Java (AST transpiler)"
      className={cn(
        "inline-flex items-center gap-1 h-6 px-2 rounded border text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
        "bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)] hover:brightness-110"
      )}
    >
      {isConverting ? (
        <Loader2 className="w-3 h-3 animate-spin" />
      ) : (
        <ArrowRightLeft className="w-3 h-3" />
      )}
      <span className="hidden sm:inline">
        {isConverting ? "Converting…" : "Convert to Java"}
      </span>
      <span className="sm:hidden">{isConverting ? "…" : "Java"}</span>
    </button>
  );
};
