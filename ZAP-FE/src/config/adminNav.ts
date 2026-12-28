import type { LucideIcon } from "lucide-react";
import {
  LayoutDashboard,
  Users,
  BarChart3,
  Code2,
  HelpCircle,
  Trophy,
  Flame,
  QrCode,
  Radio,
} from "lucide-react";
import { ATTENDANCE_ENABLED } from "./attendance";
import { isTabEnabled } from "./tabs";

export type AdminNavItemId =
  | "overview"
  | "users"
  | "contests-analytics"
  | "questions"
  | "mcq"
  | "contests"
  | "quiz"
  | "attendance"
  | "load-test";

export type AdminNavGroupId = "overview" | "monitor" | "studio" | "operations";

export interface AdminNavItem {
  id: AdminNavItemId;
  groupId: AdminNavGroupId;
  groupLabel: string;
  label: string;
  shortLabel: string;
  description: string;
  href: string;
  icon: LucideIcon;
  tag?: string;
}

export interface AdminNavGroup {
  id: AdminNavGroupId;
  label: string;
  items: AdminNavItem[];
}

export const ADMIN_NAV_ITEMS: AdminNavItem[] = [
  {
    id: "overview",
    groupId: "overview",
    groupLabel: "Hub",
    label: "Overview",
    shortLabel: "Overview",
    description: "Central operations hub and platform metrics",
    href: "/admin",
    icon: LayoutDashboard,
  },
  {
    id: "users",
    groupId: "monitor",
    groupLabel: "Monitor",
    label: "Users",
    shortLabel: "Users",
    description: "Student solve rates and college metrics",
    href: "/admin/users",
    icon: Users,
  },
  {
    id: "contests-analytics",
    groupId: "monitor",
    groupLabel: "Monitor",
    label: "Contest Analytics",
    shortLabel: "Analytics",
    description: "Live submission analytics and proctoring telemetry",
    href: "/admin/contests/analytics",
    icon: BarChart3,
  },
  {
    id: "questions",
    groupId: "studio",
    groupLabel: "Author Studio",
    label: "Coding Questions",
    shortLabel: "Coding",
    description: "Create and configure algorithmic challenges",
    href: "/admin/questions",
    icon: Code2,
  },
  {
    id: "mcq",
    groupId: "studio",
    groupLabel: "Author Studio",
    label: "MCQs",
    shortLabel: "MCQs",
    description: "Multiple choice question bank",
    href: "/admin/mcq",
    icon: HelpCircle,
  },
  {
    id: "contests",
    groupId: "studio",
    groupLabel: "Author Studio",
    label: "Contests",
    shortLabel: "Contests",
    description: "Timed assessments and contest schedules",
    href: "/admin/contests",
    icon: Trophy,
  },
  ...(isTabEnabled("quiz")
    ? [
        {
          id: "quiz" as const,
          groupId: "studio" as const,
          groupLabel: "Author Studio",
          label: "Live Quiz",
          shortLabel: "Live Quiz",
          description: "Admin-controlled real-time speed quiz & leaderboards",
          href: "/admin/quiz",
          icon: Radio,
          tag: "LIVE",
        },
      ]
    : []),
  ...(ATTENDANCE_ENABLED
    ? [
        {
          id: "attendance" as const,
          groupId: "studio" as const,
          groupLabel: "Author Studio",
          label: "Attendance Studio",
          shortLabel: "Attendance",
          description: "Rolling QR attendance sessions and reports",
          href: "/admin/attendance",
          icon: QrCode,
        },
      ]
    : []),
  {
    id: "load-test",
    groupId: "operations",
    groupLabel: "Operations",
    label: "Load Testing",
    shortLabel: "Load Test",
    description: "API and sandboxed compiler stress testing",
    href: "/admin/load-test",
    icon: Flame,
    tag: "QA",
  },
];

export const ADMIN_NAV_GROUPS: AdminNavGroup[] = [
  {
    id: "overview",
    label: "Overview",
    items: ADMIN_NAV_ITEMS.filter((item) => item.groupId === "overview"),
  },
  {
    id: "monitor",
    label: "Monitor",
    items: ADMIN_NAV_ITEMS.filter((item) => item.groupId === "monitor"),
  },
  {
    id: "studio",
    label: "Author Studio",
    items: ADMIN_NAV_ITEMS.filter((item) => item.groupId === "studio"),
  },
  {
    id: "operations",
    label: "Operations",
    items: ADMIN_NAV_ITEMS.filter((item) => item.groupId === "operations"),
  },
];

export function getAdminNavItem(id: AdminNavItemId): AdminNavItem {
  return ADMIN_NAV_ITEMS.find((item) => item.id === id) ?? ADMIN_NAV_ITEMS[0];
}

/**
 * Matches the current pathname to an admin navigation item.
 * Checks `/admin/contests/analytics` before `/admin/contests` so nested analytics routes match accurately.
 */
export function matchAdminNavItem(pathname: string | null | undefined): AdminNavItem {
  if (!pathname) return ADMIN_NAV_ITEMS[0];

  if (pathname.startsWith("/admin/contests/analytics") || pathname.startsWith("/admin/dashboard/contests")) {
    return getAdminNavItem("contests-analytics");
  }
  if (pathname.startsWith("/admin/users") || pathname.startsWith("/admin/dashboard/users")) {
    return getAdminNavItem("users");
  }
  if (pathname.startsWith("/admin/questions") || pathname.startsWith("/admin/studio/coding")) {
    return getAdminNavItem("questions");
  }
  if (pathname.startsWith("/admin/mcq") || pathname.startsWith("/admin/studio/mcq")) {
    return getAdminNavItem("mcq");
  }
  if (pathname.startsWith("/admin/contests") || pathname.startsWith("/admin/studio/contests")) {
    return getAdminNavItem("contests");
  }
  if (pathname.startsWith("/admin/quiz") && isTabEnabled("quiz")) {
    return getAdminNavItem("quiz");
  }
  if (
    ATTENDANCE_ENABLED &&
    (pathname.startsWith("/admin/attendance") || pathname.startsWith("/admin/studio/attendance"))
  ) {
    return getAdminNavItem("attendance");
  }
  if (pathname.startsWith("/admin/load-test")) {
    return getAdminNavItem("load-test");
  }
  return getAdminNavItem("overview");
}
