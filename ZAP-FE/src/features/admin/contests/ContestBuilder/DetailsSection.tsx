"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Building2, Calendar, Mail, Sparkles } from "lucide-react";
import { authApi } from "@/services/authApi";
import type { ContestFormData, ContestStatus } from "@/types/contest";

export interface ContestBuilderFormData extends ContestFormData {
  startTime?: string;
  endTime?: string;
}

export interface DetailsSectionProps {
  formData: ContestBuilderFormData;
  isEditing: boolean;
  onTitleChange: (title: string) => void;
  onPatch: (patch: Partial<ContestBuilderFormData>) => void;
}

export const DetailsSection: React.FC<DetailsSectionProps> = ({
  formData,
  isEditing,
  onTitleChange,
  onPatch,
}) => {
  const [colleges, setColleges] = useState<string[]>([]);
  const [loadingColleges, setLoadingColleges] = useState(true);
  const [emailsText, setEmailsText] = useState(() =>
    (formData.targetEmails ?? []).join(", ")
  );

  const formEmailsKey = (formData.targetEmails ?? []).join(", ");
  useEffect(() => {
    setEmailsText((prev) => {
      const parsedPrev = prev
        .split(",")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
        .join(", ");
      const normalizedKey = (formData.targetEmails ?? [])
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
        .join(", ");
      return parsedPrev === normalizedKey ? prev : formEmailsKey;
    });
  }, [formEmailsKey, formData.targetEmails]);

  useEffect(() => {
    let active = true;
    authApi
      .getColleges()
      .then((list) => {
        if (active) setColleges(list);
      })
      .catch(() => {
        if (active) setColleges([]);
      })
      .finally(() => {
        if (active) setLoadingColleges(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const collegeOptions = useMemo(() => {
    const current = (formData.targetCollege || "").trim();
    if (current && !colleges.some((c) => c.toLowerCase() === current.toLowerCase())) {
      return [current, ...colleges];
    }
    return colleges;
  }, [colleges, formData.targetCollege]);

  const hasInvalidWindow =
    Boolean(formData.startTime) &&
    Boolean(formData.endTime) &&
    new Date(formData.endTime as string).getTime() <=
      new Date(formData.startTime as string).getTime();

  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
      <h2 className="text-sm font-semibold text-[var(--ink)] flex items-center gap-2 pb-3 border-b border-[var(--border)]">
        <Sparkles className="w-4 h-4 text-[var(--accent)]" />
        <span>1. General Assessment Details &amp; Schedule Window</span>
      </h2>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="sm:col-span-2 space-y-1.5">
          <label className="block text-xs font-medium text-[var(--ink)]">
            Contest Title <span className="text-[var(--hard)]">*</span>
          </label>
          <input
            type="text"
            required
            value={formData.title}
            onChange={(e) => onTitleChange(e.target.value)}
            placeholder="e.g. TCS NQT National Placement Benchmark 2026"
            className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-[var(--ink)]">
            URL Slug <span className="text-[var(--hard)]">*</span>
          </label>
          <input
            type="text"
            required
            value={formData.slug}
            onChange={(e) => onPatch({ slug: e.target.value })}
            placeholder="e.g. tcs-nqt-2026-benchmark"
            className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs font-mono text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]"
          />
          {isEditing && (
            <p className="text-[11px] text-[var(--subtle)]">
              Slug stays stable while editing title unless explicitly modified.
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[var(--ink)]">
              Duration (Mins) <span className="text-[var(--hard)]">*</span>
            </label>
            <input
              type="number"
              required
              min={5}
              max={1440}
              value={formData.durationMinutes}
              onChange={(e) =>
                onPatch({
                  durationMinutes: Math.max(
                    5,
                    Number.parseInt(e.target.value, 10) || 60
                  ),
                })
              }
              className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[var(--ink)]">
              Contest State <span className="text-[var(--hard)]">*</span>
            </label>
            <select
              value={formData.status}
              onChange={(e) =>
                onPatch({ status: e.target.value as ContestStatus })
              }
              className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-medium text-[var(--ink)] focus:outline-none focus:border-[var(--accent)] cursor-pointer"
            >
              <option value="PUBLISHED" className="bg-[var(--surface)] text-[var(--ink)]">
                Published
              </option>
              <option value="COMPLETED" className="bg-[var(--surface)] text-[var(--ink)]">
                Completed
              </option>
              <option value="DRAFT" className="bg-[var(--surface)] text-[var(--ink)]">
                Draft
              </option>
              <option value="ARCHIVED" className="bg-[var(--surface)] text-[var(--ink)]">
                Archived
              </option>
            </select>
          </div>
        </div>

        {/* Schedule Window */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium text-[var(--ink)] inline-flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-[var(--muted)]" />
              <span>Start Time (Optional)</span>
            </label>
            {formData.startTime && (
              <button
                type="button"
                onClick={() => onPatch({ startTime: "" })}
                className="text-[11px] text-[var(--subtle)] hover:text-[var(--ink)] cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
          <input
            type="datetime-local"
            value={formData.startTime ?? ""}
            onChange={(e) => onPatch({ startTime: e.target.value })}
            className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium text-[var(--ink)] inline-flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-[var(--muted)]" />
              <span>End Time (Optional)</span>
            </label>
            {formData.endTime && (
              <button
                type="button"
                onClick={() => onPatch({ endTime: "" })}
                className="text-[11px] text-[var(--subtle)] hover:text-[var(--ink)] cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
          <input
            type="datetime-local"
            value={formData.endTime ?? ""}
            onChange={(e) => onPatch({ endTime: e.target.value })}
            className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
          />
          {hasInvalidWindow && (
            <p className="text-[11px] text-[var(--hard)]">
              End time must be after start time.
            </p>
          )}
        </div>

        {/* College Eligibility Restriction */}
        <div className="sm:col-span-2 space-y-1.5">
          <label
            htmlFor="contest-target-college"
            className="text-xs font-medium text-[var(--ink)] inline-flex items-center gap-1.5"
          >
            <Building2 className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span>Target College (Optional)</span>
          </label>
          <select
            id="contest-target-college"
            value={formData.targetCollege ?? ""}
            onChange={(e) =>
              onPatch({ targetCollege: e.target.value ? e.target.value : null })
            }
            disabled={loadingColleges}
            className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-medium text-[var(--ink)] focus:outline-none focus:border-[var(--accent)] cursor-pointer disabled:opacity-60"
          >
            <option value="" className="bg-[var(--surface)] text-[var(--ink)]">
              {loadingColleges
                ? "Loading colleges..."
                : "All Colleges (Open to Everyone)"}
            </option>
            {collegeOptions.map((college) => (
              <option
                key={college}
                value={college}
                className="bg-[var(--surface)] text-[var(--ink)]"
              >
                {college}
              </option>
            ))}
          </select>
          <p className="text-[11px] text-[var(--subtle)]">
            When a specific college is selected, only logged-in students from that college will see and be able to enter this contest.
          </p>
        </div>

        {/* Specific User Emails Eligibility */}
        <div className="sm:col-span-2 space-y-1.5">
          <div className="flex items-center justify-between">
            <label
              htmlFor="contest-target-emails"
              className="text-xs font-medium text-[var(--ink)] inline-flex items-center gap-1.5"
            >
              <Mail className="w-3.5 h-3.5 text-[var(--accent)]" />
              <span>Allowed User Emails (Optional, comma-separated)</span>
            </label>
            <div className="flex items-center gap-2">
              {(formData.targetEmails?.length ?? 0) > 0 && (
                <>
                  <span className="text-[11px] font-mono text-[var(--accent)]">
                    {formData.targetEmails!.length}{" "}
                    {formData.targetEmails!.length === 1 ? "user" : "users"}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setEmailsText("");
                      onPatch({ targetEmails: [] });
                    }}
                    className="text-[11px] text-[var(--subtle)] hover:text-[var(--ink)] cursor-pointer"
                  >
                    Clear
                  </button>
                </>
              )}
            </div>
          </div>
          <input
            id="contest-target-emails"
            type="text"
            value={emailsText}
            onChange={(e) => {
              const raw = e.target.value;
              setEmailsText(raw);
              const parsed = Array.from(
                new Set(
                  raw
                    .split(",")
                    .map((item) => item.trim().toLowerCase())
                    .filter(Boolean)
                )
              );
              onPatch({ targetEmails: parsed });
            }}
            placeholder="e.g. student1@college.edu, student2@gmail.com (leave empty for everyone)"
            className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs font-mono text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]"
          />
          <p className="text-[11px] text-[var(--subtle)]">
            When email IDs are entered, only logged-in users with a matching email will see and be able to enter this contest.
          </p>
        </div>

        <div className="sm:col-span-2 space-y-1.5">
          <label className="block text-xs font-medium text-[var(--ink)]">
            Instructions &amp; Description <span className="text-[var(--hard)]">*</span>
          </label>
          <textarea
            required
            rows={3}
            value={formData.description}
            onChange={(e) => onPatch({ description: e.target.value })}
            placeholder="Detailed guidelines, syllabus topics covered, and timing expectations for students..."
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--inset)] p-3 text-xs text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)] leading-relaxed"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="flex items-start gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3.5 cursor-pointer hover:border-[var(--border-strong)] transition-colors">
            <input
              type="checkbox"
              checked={Boolean(formData.revealPoolAfterCompletion)}
              onChange={(e) => onPatch({ revealPoolAfterCompletion: e.target.checked })}
              className="mt-0.5 h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--accent)] cursor-pointer"
            />
            <span className="space-y-0.5">
              <span className="block text-xs font-medium text-[var(--ink)]">
                Reveal full question pool after completion
              </span>
              <span className="block text-[11px] text-[var(--muted)]">
                When contest state is set to Completed, participants who submitted can also browse all coding questions in the contest pool (read-only).
              </span>
            </span>
          </label>
        </div>
      </div>
    </section>
  );
};
