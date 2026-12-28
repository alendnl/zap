"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronDown, LogIn, Menu, QrCode, ShieldCheck, Zap } from "lucide-react";
import {
  StudentAttendanceModal,
  type StudentAttendanceTab,
} from "@/features/attendance/StudentAttendanceModal";
import { AddFaceModal } from "@/features/auth/AddFaceModal";
import { ATTENDANCE_ENABLED, DEFAULT_FACE_AUTH_ENABLED } from "@/config/attendance";
import { attendanceApi } from "@/services/attendanceApi";
import {
  ENABLED_TABS,
  TAB_CONFIG,
  type NavigationTopic,
} from "@/config/tabs";
import { useAuthSession } from "@/hooks/useAuthSession";
import { cn } from "@/lib/cn";
import type { Student } from "@/types/auth";
import { ThemeToggle } from "./ThemeToggle";
import {
  AppTopNavMobileDrawer,
  AppTopNavUserPopover,
  getStudentTabHref,
} from "./AppTopNavMenus";

export interface AppTopNavProps {
  activeTab?: NavigationTopic;
  onTabChange?: (tab: NavigationTopic) => void;
  onBrandClick?: () => void;
  student?: Student | null;
  isAdmin?: boolean;
  onLogout?: () => void;
  onSignInClick?: () => void;
  rightSlot?: React.ReactNode;
  className?: string;
}

export const AppTopNav: React.FC<AppTopNavProps> = ({
  activeTab,
  onTabChange,
  onBrandClick,
  student: studentProp,
  isAdmin: isAdminProp,
  onLogout: onLogoutProp,
  onSignInClick,
  rightSlot,
  className,
}) => {
  const session = useAuthSession({ skipAdminCheck: isAdminProp !== undefined });

  const student = studentProp !== undefined ? studentProp : session.student;
  const isAdmin = isAdminProp !== undefined ? isAdminProp : session.isAdmin;
  const handleLogout = onLogoutProp ?? session.logout;

  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [attendanceModalOpen, setAttendanceModalOpen] = useState(false);
  const [attendanceTab, setAttendanceTab] = useState<StudentAttendanceTab>("scan");
  const [addFaceModalOpen, setAddFaceModalOpen] = useState(false);
  const [faceAuthEnabled, setFaceAuthEnabled] = useState(DEFAULT_FACE_AUTH_ENABLED);
  const profileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ATTENDANCE_ENABLED) return;
    let active = true;
    attendanceApi
      .getConfig()
      .then((cfg) => {
        if (active) setFaceAuthEnabled(cfg.faceAuthEnabled);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const openAttendance = (tab: StudentAttendanceTab = "scan") => {
    setAttendanceTab(tab);
    setAttendanceModalOpen(true);
  };

  useEffect(() => {
    if (!profileMenuOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(event.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setProfileMenuOpen(false);
    };

    document.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("keydown", handleEscape);
    };
  }, [profileMenuOpen]);

  const studentInitial = student?.name
    ? student.name.trim().charAt(0).toUpperCase()
    : "U";

  const brandInner = (
    <>
      <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] shadow-sm">
        <Zap className="w-4 h-4 fill-current" />
      </span>
      <span className="font-bold text-sm tracking-tight text-[var(--ink)]">
        ZAP
      </span>
    </>
  );

  return (
    <>
      <header
        className={cn(
          "sticky top-0 z-40 h-[54px] w-full border-b border-[var(--border)] bg-[var(--bg-elevated)]/95 backdrop-blur-md",
          className
        )}
      >
      <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-3 px-3 sm:px-5">
        <div className="flex items-center gap-6 min-w-0">
          {onBrandClick ? (
            <button
              type="button"
              onClick={onBrandClick}
              className="flex items-center gap-2 text-left shrink-0 cursor-pointer"
            >
              {brandInner}
            </button>
          ) : (
            <Link href="/" className="flex items-center gap-2 shrink-0">
              {brandInner}
            </Link>
          )}

          <nav aria-label="Primary sections" className="hidden md:flex items-center h-[54px] gap-1">
            {ENABLED_TABS.map((tabId) => {
              const tab = TAB_CONFIG[tabId];
              const isActive = activeTab === tabId;
              const tabClasses = cn(
                "relative inline-flex items-center h-full px-3 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer",
                isActive ? "text-[var(--ink)] font-semibold" : "text-[var(--muted)] hover:text-[var(--ink)]"
              );
              const indicator = isActive ? (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-[var(--accent)]"
                />
              ) : null;

              if (onTabChange) {
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => onTabChange(tab.id)}
                    aria-current={isActive ? "page" : undefined}
                    className={tabClasses}
                  >
                    <span>{tab.label}</span>
                    {indicator}
                  </button>
                );
              }

              return (
                <Link
                  key={tab.id}
                  href={getStudentTabHref(tab.id)}
                  aria-current={isActive ? "page" : undefined}
                  className={tabClasses}
                >
                  <span>{tab.label}</span>
                  {indicator}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {rightSlot}

          {isAdmin && (
            <Link
              href="/admin"
              className="hidden sm:inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--accent-ink)] text-xs font-semibold transition-colors"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Admin Console</span>
            </Link>
          )}

          <div className="hidden md:flex items-center">
            <ThemeToggle />
          </div>

          {/* Attendance Scan QR button right next to Profile button (desktop & mobile) */}
          {ATTENDANCE_ENABLED && (
            <button
              type="button"
              onClick={() => openAttendance("scan")}
              aria-label="Scan QR for attendance"
              className="inline-flex items-center gap-1.5 h-8 sm:h-9 px-2.5 sm:px-3 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--accent-ink)] text-xs font-semibold transition-colors cursor-pointer"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>Scan QR</span>
            </button>
          )}

          {student ? (
            <div className="relative hidden md:block" ref={profileRef}>
              <button
                type="button"
                onClick={() => setProfileMenuOpen((prev) => !prev)}
                aria-expanded={profileMenuOpen}
                aria-haspopup="menu"
                className="inline-flex items-center gap-2 h-9 pl-2 pr-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)] text-xs transition-colors cursor-pointer"
              >
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-[var(--accent-soft)] text-[var(--accent)] font-semibold text-[11px]">
                  {studentInitial}
                </span>
                <span className="hidden lg:inline max-w-[130px] truncate font-medium text-[var(--ink)]">
                  {student.name}
                </span>
                <ChevronDown
                  className={cn(
                    "w-3.5 h-3.5 text-[var(--muted)] transition-transform",
                    profileMenuOpen && "rotate-180"
                  )}
                />
              </button>

              {profileMenuOpen && (
                <AppTopNavUserPopover
                  student={student}
                  studentInitial={studentInitial}
                  isAdmin={isAdmin}
                  onClose={() => setProfileMenuOpen(false)}
                  onLogout={handleLogout}
                  onOpenAttendance={ATTENDANCE_ENABLED ? openAttendance : undefined}
                  faceAuthEnabled={faceAuthEnabled}
                  onOpenAddFace={() => setAddFaceModalOpen(true)}
                />
              )}
            </div>
          ) : onSignInClick ? (
            <button
              type="button"
              onClick={onSignInClick}
              className="hidden md:inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] text-xs font-semibold transition-colors cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Sign In</span>
            </button>
          ) : (
            <Link
              href="/login"
              className="hidden md:inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] text-xs font-semibold transition-colors"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Sign In</span>
            </Link>
          )}

          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Open navigation menu"
            className="inline-flex md:hidden items-center justify-center w-9 h-9 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
          >
            <Menu className="w-4 h-4" />
          </button>
        </div>
      </div>

      </header>

      <AppTopNavMobileDrawer
        open={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        activeTab={activeTab}
        onTabChange={onTabChange}
        student={student}
        studentInitial={studentInitial}
        isAdmin={isAdmin}
        onLogout={handleLogout}
        onSignInClick={onSignInClick}
        onOpenAttendance={ATTENDANCE_ENABLED ? openAttendance : undefined}
        faceAuthEnabled={faceAuthEnabled}
        onOpenAddFace={() => setAddFaceModalOpen(true)}
      />

      {ATTENDANCE_ENABLED && (
        <>
          <StudentAttendanceModal
            open={attendanceModalOpen}
            initialTab={attendanceTab}
            onClose={() => setAttendanceModalOpen(false)}
            student={student}
            onSignInClick={onSignInClick}
            faceAuthEnabled={faceAuthEnabled}
            onOpenAddFace={() => setAddFaceModalOpen(true)}
          />

          <AddFaceModal
            open={addFaceModalOpen}
            onClose={() => setAddFaceModalOpen(false)}
            student={student ?? null}
          />
        </>
      )}
    </>
  );
};
