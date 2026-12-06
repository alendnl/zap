"use client";

import React, { useEffect } from "react";
import { Zap } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import type { Student } from "@/types/auth";
import { AuthFormFields } from "./AuthFormFields";
import { useAuthForm, type AuthMode } from "./useAuthForm";

export interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (student: Student) => void;
  initialMode?: AuthMode;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  initialMode = "login",
}) => {
  const form = useAuthForm({
    initialMode,
    onSuccess: (student) => {
      onSuccess(student);
      onClose();
    },
  });

  const { syncMode } = form;
  useEffect(() => {
    if (isOpen) {
      syncMode(initialMode);
    }
  }, [isOpen, initialMode, syncMode]);

  const isSignup = form.mode === "signup";

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      size="md"
      title={
        <span className="inline-flex items-center gap-2">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-[var(--accent)] text-[var(--accent-ink)]">
            <Zap className="w-3.5 h-3.5 fill-current" />
          </span>
          <span>
            {isSignup ? "Create Student Account" : "Sign in to Workspace"}
          </span>
        </span>
      }
      subtitle={
        isSignup
          ? "Register to track test results and persist solutions across sessions."
          : "Sign in with your student credentials to restore your progress."
      }
      footer={
        <div className="w-full text-center text-xs text-[var(--muted)]">
          {isSignup ? (
            <span>
              Already have an account?{" "}
              <button
                type="button"
                onClick={() => form.switchMode("login")}
                className="font-semibold text-[var(--accent)] hover:underline cursor-pointer"
              >
                Sign in
              </button>
            </span>
          ) : (
            <span>
              New student?{" "}
              <button
                type="button"
                onClick={() => form.switchMode("signup")}
                className="font-semibold text-[var(--accent)] hover:underline cursor-pointer"
              >
                Create account
              </button>
            </span>
          )}
        </div>
      }
    >
      <AuthFormFields
        form={form}
        compact
        submitLabel={
          isSignup ? "Register and Start Solving" : "Sign in to Workspace"
        }
      />
    </Modal>
  );
};
