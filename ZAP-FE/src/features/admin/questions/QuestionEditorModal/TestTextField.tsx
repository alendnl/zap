"use client";

import React, { useId, useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { isBigText } from "@/lib/questionJson";

const PREVIEW_CHARS = 1_000;

function download(fileName: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

export interface TestTextFieldProps {
  label: string;
  value: string;
  placeholder: string;
  fileName: string;
  /** Only ever called with a full text: what was typed, or a whole file. */
  onChange: (value: string) => void;
}

/** One text of a test. A big one is only shown in part, and that part is no input field: it can
 * be downloaded or replaced by a file, but nothing reads the shortened text back. */
export const TestTextField: React.FC<TestTextFieldProps> = ({ label, value, placeholder, fileName, onChange }) => {
  const id = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Reading a file takes a moment, and other tests may change meanwhile.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const [fileError, setFileError] = useState<string | null>(null);
  const isBig = isBigText(value);

  const handleFile = async (file: File) => {
    setFileError(null);
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (fileInputRef.current) onChangeRef.current(text); // not if the editor was closed
    } catch {
      setFileError(`"${file.name}" could not be read as UTF-8 text. Nothing was changed.`);
    }
  };

  const actionClass =
    "inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:underline cursor-pointer";

  return (
    <div className="min-w-0">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <label htmlFor={isBig ? undefined : id} className="text-[11px] font-medium text-[var(--muted)]">
          {label}
        </label>
        <span className="inline-flex items-center gap-3">
          {isBig && (
            <button type="button" className={actionClass} onClick={() => download(fileName, value)}>
              <Download className="w-3 h-3" />
              Download
            </button>
          )}
          <button type="button" className={actionClass} onClick={() => fileInputRef.current?.click()}>
            <Upload className="w-3 h-3" />
            {isBig ? "Replace with file" : "Use a file"}
          </button>
        </span>
        <input
          ref={fileInputRef}
          type="file"
          aria-label={`${label}: choose a file`}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = ""; // so that the same file can be chosen again
            if (file) void handleFile(file);
          }}
        />
      </div>
      {isBig ? (
        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] text-xs">
          <pre className="max-h-28 overflow-y-auto whitespace-pre-wrap break-all p-2.5 font-mono text-[var(--muted)]">
            {value.slice(0, PREVIEW_CHARS)}…
          </pre>
          <p className="border-t border-[var(--border)] px-2.5 py-1.5 text-[11px] text-[var(--muted)]">
            Showing the first {PREVIEW_CHARS.toLocaleString("en-US")} of {value.length.toLocaleString("en-US")} characters. The full text is kept.
          </p>
        </div>
      ) : (
        <textarea
          id={id}
          rows={3}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 text-xs font-mono text-[var(--ink)] resize-y focus:outline-none focus:border-[var(--accent)]"
        />
      )}
      {fileError && <p role="alert" className="mt-1 text-[11px] text-[var(--hard)]">{fileError}</p>}
    </div>
  );
};
