"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  computeClampedSplit,
  computeRatioFromPixelDelta,
} from "@/lib/splitPaneMath";

export interface ResizableSplitPaneProps {
  /** Split axis: "horizontal" places primary left and secondary right; "vertical" places primary top and secondary bottom. */
  direction: "horizontal" | "vertical";
  /** Initial / default share (0..1) of the primary pane every time the component mounts. */
  defaultRatio: number;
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
  /** When true, primary fills available space and secondary collapses to its intrinsic header size without a divider. */
  secondaryCollapsed?: boolean;
  /** Accessible label for the separator control. */
  ariaLabel?: string;
  /** Additional classes for the outer flex container. */
  className?: string;
  /** Additional classes for the primary pane wrapper. */
  primaryClassName?: string;
  /** Additional classes for the secondary pane wrapper. */
  secondaryClassName?: string;
}

const DEFAULT_DIVIDER_SIZE = 6;

export const ResizableSplitPane: React.FC<ResizableSplitPaneProps> = ({
  direction,
  defaultRatio,
  minPrimaryPx,
  minSecondaryPx,
  minPrimaryRatio = 0.2,
  maxPrimaryRatio = 0.8,
  dividerSize = DEFAULT_DIVIDER_SIZE,
  primary,
  secondary,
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

  const isHorizontal = direction === "horizontal";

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
        const nextSize = isHorizontal
          ? entry.contentRect.width
          : entry.contentRect.height;
        setContainerSize((prev) => (Math.abs(prev - nextSize) > 0.5 ? nextSize : prev));
      }
    });

    observer.observe(el);
    return () => observer.disconnect();
  }, [isHorizontal, secondaryCollapsed]);

  const clampConfig = useMemo(
    () => ({
      containerSize,
      dividerSize,
      minPrimaryPx,
      minSecondaryPx,
      minPrimaryRatio,
      maxPrimaryRatio,
    }),
    [
      containerSize,
      dividerSize,
      minPrimaryPx,
      minSecondaryPx,
      minPrimaryRatio,
      maxPrimaryRatio,
    ]
  );

  const clamped = useMemo(
    () =>
      computeClampedSplit({
        ratio,
        ...clampConfig,
      }),
    [ratio, clampConfig]
  );

  // Ensure any active drag listeners are cleaned up if the component unmounts mid-drag.
  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (secondaryCollapsed) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;

      e.preventDefault();
      e.stopPropagation();
      const el = containerRef.current;
      if (!el) return;

      // Clean up any stale drag session before starting a new one.
      dragCleanupRef.current?.();

      const rect = el.getBoundingClientRect();
      const liveSize = isHorizontal ? rect.width : rect.height;
      const liveClamped = computeClampedSplit({
        ratio,
        containerSize: liveSize,
        dividerSize,
        minPrimaryPx,
        minSecondaryPx,
        minPrimaryRatio,
        maxPrimaryRatio,
      });

      setContainerSize(liveSize);

      const startClientPos = isHorizontal ? e.clientX : e.clientY;
      const startPrimaryPx = liveClamped.primaryPx;
      const prevUserSelect = document.body.style.userSelect;
      document.body.style.userSelect = "none";

      const handlePointerMove = (moveEvent: PointerEvent) => {
        const currentClientPos = isHorizontal ? moveEvent.clientX : moveEvent.clientY;
        const deltaPx = currentClientPos - startClientPos;

        const nextRatio = computeRatioFromPixelDelta(startPrimaryPx, deltaPx, {
          containerSize: liveSize,
          dividerSize,
          minPrimaryPx,
          minSecondaryPx,
          minPrimaryRatio,
          maxPrimaryRatio,
        });

        setRatio(nextRatio);
      };

      const stopDragging = () => {
        dragCleanupRef.current?.();
        dragCleanupRef.current = null;
        setIsDragging(false);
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
    [
      secondaryCollapsed,
      isHorizontal,
      ratio,
      dividerSize,
      minPrimaryPx,
      minSecondaryPx,
      minPrimaryRatio,
      maxPrimaryRatio,
    ]
  );

  const handleDoubleClick = useCallback(() => {
    if (secondaryCollapsed) return;
    setRatio(defaultRatio);
  }, [secondaryCollapsed, defaultRatio]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (secondaryCollapsed) return;

      const step = e.shiftKey ? 0.05 : 0.02;
      const decreaseKey = isHorizontal ? "ArrowLeft" : "ArrowUp";
      const increaseKey = isHorizontal ? "ArrowRight" : "ArrowDown";

      if (e.key === decreaseKey) {
        e.preventDefault();
        setRatio(
          computeClampedSplit({
            ratio: clamped.clampedRatio - step,
            ...clampConfig,
          }).clampedRatio
        );
      } else if (e.key === increaseKey) {
        e.preventDefault();
        setRatio(
          computeClampedSplit({
            ratio: clamped.clampedRatio + step,
            ...clampConfig,
          }).clampedRatio
        );
      } else if (e.key === "Home") {
        e.preventDefault();
        setRatio(clamped.minRatio);
      } else if (e.key === "End") {
        e.preventDefault();
        setRatio(clamped.maxRatio);
      }
    },
    [secondaryCollapsed, isHorizontal, clamped, clampConfig]
  );

  const primaryStyle: React.CSSProperties | undefined = secondaryCollapsed
    ? undefined
    : {
        flexBasis:
          containerSize > 0
            ? `${clamped.primaryPx}px`
            : `${clamped.clampedRatio * 100}%`,
        flexGrow: 0,
        flexShrink: 0,
      };

  return (
    <div
      ref={containerRef}
      className={`flex ${isHorizontal ? "flex-row" : "flex-col"} min-w-0 min-h-0 overflow-hidden ${className}`}
    >
      {/* Primary Pane (Left or Top) */}
      <div
        style={primaryStyle}
        className={`${
          secondaryCollapsed ? "flex-1" : ""
        } min-w-0 min-h-0 overflow-hidden flex flex-col ${primaryClassName}`}
      >
        {primary}
      </div>

      {/* Interactive Resize Divider */}
      {!secondaryCollapsed && (
        <div
          role="separator"
          tabIndex={0}
          aria-label={ariaLabel}
          aria-orientation={isHorizontal ? "vertical" : "horizontal"}
          aria-valuenow={Math.round(clamped.clampedRatio * 100)}
          aria-valuemin={Math.round(clamped.minRatio * 100)}
          aria-valuemax={Math.round(clamped.maxRatio * 100)}
          title="Drag to resize · Double-click to reset"
          onPointerDown={handlePointerDown}
          onDoubleClick={handleDoubleClick}
          onKeyDown={handleKeyDown}
          style={
            isHorizontal
              ? { width: `${dividerSize}px` }
              : { height: `${dividerSize}px` }
          }
          className={`group relative z-10 flex-shrink-0 flex items-center justify-center touch-none select-none transition-colors focus:outline-none ${
            isHorizontal ? "cursor-col-resize h-full" : "cursor-row-resize w-full"
          } ${
            isDragging
              ? "bg-blue-500/20 dark:bg-blue-500/25"
              : "bg-[#e2e8f0]/60 dark:bg-[#161e2e] hover:bg-blue-500/20 dark:hover:bg-blue-500/25 focus-visible:bg-blue-500/20"
          }`}
        >
          {/* Expanded invisible hit target so grabbing thin separators is effortless */}
          <div
            aria-hidden="true"
            className={`absolute ${
              isHorizontal ? "-inset-x-[3px] inset-y-0" : "-inset-y-[3px] inset-x-0"
            }`}
          />
          {/* Crisp 1px Structural Hairline */}
          <div
            className={`pointer-events-none transition-colors ${
              isHorizontal ? "w-px h-full" : "h-px w-full"
            } ${
              isDragging
                ? "bg-blue-500 dark:bg-blue-400"
                : "bg-[#cbd5e1] dark:bg-[#232f45] group-hover:bg-blue-400 dark:group-hover:bg-blue-500"
            }`}
          />
          {/* Centered Tactile Grip Pill */}
          <div
            className={`pointer-events-none absolute rounded-full transition-all ${
              isHorizontal ? "w-[4px] h-10" : "h-[4px] w-10"
            } ${
              isDragging
                ? "bg-blue-600 dark:bg-blue-400 scale-110"
                : "bg-[#94a3b8] dark:bg-[#475569] group-hover:bg-blue-600 dark:group-hover:bg-blue-400 group-focus-visible:bg-blue-500"
            }`}
          />
        </div>
      )}

      {/* Secondary Pane (Right or Bottom) */}
      <div
        className={`${
          secondaryCollapsed ? "flex-shrink-0" : "flex-1 min-w-0 min-h-0"
        } overflow-hidden flex flex-col ${secondaryClassName}`}
      >
        {secondary}
      </div>

      {/* Full-viewport pointer shield during drag so Monaco/iframes/textareas never steal pointer events */}
      {isDragging && (
        <div
          aria-hidden="true"
          className={`fixed inset-0 z-50 select-none ${
            isHorizontal ? "cursor-col-resize" : "cursor-row-resize"
          }`}
        />
      )}
    </div>
  );
};
