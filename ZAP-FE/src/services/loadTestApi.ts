import { api } from "@/lib/apiClient";
import { LoadTestRunReport, UnifiedLoadTestConfig } from "@/lib/load-test/types";

export interface SavedLoadTestConfig {
  id: string;
  name: string;
  description?: string;
  targetService: "api" | "executor" | "executor_spike";
  config: UnifiedLoadTestConfig;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface LowerDataStats {
  database: string;
  syntheticUsersCount: number;
  totalUsersCount: number;
  syntheticSubmissionsCount: number;
  totalSubmissionsCount: number;
  userActivitiesCount: number;
  savedConfigsCount: number;
  savedRunsCount: number;
}

export interface CleanLowerDataResult {
  success: boolean;
  database: string;
  deletedUsers: number;
  deletedSubmissions: number;
  deletedActivities: number;
  message: string;
}

function qaHeaders(adminEmail: string): Record<string, string> {
  return adminEmail ? { "X-Admin-Email": adminEmail } : {};
}

export const loadTestApi = {
  // Configs (always targeted at QA database)
  listConfigs: (adminEmail: string): Promise<SavedLoadTestConfig[]> =>
    api.get<SavedLoadTestConfig[]>("/api/v1/admin/load-test/configs", {
      env: "qa",
      headers: qaHeaders(adminEmail),
    }),

  createConfig: (
    adminEmail: string,
    payload: {
      name: string;
      description?: string;
      targetService: "api" | "executor" | "executor_spike";
      config: UnifiedLoadTestConfig;
    }
  ): Promise<SavedLoadTestConfig> =>
    api.post<SavedLoadTestConfig>("/api/v1/admin/load-test/configs", {
      env: "qa",
      headers: qaHeaders(adminEmail),
      body: payload,
    }),

  deleteConfig: (adminEmail: string, configId: string): Promise<{ success: boolean }> =>
    api.delete<{ success: boolean }>(
      `/api/v1/admin/load-test/configs/${encodeURIComponent(configId)}`,
      { env: "qa", headers: qaHeaders(adminEmail) }
    ),

  // Historical Runs
  listRuns: (adminEmail: string, limit = 50, skip = 0): Promise<LoadTestRunReport[]> => {
    const params = new URLSearchParams({ limit: String(limit), skip: String(skip) });
    return api.get<LoadTestRunReport[]>(`/api/v1/admin/load-test/runs?${params.toString()}`, {
      env: "qa",
      headers: qaHeaders(adminEmail),
    });
  },

  recordRun: (adminEmail: string, payload: unknown): Promise<LoadTestRunReport> =>
    api.post<LoadTestRunReport>("/api/v1/admin/load-test/runs", {
      env: "qa",
      headers: qaHeaders(adminEmail),
      body: payload,
    }),

  deleteRun: (adminEmail: string, runId: string): Promise<{ success: boolean }> =>
    api.delete<{ success: boolean }>(
      `/api/v1/admin/load-test/runs/${encodeURIComponent(runId)}`,
      { env: "qa", headers: qaHeaders(adminEmail) }
    ),

  // QA Data stats & cleanup
  getDataStats: (adminEmail: string): Promise<LowerDataStats> =>
    api.get<LowerDataStats>("/api/v1/admin/load-test/data-stats", {
      env: "qa",
      headers: qaHeaders(adminEmail),
    }),

  cleanLowerData: (
    adminEmail: string,
    target: "synthetic" | "all_test_data",
    confirmation: string
  ): Promise<CleanLowerDataResult> =>
    api.post<CleanLowerDataResult>("/api/v1/admin/load-test/clean-data", {
      env: "qa",
      headers: qaHeaders(adminEmail),
      body: { target, confirmation },
    }),
};
