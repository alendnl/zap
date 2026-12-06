"use client";

import React, { useEffect, useState } from "react";
import { Plus, Sparkles, Trash2 } from "lucide-react";
import { questionsApi } from "@/services/questionsApi";
import { useToast } from "@/components/ui/ToastProvider";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import {
  DEFAULT_IO_SCHEMA,
  type CompareMode,
  type IOMode,
  type IOReturnType,
  type IOSchema,
  type IOType,
  type OutputFormat,
  type QuestionFormData,
} from "@/types/question";

const IO_TYPE_OPTIONS: IOType[] = [
  "int", "long", "double", "bool", "char", "string",
  "int[]", "long[]", "double[]", "bool[]", "char[]", "string[]",
  "int[][]", "long[][]", "double[][]", "bool[][]", "char[][]", "string[][]",
  "TreeNode", "ListNode",
];
const RETURN_TYPE_OPTIONS: IOReturnType[] = [...IO_TYPE_OPTIONS, "void_stdout", "void_inplace"];
const SELECT_CLS =
  "w-full h-8 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]";
const OPT_CLS = "bg-[var(--surface)] text-[var(--ink)]";

export interface IoSchemaStarterTabProps {
  form: QuestionFormData;
  onUpdate: <K extends keyof QuestionFormData>(key: K, value: QuestionFormData[K]) => void;
  onError: (msg: string) => void;
}

export const IoSchemaStarterTab: React.FC<IoSchemaStarterTabProps> = ({ form, onUpdate, onError }) => {
  const toast = useToast();
  const [generating, setGenerating] = useState(false);
  const supported = form.supportedLanguages?.length ? form.supportedLanguages : ["python"];
  const [activeLang, setActiveLang] = useState<string>(supported[0]);

  useEffect(() => {
    if (!supported.includes(activeLang)) setActiveLang(supported[0]);
  }, [activeLang, supported]);

  const schema: IOSchema = form.ioSchema ?? DEFAULT_IO_SCHEMA;
  const params = schema.params ?? [];
  const mutateIndex = schema.mutateParamIndex ?? 0;
  const updateSchema = (patch: Partial<IOSchema>) => onUpdate("ioSchema", { ...schema, ...patch });

  const handleGenerateStarter = async () => {
    setGenerating(true);
    try {
      const generated = await questionsApi.generateStarterCode(schema);
      onUpdate("starterCode", generated);
      toast.success("Starter code generated from I/O Schema.");
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : "Failed to generate starter code.");
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-[var(--border)] bg-[var(--inset)] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-semibold text-[var(--ink)]">I/O Schema (Universal Harness Contract)</h4>
            <p className="text-[11px] text-[var(--muted)]">
              Define parameters and return type once to generate templates across all 5 languages.
            </p>
          </div>
          <Button variant="primary" size="xs" loading={generating} leftIcon={<Sparkles className="w-3.5 h-3.5" />} onClick={() => void handleGenerateStarter()}>
            Generate Starter Code
          </Button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          <div>
            <label className="block text-[10px] font-medium text-[var(--muted)] mb-1">Mode</label>
            <select value={schema.mode} onChange={(e) => updateSchema({ mode: e.target.value as IOMode })} className={SELECT_CLS}>
              {(["FUNCTION", "PROGRAM"] as const).map((m) => <option key={m} value={m} className={OPT_CLS}>{m}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-medium text-[var(--muted)] mb-1">Method Name</label>
            <input
              type="text"
              value={schema.methodName}
              onChange={(e) => updateSchema({ methodName: e.target.value })}
              className="w-full h-8 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
            />
          </div>
          <div>
            <label className="block text-[10px] font-medium text-[var(--muted)] mb-1">Return Type</label>
            <select
              value={schema.returnType}
              onChange={(e) => {
                const returnType = e.target.value as IOReturnType;
                updateSchema({
                  returnType,
                  mutateParamIndex: returnType === "void_inplace" ? schema.mutateParamIndex ?? 0 : schema.mutateParamIndex,
                });
              }}
              className={`${SELECT_CLS} font-mono`}
            >
              {RETURN_TYPE_OPTIONS.map((rt) => <option key={rt} value={rt} className={OPT_CLS}>{rt}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-medium text-[var(--muted)] mb-1">Output Format</label>
            <select value={schema.outputFormat ?? "JSON"} onChange={(e) => updateSchema({ outputFormat: e.target.value as OutputFormat })} className={SELECT_CLS}>
              {(["JSON", "LINES"] as const).map((fmt) => <option key={fmt} value={fmt} className={OPT_CLS}>{fmt}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-medium text-[var(--muted)] mb-1">Compare Mode</label>
            <select value={schema.compareMode ?? "EXACT"} onChange={(e) => updateSchema({ compareMode: e.target.value as CompareMode })} className={SELECT_CLS}>
              {(["EXACT", "UNORDERED", "FLOAT_1E6"] as const).map((cmp) => <option key={cmp} value={cmp} className={OPT_CLS}>{cmp}</option>)}
            </select>
          </div>
        </div>

        {schema.returnType === "void_inplace" && (
          <div className="rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] p-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="block text-xs font-semibold text-[var(--ink)]">Mutate Parameter Index (void_inplace)</span>
              <span className="block text-[11px] text-[var(--muted)]">
                0-based index serialized after execution{params[mutateIndex] ? ` — targeting "${params[mutateIndex].name}"` : ""}.
              </span>
            </div>
            <input
              type="number"
              min={0}
              max={Math.max(0, params.length - 1)}
              value={mutateIndex}
              aria-label="Mutate parameter index"
              onChange={(e) => updateSchema({ mutateParamIndex: Math.max(0, Number.parseInt(e.target.value, 10) || 0) })}
              className="w-24 h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 text-xs font-mono text-center text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
            />
          </div>
        )}

        {schema.mode === "FUNCTION" && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[var(--muted)]">Parameters ({params.length})</span>
              <Button variant="outline" size="xs" leftIcon={<Plus className="w-3 h-3" />} onClick={() => updateSchema({ params: [...params, { name: `arg${params.length}`, type: "int" }] })}>
                Add Param
              </Button>
            </div>
            {params.map((param, pIdx) => (
              <div key={pIdx} className="flex items-center gap-2">
                <input
                  type="text"
                  value={param.name}
                  onChange={(e) => {
                    const next = [...params];
                    next[pIdx] = { ...next[pIdx], name: e.target.value };
                    updateSchema({ params: next });
                  }}
                  placeholder="paramName"
                  className="flex-1 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                />
                <select
                  value={param.type}
                  onChange={(e) => {
                    const next = [...params];
                    next[pIdx] = { ...next[pIdx], type: e.target.value as IOType };
                    updateSchema({ params: next });
                  }}
                  className="w-36 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                >
                  {IO_TYPE_OPTIONS.map((t) => <option key={t} value={t} className={OPT_CLS}>{t}</option>)}
                </select>
                <button type="button" onClick={() => updateSchema({ params: params.filter((_, i) => i !== pIdx) })} aria-label={`Remove parameter ${param.name}`} className="p-1 text-[var(--subtle)] hover:text-[var(--hard)] cursor-pointer">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-semibold text-[var(--ink)]">Starter Code Templates</h4>
            <p className="text-[11px] text-[var(--muted)]">Boilerplate signatures loaded into the Monaco editor per language.</p>
          </div>
          <div className="flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--inset)] p-1 overflow-x-auto">
            {supported.map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => setActiveLang(lang)}
                className={cn(
                  "px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                  activeLang === lang ? "bg-[var(--surface)] text-[var(--ink)] border border-[var(--border-strong)]" : "text-[var(--muted)] border border-transparent hover:text-[var(--ink)]"
                )}
              >
                {lang}
              </button>
            ))}
          </div>
        </div>
        <textarea
          rows={11}
          value={form.starterCode?.[activeLang] ?? ""}
          onChange={(e) => onUpdate("starterCode", { ...(form.starterCode ?? {}), [activeLang]: e.target.value })}
          className="w-full rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3 text-xs font-mono text-[var(--ink)] resize-y focus:outline-none focus:border-[var(--accent)] leading-relaxed"
        />
      </div>
    </div>
  );
};
