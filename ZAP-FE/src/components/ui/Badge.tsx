"use client";

import React from "react";
import { cn } from "@/lib/cn";

export type BadgeVariant =
  | "neutral"
  | "accent"
  | "easy"
  | "success"
  | "medium"
  | "warning"
  | "hard"
  | "danger"
  | "info"
  | "outline";

export type BadgeSize = "sm" | "md";

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  size?: BadgeSize;
  dot?: boolean;
  icon?: React.ReactNode;
}

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  neutral:
    "bg-[var(--inset)] text-[var(--muted)] border border-[var(--border)]",
  accent:
    "bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)]",
  easy:
    "bg-[var(--easy-bg)] text-[var(--easy)] border border-[var(--easy)]/25",
  success:
    "bg-[var(--easy-bg)] text-[var(--easy)] border border-[var(--easy)]/25",
  medium:
    "bg-[var(--med-bg)] text-[var(--med)] border border-[var(--med)]/25",
  warning:
    "bg-[var(--med-bg)] text-[var(--med)] border border-[var(--med)]/25",
  hard:
    "bg-[var(--hard-bg)] text-[var(--hard)] border border-[var(--hard)]/25",
  danger:
    "bg-[var(--hard-bg)] text-[var(--hard)] border border-[var(--hard)]/25",
  info:
    "bg-[var(--info-bg)] text-[var(--info)] border border-[var(--info)]/25",
  outline:
    "bg-transparent text-[var(--muted)] border border-[var(--border-strong)]",
};

const DOT_CLASSES: Record<BadgeVariant, string> = {
  neutral: "bg-[var(--subtle)]",
  accent: "bg-[var(--accent)]",
  easy: "bg-[var(--easy)]",
  success: "bg-[var(--easy)]",
  medium: "bg-[var(--med)]",
  warning: "bg-[var(--med)]",
  hard: "bg-[var(--hard)]",
  danger: "bg-[var(--hard)]",
  info: "bg-[var(--info)]",
  outline: "bg-[var(--muted)]",
};

const SIZE_CLASSES: Record<BadgeSize, string> = {
  sm: "px-2 py-0.5 text-[11px] gap-1.5",
  md: "px-2.5 py-1 text-xs gap-1.5",
};

export const Badge: React.FC<BadgeProps> = ({
  variant = "neutral",
  size = "sm",
  dot = false,
  icon,
  children,
  className,
  ...props
}) => {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md font-medium leading-none whitespace-nowrap",
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className
      )}
      {...props}
    >
      {dot && (
        <span
          aria-hidden="true"
          className={cn("w-1.5 h-1.5 rounded-full shrink-0", DOT_CLASSES[variant])}
        />
      )}
      {icon && <span className="inline-flex shrink-0">{icon}</span>}
      <span>{children}</span>
    </span>
  );
};
