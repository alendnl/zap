"use client";

import React from "react";
import Link from "next/link";
import { History, LogIn, LogOut, QrCode, ScanFace, ShieldCheck, Zap } from "lucide-react";
import {
  DEFAULT_TAB,
  ENABLED_TABS,
  TAB_CONFIG,
  type NavigationTopic,
} from "@/config/tabs";
import { cn } from "@/lib/cn";
import type { Student } from "@/types/auth";
import { Drawer } from "@/components/ui/Drawer";
import { ThemeToggle } from "./ThemeToggle";

export function getStudentTabHref(tab: NavigationTopic): string {
  return tab === DEFAULT_TAB ? "/" : `/?tab=${tab}`;
}

interface AppTopNavUserPopoverProps {
  student: Student;
  studentInitial: string;
  isAdmin: boolean;
  onClose: () => void;
  onLogout: () => void;
  onOpenAttendance?: (tab: "scan" | "history") => void;
  faceAuthEnabled?: boolean;
  onOpenAddFace?: () => void;
}

export const AppTopNavUserPopover: React.FC<AppTopNavUserPopoverProps> = ({
  student,
  isAdmin,
  onClose,
  onLogout,
  onOpenAttendance,
  faceAuthEnabled = false,
  onOpenAddFace,
}) => (
  <div
    role="menu"
    className="absolute right-0 mt-1.5 w-64 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-2 shadow-2xl z-50"
  >
    <div className="px-2.5 py-2 border-b border-[var(--border-muted)]">
      <p className="text-xs font-semibold text-[var(--ink)] truncate">
        {student.name}
      </p>
      <p className="text-[11px] text-[var(--muted)] truncate mt-0.5">
        {student.email}
      </p>
      {student.collegeName && (
        <p className="text-[11px] text-[var(--subtle)] truncate mt-0.5">
          {student.collegeName}
        </p>
      )}
    </div>

    <div className="py-1.5 space-y-1">
      {onOpenAttendance && (
        <>
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenAttendance("scan");
            }}
            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
          >
            <QrCode className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span>Scan Attendance QR</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenAttendance("history");
            }}
            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
          >
            <History className="w-3.5 h-3.5 text-[var(--muted)]" />
            <span>My Attendance History</span>
          </button>
        </>
      )}
      {faceAuthEnabled && onOpenAddFace && (
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenAddFace();
          }}
          className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <ScanFace className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span>{student.faceEnrolled ? "Face ID" : "Add Face"}</span>
          </span>
          <span
            className={cn(
              "rounded-full px-1.5 py-0.5 text-[10px] font-medium",
              student.faceEnrolled
                ? "bg-emerald-500/15 text-emerald-400"
                : "bg-amber-500/15 text-amber-300"
            )}
          >
            {student.faceEnrolled ? "Added ✓" : "Required"}
          </span>
        </button>
      )}
      {isAdmin && (
        <Link
          href="/admin"
          onClick={onClose}
          className="flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] transition-colors"
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>Admin Console</span>
        </Link>
      )}
      <button
        type="button"
        onClick={() => {
          onClose();
          onLogout();
        }}
        className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-[var(--hard)] hover:bg-[var(--hard-bg)] transition-colors cursor-pointer"
      >
        <LogOut className="w-3.5 h-3.5" />
        <span>Sign Out</span>
      </button>
    </div>
  </div>
);

interface AppTopNavMobileDrawerProps {
  open: boolean;
  onClose: () => void;
  activeTab?: NavigationTopic;
  onTabChange?: (tab: NavigationTopic) => void;
  student: Student | null;
  studentInitial: string;
  isAdmin: boolean;
  onLogout: () => void;
  onSignInClick?: () => void;
  onOpenAttendance?: (tab: "scan" | "history") => void;
  faceAuthEnabled?: boolean;
  onOpenAddFace?: () => void;
}

export const AppTopNavMobileDrawer: React.FC<AppTopNavMobileDrawerProps> = ({
  open,
  onClose,
  activeTab,
  onTabChange,
  student,
  studentInitial,
  isAdmin,
  onLogout,
  onSignInClick,
  onOpenAttendance,
  faceAuthEnabled = false,
  onOpenAddFace,
}) => (
  <Drawer
    open={open}
    onClose={onClose}
    side="right"
    size="sm"
    title={
      <span className="inline-flex items-center gap-2">
        <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-[var(--accent)] text-[var(--accent-ink)]">
          <Zap className="w-3.5 h-3.5 fill-current" />
        </span>
        <span className="text-sm font-bold text-[var(--ink)]">ZAP Menu</span>
      </span>
    }
    footer={
      <div className="w-full flex items-center justify-between gap-2">
        <ThemeToggle showLabel />
        {student ? (
          <button
            type="button"
            onClick={() => {
              onClose();
              onLogout();
            }}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[var(--hard)]/30 bg-[var(--hard-bg)] text-[var(--hard)] text-xs font-semibold cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        ) : onSignInClick ? (
          <button
            type="button"
            onClick={() => {
              onClose();
              onSignInClick();
            }}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold cursor-pointer"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>Sign In</span>
          </button>
        ) : (
          <Link
            href="/login"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>Sign In</span>
          </Link>
        )}
      </div>
    }
  >
    <div className="space-y-4">
      {student && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] font-semibold text-xs shrink-0">
              {studentInitial}
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[var(--ink)] truncate">
                {student.name}
              </p>
              <p className="text-[11px] text-[var(--muted)] truncate">
                {student.email}
              </p>
            </div>
          </div>
        </div>
      )}

      <div className="space-y-1">
        <p className="px-2 text-[10px] font-mono uppercase tracking-wider text-[var(--subtle)]">
          Workspace
        </p>
        {ENABLED_TABS.map((tabId) => {
          const tab = TAB_CONFIG[tabId];
          const isActive = activeTab === tabId;
          const itemClasses = cn(
            "w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer",
            isActive
              ? "bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)] font-semibold"
              : "text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)]"
          );

          if (onTabChange) {
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  onTabChange(tab.id);
                  onClose();
                }}
                className={itemClasses}
              >
                <span>{tab.label}</span>
              </button>
            );
          }

          return (
            <Link
              key={tab.id}
              href={getStudentTabHref(tab.id)}
              onClick={onClose}
              className={itemClasses}
            >
              <span>{tab.label}</span>
            </Link>
          );
        })}
      </div>

      {onOpenAttendance && (
        <>
          <div className="pt-2 border-t border-[var(--border)] space-y-1.5">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAttendance("scan");
              }}
              className="w-full flex items-center gap-2 px-3 py-2.5 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] text-xs font-semibold cursor-pointer"
            >
              <QrCode className="w-4 h-4" />
              <span>Scan Attendance QR</span>
            </button>
            {student && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAttendance("history");
                }}
                className="w-full flex items-center gap-2 px-3 py-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--ink)] text-xs font-medium cursor-pointer"
              >
                <History className="w-4 h-4 text-[var(--muted)]" />
                <span>My Attendance History</span>
              </button>
            )}
            {student && faceAuthEnabled && onOpenAddFace && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAddFace();
                }}
                className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--ink)] text-xs font-medium cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <ScanFace className="w-4 h-4 text-[var(--accent)]" />
                  <span>{student.faceEnrolled ? "Face ID" : "Add Face"}</span>
                </span>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[10px] font-medium",
                    student.faceEnrolled
                      ? "bg-emerald-500/15 text-emerald-400"
                      : "bg-amber-500/15 text-amber-300"
                  )}
                >
                  {student.faceEnrolled ? "Added ✓" : "Required"}
                </span>
              </button>
            )}
          </div>
        </>
      )}
      {isAdmin && (
        <div className="pt-2 border-t border-[var(--border)]">
          <Link
            href="/admin"
            onClick={onClose}
            className="flex items-center gap-2 px-3 py-2.5 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] text-xs font-semibold"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>Open Admin Console</span>
          </Link>
        </div>
      )}
    </div>
  </Drawer>
);
