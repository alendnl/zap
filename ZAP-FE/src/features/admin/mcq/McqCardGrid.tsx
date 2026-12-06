"use client";

import React from "react";
import {
  BookOpen,
  Code,
  Code2,
  Cpu,
  Database,
  Edit3,
  Eye,
  FileText,
  Image as ImageIcon,
  Layers,
  Network,
  Trash2,
} from "lucide-react";
import type { MCQQuestionSummary } from "@/types/mcq";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { getDifficultyStyle, getQuestionStatusStyle } from "@/config/statusStyles";

export interface McqCardGridProps {
  questions: MCQQuestionSummary[];
  onPreview: (question: MCQQuestionSummary) => void;
  onEdit: (question: MCQQuestionSummary) => void;
  onDelete: (question: MCQQuestionSummary) => void;
}

const CATEGORY_META: Record<string, { label: string; icon: typeof BookOpen }> = {
  DSA: { label: "DSA", icon: Code2 },
  DBMS: { label: "DBMS", icon: Database },
  NETWORKS: { label: "Networks", icon: Network },
  OOPS: { label: "OOPS", icon: Cpu },
  OS: { label: "OS", icon: Layers },
};

export const McqCardGrid: React.FC<McqCardGridProps> = ({
  questions,
  onPreview,
  onEdit,
  onDelete,
}) => {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {questions.map((q) => {
        const catKey = (q.category || "DSA").toUpperCase();
        const catMeta = CATEGORY_META[catKey] ?? {
          label: q.category || "General",
          icon: BookOpen,
        };
        const CatIcon = catMeta.icon;
        const diffMeta = getDifficultyStyle(q.difficulty);
        const statusMeta = getQuestionStatusStyle(q.status);
        const isCodeQuestion = q.questionType === "code" || Boolean(q.codeSnippet);

        return (
          <article
            key={q.id}
            className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 flex flex-col justify-between gap-4 hover:border-[var(--border-strong)] transition-colors"
          >
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge
                    variant="accent"
                    size="sm"
                    icon={<CatIcon className="w-3 h-3" />}
                  >
                    {catMeta.label}
                  </Badge>

                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium leading-none ${diffMeta.className}`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${diffMeta.dotClassName}`} />
                    {diffMeta.label}
                  </span>

                  <Badge
                    variant="neutral"
                    size="sm"
                    icon={
                      q.questionType === "code" ? (
                        <Code className="w-3 h-3 text-[var(--info)]" />
                      ) : q.questionType === "image" ? (
                        <ImageIcon className="w-3 h-3 text-[var(--accent)]" />
                      ) : (
                        <FileText className="w-3 h-3 text-[var(--easy)]" />
                      )
                    }
                  >
                    {q.questionType === "code"
                      ? "Code"
                      : q.questionType === "image"
                        ? "Image"
                        : "Text"}
                  </Badge>

                  {isCodeQuestion && q.codeLanguage && (
                    <Badge variant="info" size="sm" className="font-mono uppercase">
                      {q.codeLanguage}
                    </Badge>
                  )}
                </div>

                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium leading-none ${statusMeta.className}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClassName}`} />
                  {statusMeta.label}
                </span>
              </div>

              <div>
                <h3
                  onClick={() => onEdit(q)}
                  className="text-sm font-semibold text-[var(--ink)] hover:text-[var(--accent)] transition-colors line-clamp-1 cursor-pointer"
                >
                  {q.title}
                </h3>
                <p className="mt-1 text-xs text-[var(--muted)] line-clamp-2 leading-relaxed">
                  {q.statement}
                </p>
              </div>

              {q.codeSnippet && (
                <div className="rounded-lg border border-[var(--border)] bg-[var(--inset)] p-2.5 font-mono text-[11px] text-[var(--ink)] overflow-hidden">
                  <pre className="whitespace-pre-wrap line-clamp-3">{q.codeSnippet}</pre>
                </div>
              )}

              {q.imageUrl && (
                <div className="rounded-lg border border-[var(--border)] bg-[var(--inset)] h-24 flex items-center justify-center overflow-hidden p-1.5">
                  <img
                    src={q.imageUrl}
                    alt={q.title}
                    className="max-h-full object-contain"
                    onError={(e) => {
                      (e.currentTarget as HTMLElement).style.display = "none";
                    }}
                  />
                </div>
              )}

              {q.tags && q.tags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  {q.tags.slice(0, 4).map((tag) => (
                    <Badge key={tag} variant="neutral" size="sm" className="font-mono">
                      #{tag}
                    </Badge>
                  ))}
                  {q.tags.length > 4 && (
                    <span className="text-[11px] font-mono text-[var(--subtle)]">
                      +{q.tags.length - 4}
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-[var(--border)] flex items-center justify-between gap-2 text-xs">
              <span className="text-[11px] font-medium text-[var(--muted)] tabular-nums">
                {q.optionsCount} options · {q.points} pt{q.points !== 1 ? "s" : ""}
              </span>

              <div className="flex items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => onPreview(q)}
                  title="Student preview"
                  leftIcon={<Eye className="w-3.5 h-3.5" />}
                >
                  Preview
                </Button>
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => onEdit(q)}
                  title="Edit MCQ"
                  leftIcon={<Edit3 className="w-3.5 h-3.5" />}
                >
                  Edit
                </Button>
                <Button
                  variant="danger"
                  size="xs"
                  onClick={() => onDelete(q)}
                  title="Delete MCQ"
                  aria-label={`Delete ${q.title}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
};
