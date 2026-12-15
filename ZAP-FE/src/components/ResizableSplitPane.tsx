"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { computeClampedSplit, computeRatioFromPixelDelta } from "@/lib/splitPaneMath";
import { cn } from "@/lib/cn";

export interface ResizableSplitPaneProps {
  /** Split axis: "horizontal" places primary left and secondary right; "vertical" places primary top and secondary bottom. */
  direction: "horizontal" | "vertical";
  /** Initial / default share (0..1) of the primary pane. */
  defaultRatio: number;
  /** Optional localStorage key to persist split ratio across sessions. */
  storageKey?: string;
  /** Minimum readable size in CSS pixels for the primary (left/top) pane. */
  minPrimaryPx: number;
  /** Minimum readable size in CSS pixels for the secondary (right/bottom) pane. */
  minSecondaryPx: number;
  /** Minimum proportional share (0..1) for the primary pane. */
  minPrimaryRatio?: number;
  /** Maximum proportional share (0..1) for the primary pane. */
  maxPrimaryRatio?: number;
  /** Thickness of the draggable divider in pixels (default 6). */
  dividerSize?: number;
  /** Primary (left or top) pane content. */
  primary: React.ReactNode;
  /** Secondary (right or bottom) pane content. */
  secondary: React.ReactNode;
  /** When true, secondary fills available space and primary collapses to its intrinsic size without a divider. */
  primaryCollapsed?: boolean;
  /** When true, primary fills available space and secondary collapses to its intrinsic header size without a divider. */
  secondaryCollapsed?: boolean;
  /** Accessible label for the separator control. */
  ariaLabel?: string;
  className?: string;
  primaryClassName?: string;
  secondaryClassName?: string;
}

const DEFAULT_DIVIDER_SIZE = 6;

export const ResizableSplitPane: React.FC<ResizableSplitPaneProps> = ({
  direction,
  defaultRatio,
  storageKey,
  minPrimaryPx,
  minSecondaryPx,
  minPrimaryRatio = 0.2,
  maxPrimaryRatio = 0.8,
  dividerSize = DEFAULT_DIVIDER_SIZE,
  primary,
  secondary,
  primaryCollapsed = false,
  secondaryCollapsed = false,
  ariaLabel = "Resize panels",
  className = "",
  primaryClassName = "",
  secondaryClassName = "",
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [ratio, setRatio] = useState<number>(defaultRatio);
  const [containerSize, setContainerSize] = useState<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const dragCleanupRef = useRef<(() => void) | null>(null);
  const latestRatioRef = useRef<number>(defaultRatio);
  latestRatioRef.current = ratio;
  const isHorizontal = direction === "horizontal";
  const isCollapsed = primaryCollapsed || secondaryCollapsed;

  useEffect(() => {
    if (!storageKey) return;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw !== null) {
        const parsed = Number.parseFloat(raw);
        if (Number.isFinite(parsed) && parsed > 0.05 && parsed < 0.95) setRatio(parsed);
      }
    } catch {
      // Ignore storage read restrictions
    }
  }, [storageKey]);

  const persistRatio = useCallback(
    (nextRatio: number) => {
      if (!storageKey) return;
      try {
        localStorage.setItem(storageKey, String(Number(nextRatio.toFixed(4))));
      } catch {
        // Ignore storage write restrictions
      }
    },
    [storageKey]
  );

  // Keep live container dimensions synchronized across window resizes, collapse toggles, and browser zoom changes.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const measure = () => {
      const rect = el.getBoundingClientRect();
      const nextSize = isHorizontal ? rect.width : rect.height;
      setContainerSize((prev) => (Math.abs(prev - nextSize) > 0.5 ? nextSize : prev));
    };

    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nextSize = isHorizontal ? entry.contentRect.width : entry.contentRect.height;
        setContainerSize((prev) => (Math.abs(prev - nextSize) > 0.5 ? nextSize : prev));
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [isHorizontal, primaryCollapsed, secondaryCollapsed]);

  const clampConfig = useMemo(
    () => ({ containerSize, dividerSize, minPrimaryPx, minSecondaryPx, minPrimaryRatio, maxPrimaryRatio }),
    [containerSize, dividerSize, minPrimaryPx, minSecondaryPx, minPrimaryRatio, maxPrimaryRatio]
  );

  const clamped = useMemo(() => computeClampedSplit({ ratio, ...clampConfig }), [ratio, clampConfig]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (isCollapsed) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;

      e.preventDefault();
      e.stopPropagation();
      const el = containerRef.current;
      if (!el) return;

      dragCleanupRef.current?.();
      const rect = el.getBoundingClientRect();
      const liveSize = isHorizontal ? rect.width : rect.height;
      const liveConfig = {
        containerSize: liveSize,
        dividerSize,
        minPrimaryPx,
        minSecondaryPx,
        minPrimaryRatio,
        maxPrimaryRatio,
      };
      const liveClamped = computeClampedSplit({ ratio, ...liveConfig });
      setContainerSize(liveSize);

      const startClientPos = isHorizontal ? e.clientX : e.clientY;
      const startPrimaryPx = liveClamped.primaryPx;
      const prevUserSelect = document.body.style.userSelect;
      document.body.style.userSelect = "none";

      const handlePointerMove = (moveEvent: PointerEvent) => {
        const currentClientPos = isHorizontal ? moveEvent.clientX : moveEvent.clientY;
        setRatio(computeRatioFromPixelDelta(startPrimaryPx, currentClientPos - startClientPos, liveConfig));
      };

      const stopDragging = () => {
        dragCleanupRef.current?.();
        dragCleanupRef.current = null;
        setIsDragging(false);
        persistRatio(latestRatioRef.current);
      };

      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", stopDragging);
      window.addEventListener("pointercancel", stopDragging);

      dragCleanupRef.current = () => {
        document.body.style.userSelect = prevUserSelect;
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", stopDragging);
        window.removeEventListener("pointercancel", stopDragging);
      };
      setIsDragging(true);
    },
    [isCollapsed, isHorizontal, ratio, dividerSize, minPrimaryPx, minSecondaryPx, minPrimaryRatio, maxPrimaryRatio, persistRatio]
  );

  const resetToDefault = useCallback(() => {
    if (isCollapsed) return;
    setRatio(defaultRatio);
    persistRatio(defaultRatio);
  }, [isCollapsed, defaultRatio, persistRatio]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (isCollapsed) return;
      const step = e.shiftKey ? 0.05 : 0.02;
      const decreaseKey = isHorizontal ? "ArrowLeft" : "ArrowUp";
      const increaseKey = isHorizontal ? "ArrowRight" : "ArrowDown";

      if (e.key === decreaseKey || e.key === increaseKey) {
        e.preventDefault();
        const delta = e.key === decreaseKey ? -step : step;
        const next = computeClampedSplit({ ratio: clamped.clampedRatio + delta, ...clampConfig }).clampedRatio;
        setRatio(next);
        persistRatio(next);
      } else if (e.key === "Home") {
        e.preventDefault();
        setRatio(clamped.minRatio);
        persistRatio(clamped.minRatio);
      } else if (e.key === "End") {
        e.preventDefault();
        setRatio(clamped.maxRatio);
        persistRatio(clamped.maxRatio);
      } else if (e.key === "Enter") {
        e.preventDefault();
        resetToDefault();
      }
    },
    [isCollapsed, isHorizontal, clamped, clampConfig, persistRatio, resetToDefault]
  );

  const primaryStyle: React.CSSProperties | undefined = isCollapsed
    ? undefined
    : {
        flexBasis: containerSize > 0 ? `${clamped.primaryPx}px` : `${clamped.clampedRatio * 100}%`,
        flexGrow: 0,
        flexShrink: 0,
      };

  return (
    <div ref={containerRef} className={cn("flex min-w-0 min-h-0 overflow-hidden", isHorizontal ? "flex-row" : "flex-col", className)}>
      <div
        style={primaryStyle}
        className={cn(
          "min-w-0 min-h-0 overflow-hidden flex flex-col",
          secondaryCollapsed && !primaryCollapsed && "flex-1",
          primaryCollapsed && "flex-shrink-0",
          primaryClassName
        )}
      >
        {primary}
      </div>

      {!isCollapsed && (
        <div
          role="separator"
          tabIndex={0}
          aria-label={ariaLabel}
          aria-orientation={isHorizontal ? "vertical" : "horizontal"}
          aria-valuenow={Math.round(clamped.clampedRatio * 100)}
          aria-valuemin={Math.round(clamped.minRatio * 100)}
          aria-valuemax={Math.round(clamped.maxRatio * 100)}
          title="Drag to resize · Double-click or press Enter to reset"
          onPointerDown={handlePointerDown}
          onDoubleClick={resetToDefault}
          onKeyDown={handleKeyDown}
          style={isHorizontal ? { width: `${dividerSize}px` } : { height: `${dividerSize}px` }}
          className={cn(
            "group relative z-10 flex-shrink-0 flex items-center justify-center touch-none select-none transition-colors focus:outline-none",
            isHorizontal ? "cursor-col-resize h-full" : "cursor-row-resize w-full",
            isDragging ? "bg-[var(--accent-soft)]" : "bg-[var(--inset)] hover:bg-[var(--accent-soft)] focus-visible:bg-[var(--accent-soft)]"
          )}
        >
          <div aria-hidden="true" className={cn("absolute", isHorizontal ? "-inset-x-[3px] inset-y-0" : "-inset-y-[3px] inset-x-0")} />
          <div className={cn("pointer-events-none transition-colors", isHorizontal ? "w-px h-full" : "h-px w-full", isDragging ? "bg-[var(--accent)]" : "bg-[var(--border)] group-hover:bg-[var(--accent)]")} />
          <div className={cn("pointer-events-none absolute rounded-full transition-all", isHorizontal ? "w-[4px] h-10" : "h-[4px] w-10", isDragging ? "bg-[var(--accent)] scale-110" : "bg-[var(--subtle)] group-hover:bg-[var(--accent)] group-focus-visible:bg-[var(--accent)]")} />
        </div>
      )}

      <div className={cn("overflow-hidden flex flex-col", secondaryCollapsed && !primaryCollapsed ? "flex-shrink-0" : "flex-1 min-w-0 min-h-0", secondaryClassName)}>
        {secondary}
      </div>

      {isDragging && (
        <div aria-hidden="true" className={cn("fixed inset-0 z-50 select-none", isHorizontal ? "cursor-col-resize" : "cursor-row-resize")} />
      )}
    </div>
  );
};
