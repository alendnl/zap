"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { cn } from "@/lib/cn";

export type ToastVariant = "success" | "error" | "warning" | "info";

export interface ToastInput {
  title: string;
  description?: string;
  variant?: ToastVariant;
  durationMs?: number;
}

interface ToastItem extends Required<Pick<ToastInput, "title" | "variant">> {
  id: string;
  description?: string;
}

interface ToastContextValue {
  toast: (input: ToastInput) => string;
  success: (title: string, description?: string, durationMs?: number) => string;
  error: (title: string, description?: string, durationMs?: number) => string;
  warning: (title: string, description?: string, durationMs?: number) => string;
  info: (title: string, description?: string, durationMs?: number) => string;
  dismiss: (id: string) => void;
  dismissAll: () => void;
}

const DEFAULT_DURATION_MS = 4500;
const MAX_VISIBLE_TOASTS = 5;

const ToastContext = createContext<ToastContextValue>({
  toast: () => "",
  success: () => "",
  error: () => "",
  warning: () => "",
  info: () => "",
  dismiss: () => {},
  dismissAll: () => {},
});

const VARIANT_STYLES: Record<
  ToastVariant,
  { border: string; iconColor: string; icon: typeof CheckCircle2 }
> = {
  success: {
    border: "border-[var(--easy)]/35",
    iconColor: "text-[var(--easy)]",
    icon: CheckCircle2,
  },
  error: {
    border: "border-[var(--hard)]/35",
    iconColor: "text-[var(--hard)]",
    icon: AlertCircle,
  },
  warning: {
    border: "border-[var(--med)]/35",
    iconColor: "text-[var(--med)]",
    icon: AlertTriangle,
  },
  info: {
    border: "border-[var(--info)]/35",
    iconColor: "text-[var(--info)]",
    icon: Info,
  },
};

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const idCounterRef = useRef<number>(0);

  const dismiss = useCallback((id: string) => {
    const existingTimer = timersRef.current.get(id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const dismissAll = useCallback(() => {
    timersRef.current.forEach((timer) => clearTimeout(timer));
    timersRef.current.clear();
    setToasts([]);
  }, []);

  useEffect(() => {
    return () => {
      timersRef.current.forEach((timer) => clearTimeout(timer));
      timersRef.current.clear();
    };
  }, []);

  const toast = useCallback(
    ({
      title,
      description,
      variant = "info",
      durationMs = DEFAULT_DURATION_MS,
    }: ToastInput): string => {
      const id = `zap-toast-${++idCounterRef.current}`;
      setToasts((prev) => {
        const next = [...prev, { id, title, description, variant }];
        return next.slice(-MAX_VISIBLE_TOASTS);
      });

      if (durationMs > 0) {
        const timer = setTimeout(() => {
          timersRef.current.delete(id);
          setToasts((prev) => prev.filter((item) => item.id !== id));
        }, durationMs);
        timersRef.current.set(id, timer);
      }

      return id;
    },
    []
  );

  const success = useCallback(
    (title: string, description?: string, durationMs?: number) =>
      toast({ title, description, variant: "success", durationMs }),
    [toast]
  );

  const error = useCallback(
    (title: string, description?: string, durationMs?: number) =>
      toast({ title, description, variant: "error", durationMs }),
    [toast]
  );

  const warning = useCallback(
    (title: string, description?: string, durationMs?: number) =>
      toast({ title, description, variant: "warning", durationMs }),
    [toast]
  );

  const info = useCallback(
    (title: string, description?: string, durationMs?: number) =>
      toast({ title, description, variant: "info", durationMs }),
    [toast]
  );

  return (
    <ToastContext.Provider
      value={{ toast, success, error, warning, info, dismiss, dismissAll }}
    >
      {children}

      {toasts.length > 0 && (
        <div
          aria-live="polite"
          aria-label="Notifications"
          className="fixed z-[60] bottom-4 right-4 left-4 sm:left-auto sm:w-96 flex flex-col gap-2 pointer-events-none"
        >
          {toasts.map((item) => {
            const style = VARIANT_STYLES[item.variant];
            const Icon = style.icon;
            return (
              <div
                key={item.id}
                role={item.variant === "error" ? "alert" : "status"}
                className={cn(
                  "pointer-events-auto flex items-start gap-3 rounded-xl border bg-[var(--bg-elevated)] px-3.5 py-3 text-[var(--ink)] shadow-xl",
                  style.border
                )}
              >
                <Icon className={cn("w-4 h-4 mt-0.5 shrink-0", style.iconColor)} />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-[var(--ink)] leading-snug">
                    {item.title}
                  </p>
                  {item.description && (
                    <p className="mt-1 text-xs text-[var(--muted)] leading-relaxed break-words">
                      {item.description}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismiss(item.id)}
                  aria-label="Dismiss notification"
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--subtle)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </ToastContext.Provider>
  );
};

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}
