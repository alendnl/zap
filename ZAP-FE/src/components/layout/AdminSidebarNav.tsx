"use client";

import React from "react";
import Link from "next/link";
import { ArrowLeft, LogOut } from "lucide-react";
import {
  ADMIN_NAV_GROUPS,
  type AdminNavItemId,
} from "@/config/adminNav";
import { cn } from "@/lib/cn";
import type { Student } from "@/types/auth";
import { ThemeToggle } from "./ThemeToggle";

export interface AdminSidebarNavProps {
  activeItemId: AdminNavItemId;
  collapsed: boolean;
  counts?: Partial<Record<AdminNavItemId, number>>;
  student: Student | null;
  onLogout: () => void;
  onNavigate?: () => void;
}

export const AdminSidebarNav: React.FC<AdminSidebarNavProps> = ({
  activeItemId,
  collapsed,
  counts,
  student,
  onLogout,
  onNavigate,
}) => {
  const initial = student?.name
    ? student.name.trim().charAt(0).toUpperCase()
    : "A";

  return (
    <div className="flex h-full flex-col min-h-0">
      {/* Scrollable Navigation Groups */}
      <nav
        aria-label="Admin navigation"
        className="flex-1 min-h-0 overflow-y-auto px-2.5 py-3 space-y-4"
      >
        {ADMIN_NAV_GROUPS.map((group) => (
          <div key={group.id} className="space-y-1">
            {!collapsed && group.id !== "overview" && (
              <div className="px-2.5 pb-0.5 text-[10px] font-mono font-semibold uppercase tracking-wider text-[var(--subtle)]">
                {group.label}
              </div>
            )}
            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive = activeItemId === item.id;
              const count = counts?.[item.id];

              return (
                <Link
                  key={item.id}
                  href={item.href}
                  onClick={onNavigate}
                  title={collapsed ? item.label : undefined}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "group flex items-center rounded-lg text-xs font-medium transition-colors",
                    collapsed
                      ? "justify-center h-10 px-0"
                      : "justify-between px-2.5 py-2 gap-2",
                    isActive
                      ? "bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)] font-semibold"
                      : "text-[var(--muted)] border border-transparent hover:text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                  )}
                >
                  <div
                    className={cn(
                      "flex items-center min-w-0",
                      collapsed ? "justify-center" : "gap-2.5"
                    )}
                  >
                    <Icon
                      className={cn(
                        "w-4 h-4 shrink-0",
                        isActive
                          ? "text-[var(--accent)]"
                          : "text-[var(--subtle)] group-hover:text-[var(--ink)]"
                      )}
                    />
                    {!collapsed && (
                      <span className="truncate">{item.label}</span>
                    )}
                  </div>

                  {!collapsed && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      {item.tag && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-[var(--med-bg)] text-[var(--med)] border border-[var(--med)]/25">
                          {item.tag}
                        </span>
                      )}
                      {typeof count === "number" && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums bg-[var(--inset)] text-[var(--muted)] border border-[var(--border)]">
                          {count}
                        </span>
                      )}
                    </div>
                  )}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Pinned Footer: Student Arena, Theme Toggle, User & Sign Out */}
      <div className="shrink-0 border-t border-[var(--border)] p-2.5 space-y-2 bg-[var(--bg-elevated)]">
        <Link
          href="/"
          onClick={onNavigate}
          title={collapsed ? "Student Arena" : undefined}
          className={cn(
            "flex items-center rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] text-xs font-medium transition-colors",
            collapsed ? "justify-center h-9 px-0" : "gap-2 px-2.5 py-2"
          )}
        >
          <ArrowLeft className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
          {!collapsed && <span className="truncate">Student Arena</span>}
        </Link>

        <div
          className={cn(
            "flex items-center gap-2",
            collapsed ? "flex-col" : "justify-between"
          )}
        >
          <ThemeToggle showLabel={!collapsed} className={!collapsed ? "flex-1 justify-start" : ""} />
          {student && (
            <button
              type="button"
              onClick={onLogout}
              title="Sign Out"
              aria-label="Sign Out"
              className={cn(
                "inline-flex items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--hard)] hover:border-[var(--hard)]/30 hover:bg-[var(--hard-bg)] transition-colors cursor-pointer shrink-0",
                collapsed ? "w-9 h-9" : "h-9 px-2.5"
              )}
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>

        {student && !collapsed && (
          <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-[var(--inset)] border border-[var(--border-muted)]">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-[var(--accent-soft)] text-[var(--accent)] text-[11px] font-semibold shrink-0">
              {initial}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-medium text-[var(--ink)] truncate">
                {student.name}
              </p>
              <p className="text-[10px] text-[var(--subtle)] truncate">
                {student.email}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
