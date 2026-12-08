/**
 * Attendance & Two-Step Face Authentication Feature Flag
 *
 * Controlled via:
 * - Backend `ENABLE_FACE_AUTH` env var (returned by `GET /api/v1/attendance/config`)
 * - Frontend `NEXT_PUBLIC_ENABLE_FACE_AUTH` env var (`"false"` or `"0"` to disable)
 */
const getEnvBool = (key: string, defaultValue: boolean): boolean => {
  if (typeof process !== "undefined" && process.env) {
    const val = process.env[key];
    if (val === "true" || val === "1") return true;
    if (val === "false" || val === "0") return false;
  }
  return defaultValue;
};

export const DEFAULT_FACE_AUTH_ENABLED: boolean = getEnvBool(
  "NEXT_PUBLIC_ENABLE_FACE_AUTH",
  true
);
