"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight, Menu, PanelLeftClose, PanelLeftOpen, Zap } from "lucide-react";
import {
  getAdminNavItem,
  matchAdminNavItem,
  type AdminNavItemId,
} from "@/config/adminNav";
import { useAuthSession } from "@/hooks/useAuthSession";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/cn";
import type { Student } from "@/types/auth";
import { Drawer } from "@/components/ui/Drawer";
import { AdminSidebarNav } from "./AdminSidebarNav";

const SIDEBAR_STORAGE_KEY = "zap.admin.sidebar.collapsed";

export interface AdminShellProps {
  children: React.ReactNode;
  activeItem?: AdminNavItemId;
  pageTitle?: string;
  rightAction?: React.ReactNode;
  counts?: Partial<Record<AdminNavItemId, number>>;
  student?: Student | null;
  onLogout?: () => void;
  className?: string;
  contentClassName?: string;
}

export const AdminShell: React.FC<AdminShellProps> = ({
  children,
  activeItem,
  pageTitle,
  rightAction,
  counts,
  student: studentProp,
  onLogout: onLogoutProp,
  className,
  contentClassName,
}) => {
  const pathname = usePathname();
  const isDesktopLg = useMediaQuery("(min-width: 1024px)", true);
  const session = useAuthSession({ skipAdminCheck: true });

  const student = studentProp !== undefined ? studentProp : session.student;
  const handleLogout = onLogoutProp ?? session.logout;

  const [desktopCollapsed, setDesktopCollapsed] = useState<boolean>(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(SIDEBAR_STORAGE_KEY);
      if (saved === "true") setDesktopCollapsed(true);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const toggleDesktopCollapse = () => {
    setDesktopCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  };

  const currentNav = activeItem
    ? getAdminNavItem(activeItem)
    : matchAdminNavItem(pathname);
  const resolvedTitle = pageTitle ?? currentNav.label;

  // Tablet (md..<lg) uses 64px icon-rail automatically; Desktop (lg+) respects user toggle.
  const isRailCollapsed = !isDesktopLg || desktopCollapsed;

  return (
    <div
      className={cn(
        "min-h-dvh w-full flex bg-[var(--bg)] text-[var(--ink)]",
        className
      )}
    >
      {/* Left Sidebar Rail (Tablet 64px icon-rail + Desktop 224px collapsible) */}
      <aside
        className={cn(
          "hidden md:flex flex-col shrink-0 sticky top-0 h-dvh border-r border-[var(--border)] bg-[var(--bg-elevated)] transition-[width] duration-150",
          isRailCollapsed ? "w-16" : "w-56"
        )}
      >
        {/* Sidebar Header */}
        <div
          className={cn(
            "h-[52px] shrink-0 border-b border-[var(--border)] flex items-center px-3",
            isRailCollapsed ? "justify-center" : "justify-between"
          )}
        >
          <Link
            href="/admin"
            className="flex items-center gap-2 min-w-0"
            title="ZAP Admin Overview"
          >
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] shrink-0">
              <Zap className="w-4 h-4 fill-current" />
            </span>
            {!isRailCollapsed && (
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-sm font-bold tracking-tight text-[var(--ink)]">
                  ZAP
                </span>
                <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-[var(--inset)] border border-[var(--border)] text-[var(--muted)]">
                  Admin
                </span>
              </div>
            )}
          </Link>

          {isDesktopLg && !isRailCollapsed && (
            <button
              type="button"
              onClick={toggleDesktopCollapse}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--subtle)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
        </div>

        {isDesktopLg && isRailCollapsed && (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              onClick={toggleDesktopCollapse}
              aria-label="Expand sidebar"
              title="Expand sidebar"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--subtle)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          </div>
        )}

        <AdminSidebarNav
          activeItemId={currentNav.id}
          collapsed={isRailCollapsed}
          counts={counts}
          student={student}
          onLogout={handleLogout}
        />
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col min-h-dvh">
        {/* Slim 52px Breadcrumb Bar */}
        <header className="sticky top-0 z-30 h-[52px] shrink-0 border-b border-[var(--border)] bg-[var(--bg-elevated)]/95 backdrop-blur-md px-3 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label="Open admin navigation"
              className="inline-flex md:hidden items-center justify-center w-9 h-9 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] cursor-pointer shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>

            <nav
              aria-label="Breadcrumb"
              className="flex items-center gap-1.5 text-xs min-w-0"
            >
              <Link
                href="/admin"
                className="hidden sm:inline text-[var(--muted)] hover:text-[var(--ink)] transition-colors whitespace-nowrap"
              >
                ZAP Admin
              </Link>
              <ChevronRight className="hidden sm:inline w-3.5 h-3.5 text-[var(--subtle)] shrink-0" />
              <span className="hidden md:inline text-[var(--subtle)] whitespace-nowrap">
                {currentNav.groupLabel}
              </span>
              <ChevronRight className="hidden md:inline w-3.5 h-3.5 text-[var(--subtle)] shrink-0" />
              <span className="font-semibold text-[var(--ink)] truncate">
                {resolvedTitle}
              </span>
            </nav>
          </div>

          {rightAction && (
            <div className="flex items-center gap-2 shrink-0">{rightAction}</div>
          )}
        </header>

        <main
          className={cn(
            "flex-1 min-w-0 p-4 sm:p-6 max-w-[1440px] w-full mx-auto",
            contentClassName
          )}
        >
          {children}
        </main>
      </div>

      {/* Mobile Slide-Over Sidebar Drawer */}
      <Drawer
        open={mobileDrawerOpen}
        onClose={() => setMobileDrawerOpen(false)}
        side="left"
        size="sm"
        title={
          <span className="inline-flex items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-[var(--accent)] text-[var(--accent-ink)]">
              <Zap className="w-3.5 h-3.5 fill-current" />
            </span>
            <span className="text-sm font-bold text-[var(--ink)]">ZAP Admin</span>
          </span>
        }
        bodyClassName="p-0 overflow-hidden"
      >
        <div className="h-full">
          <AdminSidebarNav
            activeItemId={currentNav.id}
            collapsed={false}
            counts={counts}
            student={student}
            onLogout={() => {
              setMobileDrawerOpen(false);
              handleLogout();
            }}
            onNavigate={() => setMobileDrawerOpen(false)}
          />
        </div>
      </Drawer>
    </div>
  );
};
