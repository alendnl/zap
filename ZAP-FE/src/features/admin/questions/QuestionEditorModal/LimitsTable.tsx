"use client";

import React, { useId } from "react";
import { SUPPORTED_LANGUAGES } from "@/config/languages";
import { LIMIT_FIELDS, limitError, limitsFor, withExecutionLimits, type LimitField } from "@/lib/questionLimits";
import { cn } from "@/lib/cn";
import type { ExecutionLimits } from "@/types/question";
import type { LimitsLanguagesTabProps } from "./LimitsLanguagesTab";

const HEADERS: Record<LimitField, string> = {
  timeMs: "Time (ms)",
  memoryMb: "Memory (MB)",
  outputKb: "Output (KB)",
};

/** Time, memory and output for each language, with a first row that sets all of them. */
export const LimitsTable: React.FC<LimitsLanguagesTabProps> = ({ form, opened, onUpdate }) => {
  const { languageLimits } = form;
  const all = languageLimits ? Object.keys(languageLimits) : [];
  const supported = (form.supportedLanguages ?? []).filter((language) => all.includes(language));
  const errorOf = (language: string, field: LimitField) =>
    limitError(field, limitsFor(form, language)?.[field] ?? NaN, limitsFor(opened, language)?.[field]);
  // A language that is turned off is shown only if its numbers would stop the saving.
  const rows = SUPPORTED_LANGUAGES.filter(
    ({ id }) => all.includes(id) && (supported.includes(id) || LIMIT_FIELDS.some((field) => errorOf(id, field)))
  );

  const setLimit = (languages: string[], field: LimitField, value: number) => {
    if (!languageLimits) {
      onUpdate("executionLimits", { ...form.executionLimits, [field]: value });
      return;
    }
    const changed = languages.map((language) => [language, { ...languageLimits[language], [field]: value }]);
    onUpdate("languageLimits", { ...languageLimits, ...Object.fromEntries(changed) });
  };

  /** The number that all shown languages have, or null if they differ. */
  const commonValue = (field: LimitField): number | null => {
    if (!languageLimits) return form.executionLimits[field];
    const values = supported.map((language) => languageLimits[language][field]);
    return values.every((value) => Object.is(value, values[0])) ? (values[0] ?? null) : null;
  };

  const oldJudge: ExecutionLimits = withExecutionLimits(form, opened).executionLimits;

  return (
    <div>
      <h4 className="text-xs font-semibold text-[var(--ink)] mb-1">Limits for Each Test</h4>
      <p className="text-[11px] text-[var(--muted)] mb-3">
        {languageLimits
          ? "The first row sets every language, also those that are turned off below."
          : "These limits apply to every language."}
      </p>

      <div className="grid grid-cols-[minmax(4.5rem,auto)_repeat(3,minmax(0,1fr))] sm:max-w-2xl items-start gap-x-2 sm:gap-x-3 gap-y-2">
        <span />
        {LIMIT_FIELDS.map((field) => (
          <span key={field} className="text-[11px] font-medium text-[var(--muted)]">{HEADERS[field]}</span>
        ))}

        <RowLabel>All languages</RowLabel>
        {LIMIT_FIELDS.map((field) => (
          <LimitInput
            key={field}
            label={`All languages: ${HEADERS[field]}`}
            value={commonValue(field)}
            error={languageLimits ? null : errorOf("", field)}
            onChange={(value) => setLimit(all, field, value)}
          />
        ))}

        {rows.length > 0 && <div className="col-span-4 border-t border-[var(--border)]" />}
        {rows.map(({ id, shortLabel }) => (
          <React.Fragment key={id}>
            <RowLabel>
              {shortLabel}
              {!supported.includes(id) && <span className="block text-[10px] text-[var(--subtle)]">turned off</span>}
            </RowLabel>
            {LIMIT_FIELDS.map((field) => (
              <LimitInput
                key={field}
                label={`${shortLabel}: ${HEADERS[field]}`}
                value={limitsFor(form, id)?.[field] ?? NaN}
                error={errorOf(id, field)}
                onChange={(value) => setLimit([id], field, value)}
              />
            ))}
          </React.Fragment>
        ))}
      </div>

      {/* Remove with the old executor (task 15 of judge-build-plan.md). */}
      {languageLimits && LIMIT_FIELDS.every((field) => Number.isFinite(oldJudge[field])) && (
        <p className="mt-3 text-[11px] text-[var(--muted)]">
          The old judge has one set of limits for all languages. It uses {oldJudge.timeMs} ms and {oldJudge.outputKb} KB of output, never less than the highest limit above.
        </p>
      )}
    </div>
  );
};

const RowLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="flex min-h-9 flex-col justify-center text-xs font-semibold text-[var(--ink)]">{children}</span>
);

/** An empty input is NaN, and null means that the languages differ. */
const LimitInput: React.FC<{
  label: string;
  value: number | null;
  error: string | null;
  onChange: (value: number) => void;
}> = ({ label, value, error, onChange }) => {
  const errorId = useId();
  return (
    <div className="min-w-0">
      <input
        type="number"
        step="any"
        aria-label={label}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : undefined}
        value={value === null || Number.isNaN(value) ? "" : value}
        placeholder={value === null ? "differs" : undefined}
        onChange={(e) => onChange(e.target.value === "" ? NaN : Number(e.target.value))}
        className={cn(
          "w-full h-9 rounded-lg border bg-[var(--inset)] px-2 sm:px-3 text-xs font-mono text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]",
          error ? "border-[var(--hard)]" : "border-[var(--border)]"
        )}
      />
      {error && <p id={errorId} className="mt-1 text-[11px] text-[var(--hard)]">{error}</p>}
    </div>
  );
};
