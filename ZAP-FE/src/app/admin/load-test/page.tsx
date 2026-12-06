"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  BarChart2,
  Cpu,
  Database,
  Download,
  Flame,
  Globe,
  History,
  Info,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sliders,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Zap,
} from "lucide-react";
import { AdminShell } from "@/components/layout/AdminShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/ToastProvider";
import { AdminAuthGuard } from "@/features/admin/shared/AdminAuthGuard";
import { DEFAULT_LOAD_TEST_PRESETS } from "@/lib/load-test/presets";
import { LoadTestRunner } from "@/lib/load-test/runner";
import {
  DEFAULT_SPIKE_CONFIG,
  type LiveMetrics,
  type LoadTestRunReport,
  type RampUpStyle,
  type SupportedLanguage,
  type UnifiedLoadTestConfig,
  type WorkloadComplexity,
} from "@/lib/load-test/types";
import {
  loadTestApi,
  type LowerDataStats,
  type SavedLoadTestConfig,
} from "@/services/loadTestApi";
import type { Student } from "@/types/auth";

type ActiveTab = "config" | "monitor" | "results" | "history";

interface ReportBreakdownMetric {
  count?: number;
  fails?: number;
  avg_ms?: number;
  p50_ms?: number;
  p95_ms?: number;
  max_ms?: number;
}

type StoredRunReport = LoadTestRunReport & { _id?: string };

interface DeleteConfirmState {
  type: "config" | "run";
  id: string;
  label: string;
}

const AVAILABLE_LANGUAGES: { id: SupportedLanguage; label: string; badge: string }[] = [
  { id: "cpp", label: "C++ (g++)", badge: "Compilation Heavy" },
  { id: "java", label: "Java (javac/JVM)", badge: "Memory & Compilation Heavy" },
  { id: "python", label: "Python (3.14)", badge: "Interpreted Sandbox" },
  { id: "c", label: "C (gcc)", badge: "Fast Compilation" },
  { id: "javascript", label: "JavaScript (Node)", badge: "V8 Engine" },
];

const DEFAULT_API_ENDPOINTS = [
  { id: "/api/v1/questions?summary=true", label: "Questions Listing (/api/v1/questions)", desc: "Reads active algorithmic problems" },
  { id: "/api/v1/mcq", label: "MCQ Listing (/api/v1/mcq)", desc: "Reads active multiple choice bank" },
  { id: "/api/v1/contests", label: "Contests Listing (/api/v1/contests)", desc: "Reads active & upcoming contests" },
  { id: "/api/v1/submissions", label: "Submissions Feed (/api/v1/submissions)", desc: "Reads recent platform submissions" },
  { id: "/api/v1/auth/signup", label: "Synthetic User Signup (/api/v1/auth/signup)", desc: "Generates new QA student account" },
];

const SERVICE_BADGE: Record<UnifiedLoadTestConfig["targetService"], { label: string; tone: string }> = {
  api: { label: "API", tone: "bg-[var(--info-bg)] text-[var(--info)] border border-[var(--info)]/30" },
  executor: { label: "EXECUTOR", tone: "bg-[var(--med-bg)] text-[var(--med)] border border-[var(--med)]/30" },
  executor_spike: { label: "SPIKE PULSE", tone: "bg-[var(--hard-bg)] text-[var(--hard)] border border-[var(--hard)]/30" },
};

const LoadTestingStudioContent: React.FC<{ student: Student; onLogout: () => void }> = ({
  student,
  onLogout,
}) => {
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<ActiveTab>("config");
  const [config, setConfig] = useState<UnifiedLoadTestConfig>(DEFAULT_LOAD_TEST_PRESETS[0]);
  const [selectedPresetIndex, setSelectedPresetIndex] = useState<number>(0);

  const runnerRef = useRef<LoadTestRunner | null>(null);
  const [liveMetrics, setLiveMetrics] = useState<LiveMetrics | null>(null);
  const [isTestActive, setIsTestActive] = useState<boolean>(false);
  const [lastReport, setLastReport] = useState<LoadTestRunReport | null>(null);

  const [autoScrollLogs, setAutoScrollLogs] = useState(true);
  const logsContainerRef = useRef<HTMLDivElement>(null);

  const [dataStats, setDataStats] = useState<LowerDataStats | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);
  const [cleanModalOpen, setCleanModalOpen] = useState(false);
  const [cleanTarget, setCleanTarget] = useState<"synthetic" | "all_test_data">("synthetic");
  const [cleanConfirmText, setCleanConfirmText] = useState("");
  const [cleaningInProgress, setCleaningInProgress] = useState(false);
  const [cleanMessage, setCleanMessage] = useState<string | null>(null);

  const [savedConfigs, setSavedConfigs] = useState<SavedLoadTestConfig[]>([]);
  const [historicalRuns, setHistoricalRuns] = useState<StoredRunReport[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [savingPreset, setSavingPreset] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<DeleteConfirmState | null>(null);
  const [deletingItem, setDeletingItem] = useState(false);

  const fetchDbStats = useCallback(async () => {
    setLoadingStats(true);
    try {
      setDataStats(await loadTestApi.getDataStats(student.email));
    } catch (err: unknown) {
      console.error("Failed fetching lower DB stats", err);
    } finally {
      setLoadingStats(false);
    }
  }, [student.email]);

  const fetchHistoryAndConfigs = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const [configs, runs] = await Promise.all([
        loadTestApi.listConfigs(student.email),
        loadTestApi.listRuns(student.email, 20),
      ]);
      setSavedConfigs(configs);
      setHistoricalRuns(runs as StoredRunReport[]);
    } catch (err: unknown) {
      console.error("Failed fetching configs/runs", err);
    } finally {
      setLoadingHistory(false);
    }
  }, [student.email]);

  useEffect(() => {
    void fetchDbStats();
    void fetchHistoryAndConfigs();
  }, [fetchDbStats, fetchHistoryAndConfigs]);

  useEffect(() => {
    if (autoScrollLogs && logsContainerRef.current) {
      logsContainerRef.current.scrollTop = logsContainerRef.current.scrollHeight;
    }
  }, [liveMetrics?.recentLogs, autoScrollLogs]);

  const handleSelectPreset = (index: number) => {
    setSelectedPresetIndex(index);
    const preset = DEFAULT_LOAD_TEST_PRESETS[index];
    if (preset) {
      setConfig(JSON.parse(JSON.stringify(preset)) as UnifiedLoadTestConfig);
    }
  };

  const handleStartTest = async () => {
    if (isTestActive) return;
    setActiveTab("monitor");
    setIsTestActive(true);
    const runner = new LoadTestRunner(config, (updatedMetrics) => setLiveMetrics(updatedMetrics));
    runnerRef.current = runner;
    try {
      const report = await runner.start();
      setLastReport(report);
      setIsTestActive(false);
      setActiveTab("results");
      try {
        await loadTestApi.recordRun(student.email, {
          configName: report.configName,
          targetService: report.targetService,
          status: report.status,
          startedAt: report.startedAt,
          completedAt: report.completedAt,
          summary: report.summary,
          testConfigSnapshot: report.testConfigSnapshot,
        });
        void fetchDbStats();
        void fetchHistoryAndConfigs();
      } catch (saveErr: unknown) {
        console.warn("Failed recording run in DB", saveErr);
      }
    } catch (err: unknown) {
      console.error("Test run error", err);
      toast.error("Load test failed", err instanceof Error ? err.message : "Execution interrupted.");
      setIsTestActive(false);
    }
  };

  const handlePauseResume = () => {
    if (!runnerRef.current) return;
    if (liveMetrics?.status === "PAUSED") runnerRef.current.resume();
    else runnerRef.current.pause();
  };

  const handleAbort = () => {
    if (!runnerRef.current) return;
    runnerRef.current.abort();
    setIsTestActive(false);
  };

  const handleSavePreset = async () => {
    if (savingPreset) return;
    setSavingPreset(true);
    try {
      await loadTestApi.createConfig(student.email, {
        name: config.name,
        description: config.description || "Custom configured test profile",
        targetService: config.targetService,
        config,
      });
      toast.success("Preset saved", `"${config.name}" saved to QA Lower DB.`);
      void fetchHistoryAndConfigs();
    } catch (err: unknown) {
      toast.error("Failed saving preset", err instanceof Error ? err.message : "Could not save configuration.");
    } finally {
      setSavingPreset(false);
    }
  };

  const confirmDeleteItem = async () => {
    if (!deleteConfirm) return;
    setDeletingItem(true);
    try {
      if (deleteConfirm.type === "config") {
        await loadTestApi.deleteConfig(student.email, deleteConfirm.id);
        toast.success("Configuration deleted", `Removed "${deleteConfirm.label}".`);
      } else {
        await loadTestApi.deleteRun(student.email, deleteConfirm.id);
        toast.success("Run deleted", `Removed "${deleteConfirm.label}" from history.`);
      }
      setDeleteConfirm(null);
      void fetchHistoryAndConfigs();
    } catch (err: unknown) {
      toast.error("Delete failed", err instanceof Error ? err.message : "Could not delete record.");
    } finally {
      setDeletingItem(false);
    }
  };

  const handleCleanData = async () => {
    if (cleanConfirmText.trim().toLowerCase() !== "clean-lower") {
      toast.warning("Confirmation required", "Type 'clean-lower' to proceed.");
      return;
    }
    setCleaningInProgress(true);
    setCleanMessage(null);
    try {
      const res = await loadTestApi.cleanLowerData(student.email, cleanTarget, cleanConfirmText);
      setCleanMessage(res.message);
      toast.success("QA Lower DB cleaned", res.message);
      void fetchDbStats();
      setTimeout(() => {
        setCleanModalOpen(false);
        setCleanConfirmText("");
        setCleanMessage(null);
      }, 2000);
    } catch (err: unknown) {
      toast.error("Cleanup failed", err instanceof Error ? err.message : "Could not purge lower DB data.");
    } finally {
      setCleaningInProgress(false);
    }
  };

  const handleExportJson = () => {
    if (!lastReport) return;
    const blob = new Blob([JSON.stringify(lastReport, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const name = lastReport.configName.toLowerCase().replace(/\s+/g, "_");
    link.href = url;
    link.download = `zap_loadtest_${name}_${new Date().toISOString().split("T")[0]}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const totalEstimatedRequests =
    config.targetService === "api"
      ? config.apiConfig.users *
        Math.max(1, Math.floor(config.apiConfig.durationSeconds / Math.max(0.2, (config.apiConfig.thinkTimeMs + 100) / 1000)))
      : config.targetService === "executor_spike"
        ? config.spikeConfig?.stopMode === "requests"
          ? (config.spikeConfig?.totalRequests ?? 100)
          : Math.round(((config.spikeConfig?.durationSeconds ?? 30) / Math.max(config.spikeConfig?.intervalSeconds ?? 1, 0.1)) * (config.spikeConfig?.submissionsPerInterval ?? 2))
        : config.executorConfig.users * config.executorConfig.submissionsPerUser;

  const syntheticItemCount = dataStats ? dataStats.syntheticUsersCount + dataStats.syntheticSubmissionsCount : null;

  return (
    <AdminShell
      activeItem="load-test"
      student={student}
      onLogout={onLogout}
      rightAction={
        <div className="flex items-center gap-2">
          <Badge variant="easy" icon={<ShieldCheck className="w-3.5 h-3.5" />} className="hidden md:inline-flex font-mono font-semibold">
            LOWER DB LOCKED: zap_platform_lower
          </Badge>
          <Button
            variant="secondary"
            size="sm"
            loading={loadingStats}
            leftIcon={<Database className="w-3.5 h-3.5 text-[var(--info)]" />}
            onClick={() => {
              void fetchDbStats();
              setCleanModalOpen(true);
            }}
            title="Inspect Lower DB data and purge synthetic test records"
          >
            <span>Clean Lower DB</span>
            {syntheticItemCount !== null && (
              <span className="ml-1 px-1.5 py-0.5 rounded bg-[var(--info-bg)] text-[var(--info)] text-[10px] font-mono tabular-nums">
                {syntheticItemCount}
              </span>
            )}
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Studio Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--med-bg)] border border-[var(--med)]/30 text-[var(--med)] flex items-center justify-center shrink-0">
              <Flame className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold text-[var(--ink)] tracking-tight">Load Testing Studio</h1>
                <Badge variant="accent" className="font-mono uppercase text-[10px]">In-Browser Runner</Badge>
                <Badge variant="easy" className="md:hidden font-mono text-[10px]">QA DB Locked</Badge>
              </div>
              <p className="text-xs text-[var(--muted)] mt-0.5">
                Direct front-end stress engine testing server compute with strict QA lower database isolation.
              </p>
            </div>
          </div>
        </div>

        {/* Sticky Tab Bar aligned cleanly beneath AdminShell 52px header */}
        <div className="sticky top-[52px] z-20 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]/95 backdrop-blur-md px-2 py-1.5 flex items-center gap-1 overflow-x-auto no-scrollbar">
          {[
            { id: "config" as const, label: "Configure & Presets", icon: Sliders },
            { id: "monitor" as const, label: "Live Monitor", icon: Activity, activeDot: isTestActive },
            { id: "results" as const, label: "Results & Analytics", icon: BarChart2, badge: lastReport ? `${lastReport.summary.totalRequests} reqs` : undefined },
            { id: "history" as const, label: "Saved Configs & History", icon: History, badge: String(historicalRuns.length) },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  isActive
                    ? "bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)]"
                    : "text-[var(--muted)] border border-transparent hover:text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
                {tab.activeDot && <span className="w-2 h-2 rounded-full bg-[var(--easy)] animate-pulse" />}
                {tab.badge && (
                  <span className="px-1.5 py-0.5 rounded bg-[var(--inset)] border border-[var(--border)] text-[var(--muted)] text-[10px] font-mono tabular-nums">
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* TAB 1: CONFIGURE & PRESETS */}
        {activeTab === "config" && (
          <div className="space-y-6">
            <div className="p-4 rounded-xl bg-[var(--surface)] border border-[var(--border)] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--muted)] flex items-center gap-2">
                  <Sparkles className="w-3.5 h-3.5 text-[var(--med)]" />
                  Select Pre-Configured Test Profile
                </span>
                <span className="text-[11px] text-[var(--subtle)]">Click any card to populate parameters</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {DEFAULT_LOAD_TEST_PRESETS.map((preset, idx) => {
                  const isSelected = selectedPresetIndex === idx;
                  const isApi = preset.targetService === "api";
                  const isSpike = preset.targetService === "executor_spike";
                  const svc = SERVICE_BADGE[preset.targetService];
                  return (
                    <button
                      key={preset.name}
                      type="button"
                      onClick={() => handleSelectPreset(idx)}
                      className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer flex flex-col justify-between gap-2.5 ${
                        isSelected
                          ? "bg-[var(--accent-soft)] border-[var(--accent)]"
                          : "bg-[var(--inset)] border-[var(--border)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-hover)]"
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-xs text-[var(--ink)]">{preset.name}</span>
                          <span className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase shrink-0 ${svc.tone}`}>
                            {svc.label}
                          </span>
                        </div>
                        <p className="text-[11px] text-[var(--muted)] line-clamp-2">{preset.description}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-[10px] font-mono text-[var(--muted)] border-t border-[var(--border)] pt-2">
                        <span>
                          {isSpike
                            ? `${preset.spikeConfig?.submissionsPerInterval || 2} subs / ${preset.spikeConfig?.intervalSeconds ?? 1.0}s`
                            : `${isApi ? preset.apiConfig.users : preset.executorConfig.users} VUs`}
                        </span>
                        <span>
                          {isSpike
                            ? preset.spikeConfig?.stopMode === "duration" ? `${preset.spikeConfig?.durationSeconds}s` : `${preset.spikeConfig?.totalRequests} reqs`
                            : isApi ? `${preset.apiConfig.durationSeconds}s` : `${preset.executorConfig.submissionsPerUser} subs/user`}
                        </span>
                        <span className="uppercase">
                          {isSpike ? "PULSE SPIKE" : isApi ? preset.apiConfig.rampUpStyle : preset.executorConfig.rampUpStyle}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-[var(--surface)] border border-[var(--border)] space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--ink)] flex items-center gap-2">
                    <Zap className="w-4 h-4 text-[var(--med)]" />
                    Target System / Subsystem
                  </h3>
                  <p className="text-xs text-[var(--muted)]">
                    Select whether to stress general REST API routes or the compiler sandbox execution engine.
                  </p>
                </div>

                <div className="inline-flex p-1 rounded-xl bg-[var(--inset)] border border-[var(--border)] flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() => setConfig((prev) => ({ ...prev, targetService: "api" }))}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      config.targetService === "api" ? "bg-[var(--info)] text-white" : "text-[var(--muted)] hover:text-[var(--ink)]"
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>ZAP API (REST)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfig((prev) => ({ ...prev, targetService: "executor", executorConfig: { ...prev.executorConfig, mode: "full_submission" } }))}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      config.targetService === "executor" ? "bg-[var(--med)] text-white" : "text-[var(--muted)] hover:text-[var(--ink)]"
                    }`}
                  >
                    <Cpu className="w-3.5 h-3.5" />
                    <span>ZAP Executor (VUs)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfig((prev) => ({ ...prev, targetService: "executor_spike", spikeConfig: prev.spikeConfig || { ...DEFAULT_SPIKE_CONFIG } }))}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      config.targetService === "executor_spike" ? "bg-[var(--hard)] text-white" : "text-[var(--muted)] hover:text-[var(--ink)]"
                    }`}
                  >
                    <Zap className="w-3.5 h-3.5" />
                    <span>ZAP Executor Spike (Pulse / Sustained)</span>
                  </button>
                </div>
              </div>

              <div
                className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
                  config.targetService === "api"
                    ? "bg-[var(--info-bg)] border-[var(--info)]/30 text-[var(--ink)]"
                    : config.targetService === "executor_spike"
                      ? "bg-[var(--hard-bg)] border-[var(--hard)]/30 text-[var(--ink)]"
                      : "bg-[var(--med-bg)] border-[var(--med)]/30 text-[var(--ink)]"
                }`}
              >
                <Info className="w-4 h-4 mt-0.5 shrink-0 text-[var(--accent)]" />
                <div className="text-[var(--muted)]">
                  {config.targetService === "api" ? (
                    <span><strong className="text-[var(--ink)]">ZAP API Mode:</strong> Stresses the central FastAPI REST service (questions, MCQs, contests, submissions feed, and synthetic user registration).</span>
                  ) : config.targetService === "executor_spike" ? (
                    <span><strong className="text-[var(--ink)]">ZAP Executor Spike Mode:</strong> Sustained interval pulse dispatching submission batches directly to Cloud Tasks and <code className="font-mono text-[var(--ink)]">zap-executor</code> autoscaling.</span>
                  ) : (
                    <span><strong className="text-[var(--ink)]">ZAP Executor Mode:</strong> Stresses the isolated compiler sandbox container with virtual users across C++, Java, Python, C, and JavaScript.</span>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 space-y-6">
                <div className="p-5 rounded-xl bg-[var(--surface)] border border-[var(--border)] space-y-4">
                  <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--muted)]">1. Test Identity & Concurrency</h4>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-[var(--ink)] mb-1">Test Profile Name</label>
                      <input
                        type="text"
                        value={config.name}
                        onChange={(e) => setConfig((prev) => ({ ...prev, name: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg bg-[var(--inset)] border border-[var(--border)] text-[var(--ink)] text-xs focus:outline-none focus:border-[var(--accent)]"
                      />
                    </div>

                    {config.targetService !== "executor_spike" ? (
                      <div>
                        <label className="block text-xs font-semibold text-[var(--ink)] mb-1">Ramp-Up Profile</label>
                        <select
                          value={config.targetService === "api" ? config.apiConfig.rampUpStyle : config.executorConfig.rampUpStyle}
                          onChange={(e) => {
                            const val = e.target.value as RampUpStyle;
                            setConfig((prev) =>
                              config.targetService === "api"
                                ? { ...prev, apiConfig: { ...prev.apiConfig, rampUpStyle: val } }
                                : { ...prev, executorConfig: { ...prev.executorConfig, rampUpStyle: val } }
                            );
                          }}
                          className="w-full px-3 py-2 rounded-lg bg-[var(--inset)] border border-[var(--border)] text-[var(--ink)] text-xs focus:outline-none focus:border-[var(--accent)]"
                        >
                          <option value="instant">Instant Spike (All VUs start immediately)</option>
                          <option value="gradual">Gradual Linear Ramp-Up (Slow to high)</option>
                        </select>
                      </div>
                    ) : (
                      <div>
                        <label className="block text-xs font-semibold text-[var(--ink)] mb-1">Spike Dispatch Strategy</label>
                        <div className="px-3 py-2 rounded-lg bg-[var(--inset)] border border-[var(--border)] text-[var(--hard)] font-mono text-xs font-semibold">
                          Fixed Interval Pulse (Direct Cloud Tasks)
                        </div>
                      </div>
                    )}
                  </div>

                  {config.targetService === "api" ? (
                    <div className="space-y-4 pt-2">
                      <div>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-[var(--muted)]">Virtual Users (Concurrency):</span>
                          <span className="font-mono font-bold text-[var(--info)]">{config.apiConfig.users} users</span>
                        </div>
                        <input type="range" min={1} max={150} value={config.apiConfig.users} onChange={(e) => setConfig((prev) => ({ ...prev, apiConfig: { ...prev.apiConfig, users: Number(e.target.value) } }))} className="w-full accent-[var(--accent)] cursor-pointer" />
                      </div>
                      <div>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-[var(--muted)]">Test Duration:</span>
                          <span className="font-mono font-bold text-[var(--info)]">{config.apiConfig.durationSeconds} seconds</span>
                        </div>
                        <input type="range" min={5} max={180} step={5} value={config.apiConfig.durationSeconds} onChange={(e) => setConfig((prev) => ({ ...prev, apiConfig: { ...prev.apiConfig, durationSeconds: Number(e.target.value) } }))} className="w-full accent-[var(--accent)] cursor-pointer" />
                      </div>
                      {config.apiConfig.rampUpStyle === "gradual" && (
                        <div>
                          <div className="flex justify-between text-xs mb-1">
                            <span className="text-[var(--muted)]">Spawn Rate:</span>
                            <span className="font-mono font-bold text-[var(--info)]">{config.apiConfig.spawnRate} users / sec</span>
                          </div>
                          <input type="range" min={1} max={25} value={config.apiConfig.spawnRate} onChange={(e) => setConfig((prev) => ({ ...prev, apiConfig: { ...prev.apiConfig, spawnRate: Number(e.target.value) } }))} className="w-full accent-[var(--accent)] cursor-pointer" />
                        </div>
                      )}
                      <div>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-[var(--muted)]">Think Time / Request Delay:</span>
                          <span className="font-mono font-bold text-[var(--info)]">{config.apiConfig.thinkTimeMs} ms</span>
                        </div>
                        <input type="range" min={0} max={2000} step={50} value={config.apiConfig.thinkTimeMs} onChange={(e) => setConfig((prev) => ({ ...prev, apiConfig: { ...prev.apiConfig, thinkTimeMs: Number(e.target.value) } }))} className="w-full accent-[var(--accent)] cursor-pointer" />
                      </div>
                    </div>
                  ) : config.targetService === "executor_spike" ? (
                    <div className="space-y-5 pt-2">
                      <div>
                        <div className="flex justify-between items-center text-xs mb-1">
                          <span className="text-[var(--muted)] font-medium">Submissions per Interval (Batch Size):</span>
                          <span className="font-mono font-bold text-[var(--hard)] bg-[var(--hard-bg)] px-2 py-0.5 rounded border border-[var(--hard)]/25">
                            {config.spikeConfig?.submissionsPerInterval || 2} submissions / burst
                          </span>
                        </div>
                        <input type="range" min={1} max={20} step={1} value={config.spikeConfig?.submissionsPerInterval || 2} onChange={(e) => setConfig((prev) => ({ ...prev, spikeConfig: { ...(prev.spikeConfig || DEFAULT_SPIKE_CONFIG), submissionsPerInterval: Number(e.target.value) } }))} className="w-full accent-[var(--hard)] cursor-pointer" />
                      </div>
                      <div>
                        <div className="flex justify-between items-center text-xs mb-1">
                          <span className="text-[var(--muted)] font-medium">Time Interval Between Submissions:</span>
                          <span className="font-mono font-bold text-[var(--hard)] bg-[var(--hard-bg)] px-2 py-0.5 rounded border border-[var(--hard)]/25">
                            {config.spikeConfig?.intervalSeconds ?? 1.0}s delay
                          </span>
                        </div>
                        <input type="range" min={0} max={5} step={0.1} value={config.spikeConfig?.intervalSeconds ?? 1.0} onChange={(e) => setConfig((prev) => ({ ...prev, spikeConfig: { ...(prev.spikeConfig || DEFAULT_SPIKE_CONFIG), intervalSeconds: Number(e.target.value) } }))} className="w-full accent-[var(--hard)] cursor-pointer" />
                      </div>
                      <div className="p-3.5 rounded-xl bg-[var(--inset)] border border-[var(--border)] space-y-3">
                        <label className="block text-xs font-semibold text-[var(--ink)]">Stop Condition (Select One)</label>
                        <div className="grid grid-cols-2 gap-2">
                          {(["requests", "duration"] as const).map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => setConfig((prev) => ({ ...prev, spikeConfig: { ...(prev.spikeConfig || DEFAULT_SPIKE_CONFIG), stopMode: mode } }))}
                              className={`py-2 px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                                config.spikeConfig?.stopMode === mode
                                  ? "bg-[var(--hard)] text-white border-transparent"
                                  : "bg-[var(--surface)] border-[var(--border)] text-[var(--muted)] hover:text-[var(--ink)]"
                              }`}
                            >
                              {mode === "requests" ? "Total Submissions" : "Total Test Duration"}
                            </button>
                          ))}
                        </div>
                        {config.spikeConfig?.stopMode === "duration" ? (
                          <div>
                            <div className="flex justify-between items-center text-xs mb-1">
                              <span className="text-[var(--muted)]">Total Duration Limit:</span>
                              <span className="font-mono font-bold text-[var(--hard)]">{config.spikeConfig?.durationSeconds || 30} seconds</span>
                            </div>
                            <input type="range" min={5} max={600} step={5} value={config.spikeConfig?.durationSeconds || 30} onChange={(e) => setConfig((prev) => ({ ...prev, spikeConfig: { ...(prev.spikeConfig || DEFAULT_SPIKE_CONFIG), durationSeconds: Number(e.target.value) } }))} className="w-full accent-[var(--hard)] cursor-pointer" />
                          </div>
                        ) : (
                          <div>
                            <div className="flex justify-between items-center text-xs mb-1">
                              <span className="text-[var(--muted)]">Total Requests Limit:</span>
                              <span className="font-mono font-bold text-[var(--hard)]">{config.spikeConfig?.totalRequests || 100} submissions</span>
                            </div>
                            <input type="range" min={10} max={2000} step={10} value={config.spikeConfig?.totalRequests || 100} onChange={(e) => setConfig((prev) => ({ ...prev, spikeConfig: { ...(prev.spikeConfig || DEFAULT_SPIKE_CONFIG), totalRequests: Number(e.target.value) } }))} className="w-full accent-[var(--hard)] cursor-pointer" />
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4 pt-2">
                      <div>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-[var(--muted)]">Virtual Users (Simultaneous Coders):</span>
                          <span className="font-mono font-bold text-[var(--med)]">{config.executorConfig.users} users</span>
                        </div>
                        <input type="range" min={1} max={50} value={config.executorConfig.users} onChange={(e) => setConfig((prev) => ({ ...prev, executorConfig: { ...prev.executorConfig, users: Number(e.target.value) } }))} className="w-full accent-[var(--med)] cursor-pointer" />
                      </div>
                      <div>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-[var(--muted)]">Submissions per User:</span>
                          <span className="font-mono font-bold text-[var(--med)]">{config.executorConfig.submissionsPerUser} submissions</span>
                        </div>
                        <input type="range" min={1} max={15} value={config.executorConfig.submissionsPerUser} onChange={(e) => setConfig((prev) => ({ ...prev, executorConfig: { ...prev.executorConfig, submissionsPerUser: Number(e.target.value) } }))} className="w-full accent-[var(--med)] cursor-pointer" />
                      </div>
                      {config.executorConfig.rampUpStyle === "gradual" && (
                        <div>
                          <div className="flex justify-between text-xs mb-1">
                            <span className="text-[var(--muted)]">Spawn Rate:</span>
                            <span className="font-mono font-bold text-[var(--med)]">{config.executorConfig.spawnRate} users / sec</span>
                          </div>
                          <input type="range" min={1} max={10} value={config.executorConfig.spawnRate} onChange={(e) => setConfig((prev) => ({ ...prev, executorConfig: { ...prev.executorConfig, spawnRate: Number(e.target.value) } }))} className="w-full accent-[var(--med)] cursor-pointer" />
                        </div>
                      )}
                      <div>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-[var(--muted)]">Think Time Between Submissions:</span>
                          <span className="font-mono font-bold text-[var(--med)]">{config.executorConfig.thinkTimeMs} ms</span>
                        </div>
                        <input type="range" min={0} max={3000} step={100} value={config.executorConfig.thinkTimeMs} onChange={(e) => setConfig((prev) => ({ ...prev, executorConfig: { ...prev.executorConfig, thinkTimeMs: Number(e.target.value) } }))} className="w-full accent-[var(--med)] cursor-pointer" />
                      </div>
                    </div>
                  )}
                </div>

                {config.targetService === "api" ? (
                  <div className="p-5 rounded-xl bg-[var(--surface)] border border-[var(--border)] space-y-3">
                    <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--muted)]">2. Target API Endpoints</h4>
                    <p className="text-xs text-[var(--muted)]">Select which API endpoints virtual users will query randomly.</p>
                    <div className="space-y-2 pt-1">
                      {DEFAULT_API_ENDPOINTS.map((ep) => {
                        const isChecked = config.apiConfig.endpoints.includes(ep.id);
                        return (
                          <label
                            key={ep.id}
                            className={`flex items-start gap-3 p-3 rounded-xl border transition-colors cursor-pointer ${
                              isChecked ? "bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--ink)]" : "bg-[var(--inset)] border-[var(--border)] text-[var(--muted)] hover:border-[var(--border-strong)]"
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => {
                                const next = e.target.checked
                                  ? [...config.apiConfig.endpoints, ep.id]
                                  : config.apiConfig.endpoints.filter((id) => id !== ep.id);
                                if (next.length > 0) setConfig((prev) => ({ ...prev, apiConfig: { ...prev.apiConfig, endpoints: next } }));
                              }}
                              className="mt-0.5 accent-[var(--accent)] rounded"
                            />
                            <div>
                              <span className="font-semibold text-xs text-[var(--ink)] block">{ep.label}</span>
                              <span className="text-[11px] text-[var(--muted)]">{ep.desc}</span>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ) : config.targetService === "executor_spike" ? (
                  <div className="p-5 rounded-xl bg-[var(--surface)] border border-[var(--border)] space-y-4">
                    <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--muted)]">2. Spike Submission Target & Language</h4>
                    <p className="text-xs text-[var(--muted)]">
                      Submissions execute in sandbox containers on <code className="text-[var(--hard)] font-mono">zap-executor</code> via Cloud Tasks queue <code className="text-[var(--hard)] font-mono">zap-submissions</code>.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                      {AVAILABLE_LANGUAGES.map((lang) => {
                        const isSelected = (config.spikeConfig?.language || "python") === lang.id;
                        return (
                          <button
                            key={lang.id}
                            type="button"
                            onClick={() => setConfig((prev) => ({ ...prev, spikeConfig: { ...(prev.spikeConfig || DEFAULT_SPIKE_CONFIG), language: lang.id } }))}
                            className={`flex items-center justify-between p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                              isSelected ? "bg-[var(--hard-bg)] border-[var(--hard)] text-[var(--ink)]" : "bg-[var(--inset)] border-[var(--border)] text-[var(--muted)] hover:text-[var(--ink)]"
                            }`}
                          >
                            <span className="font-semibold text-xs">{lang.label}</span>
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--border)] text-[var(--muted)]">{lang.badge}</span>
                          </button>
                        );
                      })}
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[var(--ink)] mb-1.5">Code Workload Complexity</label>
                      <div className="grid grid-cols-3 gap-2">
                        {(["light", "medium", "heavy"] as WorkloadComplexity[]).map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setConfig((prev) => ({ ...prev, spikeConfig: { ...(prev.spikeConfig || DEFAULT_SPIKE_CONFIG), complexity: c } }))}
                            className={`py-2 px-3 rounded-xl border text-xs font-semibold capitalize transition-colors cursor-pointer ${
                              (config.spikeConfig?.complexity || "light") === c
                                ? "bg-[var(--hard)] text-white border-transparent"
                                : "bg-[var(--inset)] border-[var(--border)] text-[var(--muted)] hover:text-[var(--ink)]"
                            }`}
                          >
                            {c}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="p-5 rounded-xl bg-[var(--surface)] border border-[var(--border)] space-y-4">
                    <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--muted)]">2. Compiler & Sandbox Configuration</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className={`p-3 rounded-xl border transition-colors cursor-pointer flex flex-col ${config.executorConfig.mode === "compiler_run" ? "bg-[var(--med-bg)] border-[var(--med)]" : "bg-[var(--inset)] border-[var(--border)]"}`}>
                        <div className="flex items-center gap-2">
                          <input type="radio" name="executor_mode" checked={config.executorConfig.mode === "compiler_run"} onChange={() => setConfig((prev) => ({ ...prev, executorConfig: { ...prev.executorConfig, mode: "compiler_run" } }))} className="accent-[var(--med)]" />
                          <span className="font-semibold text-xs text-[var(--ink)]">Direct Compiler Benchmark</span>
                        </div>
                        <span className="text-[11px] text-[var(--muted)] mt-1 pl-5">Synchronous /api/v1/compiler/run without Cloud Tasks overhead.</span>
                      </label>
                      <label className={`p-3 rounded-xl border transition-colors cursor-pointer flex flex-col ${config.executorConfig.mode === "full_submission" ? "bg-[var(--accent-soft)] border-[var(--accent-border)]" : "bg-[var(--inset)] border-[var(--border)]"}`}>
                        <div className="flex items-center gap-2">
                          <input type="radio" name="executor_mode" checked={config.executorConfig.mode === "full_submission"} onChange={() => setConfig((prev) => ({ ...prev, executorConfig: { ...prev.executorConfig, mode: "full_submission" } }))} className="accent-[var(--accent)]" />
                          <span className="font-semibold text-xs text-[var(--ink)]">Full Async Submission</span>
                        </div>
                        <span className="text-[11px] text-[var(--muted)] mt-1 pl-5">Signup -&gt; POST /submissions -&gt; Cloud Tasks -&gt; Polling latch in QA DB.</span>
                      </label>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {AVAILABLE_LANGUAGES.map((lang) => {
                        const isSelected = config.executorConfig.languages.includes(lang.id);
                        return (
                          <label key={lang.id} className={`flex items-center justify-between p-2.5 rounded-xl border transition-colors cursor-pointer ${isSelected ? "bg-[var(--med-bg)] border-[var(--med)]/50 text-[var(--ink)]" : "bg-[var(--inset)] border-[var(--border)] text-[var(--muted)]"}`}>
                            <div className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={(e) => {
                                  const next = e.target.checked
                                    ? [...config.executorConfig.languages, lang.id]
                                    : config.executorConfig.languages.filter((l) => l !== lang.id);
                                  if (next.length > 0) setConfig((prev) => ({ ...prev, executorConfig: { ...prev.executorConfig, languages: next } }));
                                }}
                                className="accent-[var(--med)]"
                              />
                              <span className="font-semibold text-xs">{lang.label}</span>
                            </div>
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--border)] text-[var(--muted)]">{lang.badge}</span>
                          </label>
                        );
                      })}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {(["light", "medium", "heavy"] as WorkloadComplexity[]).map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setConfig((prev) => ({ ...prev, executorConfig: { ...prev.executorConfig, complexity: c } }))}
                          className={`py-2 px-3 rounded-xl border text-xs font-semibold capitalize transition-colors cursor-pointer ${
                            config.executorConfig.complexity === c ? "bg-[var(--med)] text-white border-transparent" : "bg-[var(--inset)] border-[var(--border)] text-[var(--muted)] hover:text-[var(--ink)]"
                          }`}
                        >
                          {c}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div>
                <div className="p-5 rounded-xl bg-[var(--surface)] border border-[var(--border)] space-y-4 lg:sticky lg:top-[116px]">
                  <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--muted)]">Execution Summary</h4>
                  <div className="space-y-3 divide-y divide-[var(--border)] text-xs">
                    <div className="flex justify-between items-center pt-2">
                      <span className="text-[var(--muted)]">Target Service:</span>
                      <span className="font-bold font-mono text-[var(--ink)]">{config.targetService === "executor_spike" ? "EXECUTOR SPIKE" : config.targetService.toUpperCase()}</span>
                    </div>
                    <div className="flex justify-between items-center pt-2">
                      <span className="text-[var(--muted)]">{config.targetService === "executor_spike" ? "Dispatch Burst:" : "Simulated VUs:"}</span>
                      <span className="font-bold font-mono text-[var(--info)]">
                        {config.targetService === "api" ? `${config.apiConfig.users} users` : config.targetService === "executor_spike" ? `${config.spikeConfig?.submissionsPerInterval || 2} subs / ${config.spikeConfig?.intervalSeconds ?? 1.0}s` : `${config.executorConfig.users} users`}
                      </span>
                    </div>
                    <div className="flex justify-between items-center pt-2">
                      <span className="text-[var(--muted)]">Est. Total Requests:</span>
                      <span className="font-bold font-mono text-[var(--easy)]">~{totalEstimatedRequests} requests</span>
                    </div>
                    <div className="flex justify-between items-center pt-2">
                      <span className="text-[var(--muted)]">{config.targetService === "executor_spike" ? "Stop Condition:" : "Ramp-Up Profile:"}</span>
                      <span className="font-bold font-mono text-[var(--accent)] uppercase">
                        {config.targetService === "api" ? config.apiConfig.rampUpStyle : config.targetService === "executor_spike" ? (config.spikeConfig?.stopMode === "duration" ? `${config.spikeConfig?.durationSeconds || 30}s Duration` : `${config.spikeConfig?.totalRequests || 100} Submissions`) : config.executorConfig.rampUpStyle}
                      </span>
                    </div>
                    {config.targetService === "executor_spike" && (
                      <div className="flex justify-between items-center pt-2">
                        <span className="text-[var(--muted)]">Target Language:</span>
                        <span className="font-bold font-mono text-[var(--hard)] uppercase">{config.spikeConfig?.language || "python"}</span>
                      </div>
                    )}
                    <div className="flex justify-between items-center pt-2">
                      <span className="text-[var(--muted)]">Target Database:</span>
                      <span className="font-bold font-mono text-[var(--easy)]">zap_platform_lower</span>
                    </div>
                  </div>

                  <div className="pt-2 space-y-2.5">
                    {isTestActive ? (
                      <Button variant="danger" size="lg" className="w-full font-bold uppercase tracking-wider" leftIcon={<Square className="w-4 h-4 fill-current" />} onClick={handleAbort}>
                        FORCE STOP CURRENT TEST
                      </Button>
                    ) : (
                      <Button variant="primary" size="lg" className="w-full font-bold uppercase tracking-wider" leftIcon={<Play className="w-4 h-4 fill-current" />} onClick={() => void handleStartTest()}>
                        Start In-Browser Load Test
                      </Button>
                    )}
                    <Button variant="secondary" size="md" loading={savingPreset} className="w-full" leftIcon={<Save className="w-3.5 h-3.5" />} onClick={() => void handleSavePreset()}>
                      {savingPreset ? "Saving..." : "Save Custom Preset to QA DB"}
                    </Button>
                  </div>

                  <div className="p-3 rounded-xl bg-[var(--inset)] border border-[var(--border)] text-[11px] text-[var(--muted)] flex items-start gap-2">
                    <ShieldCheck className="w-4 h-4 text-[var(--easy)] shrink-0 mt-0.5" />
                    <span>Zero-risk execution: All operations append <code className="text-[var(--easy)] font-mono">X-ZAP-ENV: qa</code>.</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: LIVE MONITOR */}
        {activeTab === "monitor" && (
          <div className="space-y-6">
            <div className="p-4 rounded-xl bg-[var(--surface)] border border-[var(--border)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className={`w-3.5 h-3.5 rounded-full ${liveMetrics?.status === "RUNNING" ? "bg-[var(--easy)] animate-ping" : liveMetrics?.status === "PAUSED" ? "bg-[var(--med)]" : liveMetrics?.status === "COMPLETED" ? "bg-[var(--info)]" : liveMetrics?.status === "ABORTED" ? "bg-[var(--hard)]" : "bg-[var(--subtle)]"}`} />
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm text-[var(--ink)]">{config.name}</span>
                    <Badge variant={liveMetrics?.status === "RUNNING" ? "easy" : liveMetrics?.status === "PAUSED" ? "warning" : liveMetrics?.status === "ABORTED" ? "danger" : "info"} className="font-mono uppercase">
                      {liveMetrics?.status || "READY"}
                    </Badge>
                  </div>
                  <span className="text-xs text-[var(--muted)]">
                    Elapsed Time: <strong className="text-[var(--ink)] font-mono">{liveMetrics?.elapsedSeconds || 0}s</strong>
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(liveMetrics?.status === "RUNNING" || liveMetrics?.status === "PAUSED" || isTestActive) && (
                  <Button variant="danger" size="sm" leftIcon={<Square className="w-3.5 h-3.5 fill-current" />} onClick={handleAbort}>
                    HOT STOP
                  </Button>
                )}
                {liveMetrics?.status === "RUNNING" && (
                  <Button variant="secondary" size="sm" leftIcon={<Pause className="w-3.5 h-3.5" />} onClick={handlePauseResume}>
                    Pause
                  </Button>
                )}
                {liveMetrics?.status === "PAUSED" && (
                  <Button variant="outline" size="sm" leftIcon={<Play className="w-3.5 h-3.5" />} onClick={handlePauseResume}>
                    Resume
                  </Button>
                )}
                {!isTestActive && (
                  <Button variant="primary" size="sm" leftIcon={<RotateCcw className="w-3.5 h-3.5" />} onClick={() => void handleStartTest()}>
                    Re-Run Test
                  </Button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-4 rounded-xl bg-[var(--surface)] border border-[var(--border)]">
                <span className="text-[10px] font-mono font-bold uppercase text-[var(--muted)] block mb-1">
                  {config.targetService === "executor_spike" ? "Active In-Flight Pulse" : "Active Virtual Users"}
                </span>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold font-mono text-[var(--ink)] tabular-nums">{liveMetrics?.activeVirtualUsers || 0}</span>
                  <span className="text-xs text-[var(--muted)] font-mono">
                    {config.targetService === "executor_spike" ? `/ ${config.spikeConfig?.submissionsPerInterval || 2} batch` : `/ ${liveMetrics?.totalVirtualUsers || 0} VUs`}
                  </span>
                </div>
              </div>
              <div className="p-4 rounded-xl bg-[var(--surface)] border border-[var(--border)]">
                <span className="text-[10px] font-mono font-bold uppercase text-[var(--muted)] block mb-1">Throughput (RPS)</span>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold font-mono text-[var(--easy)] tabular-nums">{liveMetrics?.currentRps || 0}</span>
                  <span className="text-xs text-[var(--muted)] font-mono">req/s (Peak: {liveMetrics?.peakRps || 0})</span>
                </div>
                <span className="text-[10px] text-[var(--subtle)] mt-1.5 block">Completed: {liveMetrics?.totalRequests || 0} reqs</span>
              </div>
              <div className="p-4 rounded-xl bg-[var(--surface)] border border-[var(--border)]">
                <span className="text-[10px] font-mono font-bold uppercase text-[var(--muted)] block mb-1">Success Rate</span>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold font-mono text-[var(--accent)] tabular-nums">{liveMetrics?.successRate ?? 100}%</span>
                  <span className="text-xs text-[var(--muted)] font-mono">({liveMetrics?.failedRequests || 0} fails)</span>
                </div>
                <span className="text-[10px] text-[var(--subtle)] mt-1.5 block">OK: {liveMetrics?.successfulRequests || 0}</span>
              </div>
              <div className="p-4 rounded-xl bg-[var(--surface)] border border-[var(--border)]">
                <span className="text-[10px] font-mono font-bold uppercase text-[var(--muted)] block mb-1">Latency (p50 / p95)</span>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold font-mono text-[var(--med)] tabular-nums">{liveMetrics?.p50LatencyMs || 0}</span>
                  <span className="text-xs text-[var(--muted)] font-mono">ms (p95: {liveMetrics?.p95LatencyMs || 0}ms)</span>
                </div>
                <span className="text-[10px] text-[var(--subtle)] mt-1.5 block">Avg: {liveMetrics?.avgLatencyMs || 0}ms | Max: {liveMetrics?.maxLatencyMs || 0}ms</span>
              </div>
            </div>

            <div className="p-5 rounded-xl bg-[var(--surface)] border border-[var(--border)] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--muted)] flex items-center gap-2">
                  <Activity className="w-3.5 h-3.5 text-[var(--info)]" />
                  Live Throughput Timeline (RPS & Active VUs)
                </span>
                <span className="text-[10px] font-mono text-[var(--subtle)]">Last 60 seconds</span>
              </div>

              {liveMetrics?.timeline && liveMetrics.timeline.length > 0 ? (
                <div className="h-32 flex items-end gap-1 border-b border-[var(--border)] pb-1 overflow-x-auto pt-4">
                  {liveMetrics.timeline.slice(-60).map((tick, i) => {
                    const maxRps = Math.max(10, liveMetrics.peakRps || 1);
                    const heightPercent = Math.min(100, Math.round((tick.rps / maxRps) * 100));
                    return (
                      <div key={i} className="flex-1 h-full min-w-[6px] flex flex-col items-center justify-end group relative">
                        <div className="w-full bg-[var(--info)] hover:bg-[var(--accent)] rounded-t-sm transition-all" style={{ height: `${Math.max(4, heightPercent)}%` }} />
                        <div className="absolute bottom-full mb-1 hidden group-hover:flex flex-col items-center z-20 pointer-events-none">
                          <div className="bg-[var(--bg-elevated)] text-[var(--ink)] text-[10px] font-mono px-2 py-1 rounded shadow-lg border border-[var(--border)] whitespace-nowrap">
                            T+{tick.time}s | {tick.rps} RPS | {tick.avgLatency}ms
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="h-32 flex items-center justify-center text-xs text-[var(--muted)] font-mono">
                  Waiting for test traffic ticks...
                </div>
              )}
            </div>

            <div className="p-5 rounded-xl bg-[var(--surface)] border border-[var(--border)] space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-[var(--easy)]" />
                  <span className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--ink)]">Live Telemetry Stream</span>
                </div>
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 text-xs text-[var(--muted)] cursor-pointer">
                    <input type="checkbox" checked={autoScrollLogs} onChange={(e) => setAutoScrollLogs(e.target.checked)} className="accent-[var(--accent)] rounded" />
                    <span>Auto-scroll</span>
                  </label>
                  <span className="text-[10px] font-mono text-[var(--subtle)]">{liveMetrics?.recentLogs.length || 0} events</span>
                </div>
              </div>

              <div ref={logsContainerRef} className="h-64 overflow-y-auto font-mono text-xs space-y-1 pr-2 bg-[#0d1117] p-3 rounded-xl border border-[var(--border)] text-slate-100">
                {liveMetrics?.recentLogs && liveMetrics.recentLogs.length > 0 ? (
                  liveMetrics.recentLogs.map((log) => {
                    const is2xx = log.status >= 200 && log.status < 300;
                    return (
                      <div key={log.id} className={`flex items-start gap-2 leading-relaxed ${log.isError ? "text-rose-400" : is2xx ? "text-slate-200" : "text-amber-300"}`}>
                        <span className="text-slate-500 select-none">{log.timestamp}</span>
                        <span className="text-sky-400 font-bold select-none">[VU#{String(log.vu).padStart(2, "0")}]</span>
                        <span className="text-emerald-400">{log.method}</span>
                        <span className="text-slate-200">{log.target}</span>
                        <span className={`px-1 py-0.5 rounded text-[10px] font-bold ${is2xx ? "bg-emerald-500/20 text-emerald-300" : "bg-rose-500/20 text-rose-300"}`}>{log.status}</span>
                        <span className="text-amber-300">{log.durationMs}ms</span>
                        {log.message && <span className="text-slate-400">({log.message})</span>}
                      </div>
                    );
                  })
                ) : (
                  <div className="text-slate-400 italic">No execution events recorded yet.</div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: RESULTS & ANALYTICS */}
        {activeTab === "results" && (
          <div className="space-y-6">
            {!lastReport ? (
              <div className="p-12 text-center rounded-xl bg-[var(--surface)] border border-[var(--border)] space-y-3">
                <BarChart2 className="w-10 h-10 text-[var(--muted)] mx-auto" />
                <h3 className="text-sm font-bold text-[var(--ink)]">No Test Results Available</h3>
                <p className="text-xs text-[var(--muted)] max-w-md mx-auto">
                  Run a load test from Configure or load a previous test run from History to inspect analytics.
                </p>
                <Button variant="primary" size="sm" onClick={() => setActiveTab("config")}>
                  Go to Configurator
                </Button>
              </div>
            ) : (
              <div className="space-y-6">
                <div className="p-5 rounded-xl bg-[var(--surface)] border border-[var(--border)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-base font-bold text-[var(--ink)]">{lastReport.configName}</span>
                      <Badge variant={lastReport.status === "COMPLETED" ? "easy" : "danger"} className="font-mono uppercase">{lastReport.status}</Badge>
                    </div>
                    <span className="text-xs text-[var(--muted)]">
                      Started: {new Date(lastReport.startedAt).toLocaleTimeString()} | Duration: {lastReport.summary.totalTimeSeconds}s | Target: {lastReport.targetService.toUpperCase()}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="secondary" size="sm" leftIcon={<Download className="w-3.5 h-3.5 text-[var(--info)]" />} onClick={handleExportJson}>
                      Export JSON Report
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                      onClick={() => {
                        setConfig(lastReport.testConfigSnapshot);
                        setActiveTab("config");
                      }}
                    >
                      Re-Run Preset
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  {[
                    { label: "Total Requests", val: lastReport.summary.totalRequests, tone: "text-[var(--ink)]" },
                    { label: "Success Rate", val: `${lastReport.summary.successRate}%`, tone: "text-[var(--easy)]" },
                    { label: "Overall RPS", val: lastReport.summary.overallRps, tone: "text-[var(--info)]" },
                    { label: "Peak RPS", val: lastReport.summary.peakRps, tone: "text-[var(--accent)]" },
                    { label: "Median (p50)", val: `${lastReport.summary.latencyPercentiles.p50}ms`, tone: "text-[var(--med)]" },
                    { label: "95th % (p95)", val: `${lastReport.summary.latencyPercentiles.p95}ms`, tone: "text-[var(--hard)]" },
                  ].map((card) => (
                    <div key={card.label} className="p-3.5 rounded-xl bg-[var(--surface)] border border-[var(--border)]">
                      <span className="text-[10px] font-mono text-[var(--muted)] uppercase block">{card.label}</span>
                      <span className={`text-xl font-bold font-mono mt-1 block tabular-nums ${card.tone}`}>{card.val}</span>
                    </div>
                  ))}
                </div>

                <div className="p-5 rounded-xl bg-[var(--surface)] border border-[var(--border)] space-y-3">
                  <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--muted)]">Response Time Percentiles</h4>
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 font-mono text-center">
                    {[
                      { label: "Min", val: lastReport.summary.latencyPercentiles.min, tone: "text-[var(--ink)]" },
                      { label: "Average", val: lastReport.summary.latencyPercentiles.avg, tone: "text-[var(--ink)]" },
                      { label: "p50", val: lastReport.summary.latencyPercentiles.p50, tone: "text-[var(--easy)]" },
                      { label: "p75", val: lastReport.summary.latencyPercentiles.p75, tone: "text-[var(--ink)]" },
                      { label: "p90", val: lastReport.summary.latencyPercentiles.p90, tone: "text-[var(--med)]" },
                      { label: "p95", val: lastReport.summary.latencyPercentiles.p95, tone: "text-[var(--med)]" },
                      { label: "p99", val: lastReport.summary.latencyPercentiles.p99, tone: "text-[var(--hard)]" },
                      { label: "Max", val: lastReport.summary.latencyPercentiles.max, tone: "text-[var(--hard)]" },
                    ].map((cell) => (
                      <div key={cell.label} className="p-2.5 rounded-xl bg-[var(--inset)] border border-[var(--border)]">
                        <span className="text-[10px] text-[var(--muted)] block">{cell.label}</span>
                        <span className={`font-bold text-sm tabular-nums ${cell.tone}`}>{cell.val}ms</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="p-5 rounded-xl bg-[var(--surface)] border border-[var(--border)] space-y-3">
                  <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--muted)]">HTTP Response Status Distribution</h4>
                  <div className="flex flex-wrap items-center gap-3">
                    {Object.entries(lastReport.summary.statusCounts).map(([statusStr, count]) => {
                      const code = Number(statusStr);
                      const is2xx = code >= 200 && code < 300;
                      return (
                        <div key={statusStr} className={`px-3 py-2 rounded-xl border flex items-center gap-2 font-mono text-xs ${is2xx ? "bg-[var(--easy-bg)] border-[var(--easy)]/30 text-[var(--easy)]" : "bg-[var(--hard-bg)] border-[var(--hard)]/30 text-[var(--hard)]"}`}>
                          <span className="font-bold">{statusStr}</span>
                          <span className="text-[var(--muted)]">({count} requests)</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {lastReport.summary.languageBreakdown && Object.keys(lastReport.summary.languageBreakdown).length > 0 && (
                  <div className="p-5 rounded-xl bg-[var(--surface)] border border-[var(--border)] space-y-3">
                    <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--muted)]">Compiler Breakdown by Language</h4>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs font-mono">
                        <thead className="text-[11px] text-[var(--muted)] border-b border-[var(--border)]">
                          <tr><th className="py-2.5">Language</th><th className="py-2.5">Runs</th><th className="py-2.5">Fails</th><th className="py-2.5">Avg</th><th className="py-2.5">p50</th><th className="py-2.5">p95</th><th className="py-2.5">Max</th></tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border)]">
                          {(Object.entries(lastReport.summary.languageBreakdown) as [string, ReportBreakdownMetric][]).map(([lang, m]) => (
                            <tr key={lang} className="hover:bg-[var(--surface-hover)]">
                              <td className="py-2.5 font-bold uppercase text-[var(--med)]">{lang}</td>
                              <td className="py-2.5 text-[var(--ink)]">{m.count ?? 0}</td>
                              <td className="py-2.5 text-[var(--hard)]">{m.fails ?? 0}</td>
                              <td className="py-2.5 text-[var(--ink)]">{m.avg_ms ?? 0}ms</td>
                              <td className="py-2.5 text-[var(--easy)]">{m.p50_ms ?? 0}ms</td>
                              <td className="py-2.5 text-[var(--med)]">{m.p95_ms ?? 0}ms</td>
                              <td className="py-2.5 text-[var(--muted)]">{m.max_ms ?? 0}ms</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {lastReport.summary.endpoints && Object.keys(lastReport.summary.endpoints).length > 0 && (
                  <div className="p-5 rounded-xl bg-[var(--surface)] border border-[var(--border)] space-y-3">
                    <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--muted)]">Breakdown by API Endpoint Route</h4>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs font-mono">
                        <thead className="text-[11px] text-[var(--muted)] border-b border-[var(--border)]">
                          <tr><th className="py-2.5">Endpoint</th><th className="py-2.5">Count</th><th className="py-2.5">Fails</th><th className="py-2.5">Avg</th><th className="py-2.5">p50</th><th className="py-2.5">p95</th></tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border)]">
                          {(Object.entries(lastReport.summary.endpoints) as [string, ReportBreakdownMetric][]).map(([ep, m]) => (
                            <tr key={ep} className="hover:bg-[var(--surface-hover)]">
                              <td className="py-2.5 font-semibold text-[var(--info)] truncate max-w-xs">{ep}</td>
                              <td className="py-2.5 text-[var(--ink)]">{m.count ?? 0}</td>
                              <td className="py-2.5 text-[var(--hard)]">{m.fails ?? 0}</td>
                              <td className="py-2.5 text-[var(--ink)]">{m.avg_ms ?? 0}ms</td>
                              <td className="py-2.5 text-[var(--easy)]">{m.p50_ms ?? 0}ms</td>
                              <td className="py-2.5 text-[var(--med)]">{m.p95_ms ?? 0}ms</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 4: SAVED CONFIGS & HISTORY */}
        {activeTab === "history" && (
          <div className="space-y-6">
            <div className="p-5 rounded-xl bg-[var(--surface)] border border-[var(--border)] space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--ink)] flex items-center gap-2">
                    <Save className="w-4 h-4 text-[var(--info)]" />
                    Saved Custom Test Configurations (QA MongoDB)
                  </h3>
                  <p className="text-xs text-[var(--muted)]">
                    Saved in <code className="text-[var(--easy)] font-mono">load_test_configs</code> in lower DB.
                  </p>
                </div>
                <Button variant="secondary" size="sm" loading={loadingHistory} leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={() => void fetchHistoryAndConfigs()}>
                  Refresh
                </Button>
              </div>

              {savedConfigs.length === 0 ? (
                <div className="p-6 text-center text-xs text-[var(--muted)] italic">
                  No saved configurations yet. Configure a test and click &quot;Save Custom Preset to QA DB&quot;.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {savedConfigs.map((cfg) => {
                    const svc = SERVICE_BADGE[cfg.targetService];
                    return (
                      <div key={cfg.id} className="p-4 rounded-xl bg-[var(--inset)] border border-[var(--border)] flex flex-col justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-sm text-[var(--ink)]">{cfg.name}</span>
                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase ${svc.tone}`}>{svc.label}</span>
                          </div>
                          <p className="text-xs text-[var(--muted)]">{cfg.description}</p>
                        </div>
                        <div className="flex items-center justify-between pt-2 border-t border-[var(--border)] text-xs">
                          <span className="text-[10px] text-[var(--subtle)] font-mono">Saved by: {cfg.createdBy || "Admin"}</span>
                          <div className="flex items-center gap-2">
                            <Button variant="primary" size="xs" onClick={() => { setConfig(cfg.config); setActiveTab("config"); }}>
                              Load Configuration
                            </Button>
                            <Button variant="ghost" size="xs" aria-label={`Delete ${cfg.name}`} onClick={() => setDeleteConfirm({ type: "config", id: cfg.id, label: cfg.name })}>
                              <Trash2 className="w-3.5 h-3.5 text-[var(--hard)]" />
                            </Button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="p-5 rounded-xl bg-[var(--surface)] border border-[var(--border)] space-y-4">
              <h3 className="text-sm font-semibold text-[var(--ink)] flex items-center gap-2">
                <History className="w-4 h-4 text-[var(--accent)]" />
                Historical Test Runs (QA MongoDB)
              </h3>

              {historicalRuns.length === 0 ? (
                <div className="p-6 text-center text-xs text-[var(--muted)] italic">No historical test runs recorded yet.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs font-mono">
                    <thead className="text-[11px] text-[var(--muted)] border-b border-[var(--border)]">
                      <tr>
                        <th className="py-2.5">Run Name</th><th className="py-2.5">Target</th><th className="py-2.5">Date & Time</th>
                        <th className="py-2.5">Total Reqs</th><th className="py-2.5">Success</th><th className="py-2.5">RPS</th>
                        <th className="py-2.5">p50</th><th className="py-2.5">p95</th><th className="py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {historicalRuns.map((run) => {
                        const runId = run.id || run._id || run.startedAt;
                        const svc = SERVICE_BADGE[run.targetService];
                        return (
                          <tr key={runId} className="hover:bg-[var(--surface-hover)]">
                            <td className="py-3 font-semibold text-[var(--ink)]">{run.configName}</td>
                            <td className="py-3"><span className={`px-1.5 py-0.5 rounded text-[9px] uppercase ${svc.tone}`}>{svc.label}</span></td>
                            <td className="py-3 text-[var(--muted)]">{new Date(run.startedAt).toLocaleString()}</td>
                            <td className="py-3 text-[var(--ink)]">{run.summary?.totalRequests}</td>
                            <td className="py-3 text-[var(--easy)]">{run.summary?.successRate}%</td>
                            <td className="py-3 text-[var(--info)]">{run.summary?.overallRps}</td>
                            <td className="py-3 text-[var(--med)]">{run.summary?.latencyPercentiles?.p50}ms</td>
                            <td className="py-3 text-[var(--hard)]">{run.summary?.latencyPercentiles?.p95}ms</td>
                            <td className="py-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <Button variant="secondary" size="xs" onClick={() => { setLastReport(run); setActiveTab("results"); }}>
                                  View Report
                                </Button>
                                {run.id && (
                                  <Button variant="ghost" size="xs" aria-label={`Delete ${run.configName}`} onClick={() => setDeleteConfirm({ type: "run", id: run.id as string, label: run.configName })}>
                                    <Trash2 className="w-3.5 h-3.5 text-[var(--hard)]" />
                                  </Button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* CLEAN LOWER DB MODAL */}
      <Modal
        open={cleanModalOpen}
        onClose={() => !cleaningInProgress && setCleanModalOpen(false)}
        size="md"
        title={
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-[var(--hard-bg)] border border-[var(--hard)]/25 text-[var(--hard)] flex items-center justify-center">
              <Trash2 className="w-4 h-4" />
            </span>
            <span>Clean Lower Database Data</span>
          </div>
        }
        subtitle={<span className="font-mono text-[var(--easy)]">Target: zap_platform_lower</span>}
        footer={
          <>
            <Button variant="secondary" size="sm" disabled={cleaningInProgress} onClick={() => setCleanModalOpen(false)}>Cancel</Button>
            <Button
              variant="danger"
              size="sm"
              loading={cleaningInProgress}
              disabled={cleanConfirmText.trim().toLowerCase() !== "clean-lower"}
              leftIcon={<Trash2 className="w-3.5 h-3.5" />}
              onClick={() => void handleCleanData()}
            >
              Confirm & Purge Lower DB
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="p-3.5 rounded-xl bg-[var(--inset)] border border-[var(--border)] space-y-1.5 text-xs font-mono">
            <span className="text-[10px] text-[var(--muted)] uppercase tracking-wider block">Current Records in zap_platform_lower</span>
            <div className="grid grid-cols-2 gap-2 text-[var(--ink)]">
              <div>Synthetic Users: <strong className="text-[var(--med)]">{dataStats?.syntheticUsersCount ?? 0}</strong></div>
              <div>Total Users: <strong>{dataStats?.totalUsersCount ?? 0}</strong></div>
              <div>Synthetic Submissions: <strong className="text-[var(--med)]">{dataStats?.syntheticSubmissionsCount ?? 0}</strong></div>
              <div>Total Submissions: <strong>{dataStats?.totalSubmissionsCount ?? 0}</strong></div>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <label className="block text-[var(--ink)] font-semibold">Select Cleanup Scope:</label>
            <label className={`flex items-start gap-2.5 p-3 rounded-xl border transition-colors cursor-pointer ${cleanTarget === "synthetic" ? "bg-[var(--med-bg)] border-[var(--med)]/40" : "bg-[var(--inset)] border-[var(--border)]"}`}>
              <input type="radio" name="clean_target" checked={cleanTarget === "synthetic"} onChange={() => setCleanTarget("synthetic")} className="mt-0.5 accent-[var(--med)]" />
              <div>
                <span className="font-semibold block text-[var(--ink)]">Clean Synthetic Load-Test Records Only (Recommended)</span>
                <span className="text-[11px] text-[var(--muted)]">Deletes accounts matching <code className="font-mono text-[var(--med)]">loadtest_*</code> and their submissions.</span>
              </div>
            </label>
            <label className={`flex items-start gap-2.5 p-3 rounded-xl border transition-colors cursor-pointer ${cleanTarget === "all_test_data" ? "bg-[var(--hard-bg)] border-[var(--hard)]/40" : "bg-[var(--inset)] border-[var(--border)]"}`}>
              <input type="radio" name="clean_target" checked={cleanTarget === "all_test_data"} onChange={() => setCleanTarget("all_test_data")} className="mt-0.5 accent-[var(--hard)]" />
              <div>
                <span className="font-semibold block text-[var(--ink)]">Clean All Non-Admin Data in Lower DB</span>
                <span className="text-[11px] text-[var(--muted)]">Resets users, submissions, and activities in <code className="font-mono text-[var(--hard)]">zap_platform_lower</code>.</span>
              </div>
            </label>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-[var(--ink)]">
              Type <span className="font-mono text-[var(--hard)]">&quot;clean-lower&quot;</span> to confirm:
            </label>
            <input
              type="text"
              value={cleanConfirmText}
              onChange={(e) => setCleanConfirmText(e.target.value)}
              placeholder="clean-lower"
              className="w-full px-3 py-2 rounded-lg bg-[var(--inset)] border border-[var(--border)] text-[var(--ink)] font-mono text-xs focus:outline-none focus:border-[var(--hard)]"
            />
          </div>

          {cleanMessage && (
            <div className="p-3 rounded-xl bg-[var(--easy-bg)] border border-[var(--easy)]/30 text-[var(--easy)] text-xs font-mono">{cleanMessage}</div>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteConfirm)}
        onClose={() => setDeleteConfirm(null)}
        onConfirm={confirmDeleteItem}
        variant="danger"
        loading={deletingItem}
        title={deleteConfirm?.type === "config" ? "Delete Saved Configuration" : "Delete Test Run Record"}
        confirmLabel="Delete"
        description={deleteConfirm ? `Delete "${deleteConfirm.label}" from QA Lower DB?` : undefined}
      />
    </AdminShell>
  );
};

export default function AdminLoadTestingPage() {
  return (
    <AdminAuthGuard redirectPath="/admin/load-test">
      {({ student, logout }) => <LoadTestingStudioContent student={student} onLogout={logout} />}
    </AdminAuthGuard>
  );
}
