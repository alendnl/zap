"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, FileSpreadsheet, RefreshCw } from "lucide-react";
import { AdminShell } from "@/components/layout/AdminShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/ToastProvider";
import { AdminAuthGuard } from "@/features/admin/shared/AdminAuthGuard";
import { FilterToolbar } from "@/features/admin/shared/FilterToolbar";
import { KpiStrip, type KpiMetricItem } from "@/features/admin/shared/KpiStrip";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { adminApi } from "@/services/adminApi";
import type { AdminUsersOverview, UserAdminStats, UserDetailActivityResponse } from "@/types/admin";
import type { Student } from "@/types/auth";
import { UserDetailDrawer } from "./UserDetailDrawer";
import { UsersTable } from "./UsersTable";

type SortOption = "solved_desc" | "accuracy_desc" | "name_asc" | "recent_joined";
const USERS_PER_PAGE = 10;
const VALID_SORTS = new Set<SortOption>(["solved_desc", "accuracy_desc", "name_asc", "recent_joined"]);

function parseSortParam(raw: string | null): SortOption {
  return raw && VALID_SORTS.has(raw as SortOption) ? (raw as SortOption) : "solved_desc";
}

function parsePageParam(raw: string | null): number {
  const num = Number(raw);
  return Number.isInteger(num) && num >= 1 ? num : 1;
}

const UsersDashboardContent: React.FC<{ student: Student; onLogout: () => void }> = ({ student, onLogout }) => {
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [overview, setOverview] = useState<AdminUsersOverview | null>(null);
  const [users, setUsers] = useState<UserAdminStats[]>([]);
  const [collegesList, setCollegesList] = useState<string[]>([]);
  const [collegeCounts, setCollegeCounts] = useState<Record<string, number>>({});
  const [totalUsersCount, setTotalUsersCount] = useState(0);
  const [totalPagesCount, setTotalPagesCount] = useState(1);

  const [selectedCollege, setSelectedCollege] = useState(() => searchParams.get("college") || "ALL");
  const [searchInput, setSearchInput] = useState(() => searchParams.get("search") || "");
  const debouncedSearch = useDebouncedValue(searchInput, 300);
  const [sortBy, setSortBy] = useState<SortOption>(() => parseSortParam(searchParams.get("sort")));
  const [currentPage, setCurrentPage] = useState(() => parsePageParam(searchParams.get("page")));
  const [exportingCsv, setExportingCsv] = useState(false);
  const [exportProgress, setExportProgress] = useState<{ loaded: number; total: number } | null>(null);

  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [userDetail, setUserDetail] = useState<UserDetailActivityResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const fetchSeqRef = useRef(0);

  const fetchDashboardData = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const data = await adminApi.getUsersDashboard(
        student.email,
        selectedCollege === "ALL" ? undefined : selectedCollege,
        debouncedSearch.trim() || undefined,
        currentPage,
        USERS_PER_PAGE,
        sortBy
      );
      if (seq !== fetchSeqRef.current) return;
      setOverview(data.overview);
      setUsers(data.users || []);
      setCollegesList(data.colleges || []);
      setCollegeCounts(data.collegeCounts ?? data.overview?.collegeCounts ?? {});
      setTotalUsersCount(data.totalUsers ?? (data.users || []).length);
      setTotalPagesCount(data.totalPages ?? 1);
    } catch (err: unknown) {
      if (seq !== fetchSeqRef.current) return;
      setError(err instanceof Error ? err.message : "Failed to load dashboard metrics. Verify database connectivity.");
    } finally {
      if (seq === fetchSeqRef.current) setLoading(false);
    }
  }, [student.email, selectedCollege, debouncedSearch, currentPage, sortBy]);

  useEffect(() => {
    void fetchDashboardData();
  }, [fetchDashboardData]);

  useEffect(() => {
    const next = new URLSearchParams();
    if (selectedCollege !== "ALL") next.set("college", selectedCollege);
    if (debouncedSearch.trim()) next.set("search", debouncedSearch.trim());
    if (sortBy !== "solved_desc") next.set("sort", sortBy);
    if (currentPage > 1) next.set("page", String(currentPage));
    const qs = next.toString();
    const currentQs = searchParams.toString();
    if (qs !== currentQs) {
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }
  }, [selectedCollege, debouncedSearch, sortBy, currentPage, pathname, router, searchParams]);

  const openUserDetail = useCallback(async (userId: string) => {
    setSelectedUserId(userId);
    setLoadingDetail(true);
    setDetailError(null);
    setUserDetail(null);
    try {
      const detail = await adminApi.getUserDetails(student.email, userId);
      setUserDetail(detail);
    } catch (err: unknown) {
      setDetailError(err instanceof Error ? err.message : "Could not retrieve user details.");
    } finally {
      setLoadingDetail(false);
    }
  }, [student.email]);

  const handleExportCsv = async () => {
    setExportingCsv(true);
    setExportProgress({ loaded: 0, total: totalUsersCount });
    try {
      const exportedCount = await adminApi.exportFilteredUsersCsv({
        email: student.email,
        college: selectedCollege === "ALL" ? undefined : selectedCollege,
        search: debouncedSearch.trim() || undefined,
        sortBy,
        onProgress: (loaded, total) => setExportProgress({ loaded, total }),
      });
      if (exportedCount === 0) toast.info("No matching students", "Adjust filters before exporting a CSV report.");
      else toast.success("CSV report exported", `Downloaded ${exportedCount} filtered student record${exportedCount === 1 ? "" : "s"}.`);
    } catch (err: unknown) {
      toast.error("CSV export failed", err instanceof Error ? err.message : "Unable to export filtered users.");
    } finally {
      setExportingCsv(false);
      setExportProgress(null);
    }
  };

  const resetFilters = () => { setSelectedCollege("ALL"); setSearchInput(""); setCurrentPage(1); };
  const hasActiveFilters = selectedCollege !== "ALL" || Boolean(searchInput.trim());

  const kpiItems = useMemo<KpiMetricItem[]>(() => [
    { id: "students", label: "Registered Students", value: loading && !overview ? "…" : overview?.totalStudents ?? 0, hint: "Active platform accounts" },
    { id: "colleges", label: "Colleges Represented", value: loading && !overview ? "…" : overview?.totalColleges ?? 0, tone: "accent", hint: "Academic institutions" },
    { id: "solved", label: "Total Problems Solved", value: loading && !overview ? "…" : overview?.totalSolvedQuestions ?? 0, tone: "easy", hint: "Accepted solutions across cohort" },
    { id: "leader", label: "Leading Institution", value: <span className="block truncate text-lg">{overview?.topColleges?.[0]?.collegeName || "No data yet"}</span>, tone: "medium", hint: overview?.topColleges?.[0] ? `${overview.topColleges[0].totalSolved} solves (${overview.topColleges[0].studentCount} students)` : "Awaiting student activity" },
  ], [loading, overview]);

  return (
    <AdminShell
      activeItem="users"
      counts={overview ? { users: overview.totalStudents } : undefined}
      student={student}
      onLogout={onLogout}
      rightAction={
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" loading={loading} leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={() => void fetchDashboardData()}>
            <span className="hidden sm:inline">Refresh</span>
          </Button>
          <Button variant="primary" size="sm" loading={exportingCsv} disabled={loading || totalUsersCount === 0} leftIcon={<FileSpreadsheet className="w-3.5 h-3.5" />} onClick={() => void handleExportCsv()}>
            <span className="hidden sm:inline">
              {exportingCsv && exportProgress
                ? `Exporting ${exportProgress.loaded}/${exportProgress.total}…`
                : "Download CSV Report"}
            </span>
            <span className="sm:hidden">{exportingCsv ? "…" : "CSV"}</span>
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--ink)]">Student Performance & Cohort Analytics</h1>
            <Badge variant="easy" dot>Live Data</Badge>
          </div>
          <p className="mt-1 text-xs text-[var(--muted)]">Monitor question completion metrics, institutional representation, and individual solve velocity.</p>
        </div>

        {error && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--hard)]/30 bg-[var(--hard-bg)] px-4 py-3 text-xs text-[var(--hard)]">
            <div className="flex items-center gap-2"><AlertTriangle className="w-4 h-4 shrink-0" /><span>{error}</span></div>
            <Button variant="secondary" size="xs" onClick={() => void fetchDashboardData()}>Retry</Button>
          </div>
        )}

        <KpiStrip items={kpiItems} columns={4} calculatedAt={overview?.calculatedAt} />

        <FilterToolbar
          searchValue={searchInput}
          onSearchChange={(val) => {
            setSearchInput(val);
            setCurrentPage(1);
          }}
          searchPlaceholder="Search by student name, email, or ID..."
          searchAriaLabel="Search students"
          hasActiveFilters={hasActiveFilters}
          onReset={resetFilters}
        >
          <select
            aria-label="Filter by college"
            value={selectedCollege}
            onChange={(e) => {
              setSelectedCollege(e.target.value);
              setCurrentPage(1);
            }}
            className="h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs font-medium text-[var(--ink)] focus:outline-none focus:border-[var(--accent)] cursor-pointer max-w-[240px]"
          >
            <option value="ALL">All Colleges ({overview?.totalStudents ?? totalUsersCount})</option>
            {collegesList.map((col) => (
              <option key={col} value={col}>
                {col}{collegeCounts[col] !== undefined ? ` (${collegeCounts[col]})` : ""}
              </option>
            ))}
          </select>

          <select
            aria-label="Sort students"
            value={sortBy}
            onChange={(e) => {
              setSortBy(e.target.value as SortOption);
              setCurrentPage(1);
            }}
            className="h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs font-medium text-[var(--ink)] focus:outline-none focus:border-[var(--accent)] cursor-pointer"
          >
            <option value="solved_desc">Most Solved</option>
            <option value="accuracy_desc">Highest Accuracy</option>
            <option value="name_asc">Name (A–Z)</option>
            <option value="recent_joined">Recently Joined</option>
          </select>
        </FilterToolbar>

        <UsersTable
          users={users}
          loading={loading}
          currentPage={currentPage}
          totalPages={totalPagesCount}
          totalUsersCount={totalUsersCount}
          pageSize={USERS_PER_PAGE}
          hasActiveFilters={hasActiveFilters}
          onPageChange={setCurrentPage}
          onSelectUser={(id) => void openUserDetail(id)}
          onResetFilters={resetFilters}
        />

        <UserDetailDrawer
          userId={selectedUserId}
          userDetail={userDetail}
          loading={loadingDetail}
          error={detailError}
          onClose={() => {
            setSelectedUserId(null);
            setUserDetail(null);
            setDetailError(null);
          }}
          onRetry={() => {
            if (selectedUserId) void openUserDetail(selectedUserId);
          }}
        />
      </div>
    </AdminShell>
  );
};

export const UsersDashboardView: React.FC = () => (
  <AdminAuthGuard redirectPath="/admin/users">
    {({ student, logout }) => (
      <Suspense fallback={null}>
        <UsersDashboardContent student={student} onLogout={logout} />
      </Suspense>
    )}
  </AdminAuthGuard>
);
