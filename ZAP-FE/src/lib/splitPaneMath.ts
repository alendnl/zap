export interface SplitClampConfig {
  /** Desired ratio (0..1) for the primary (left/top) pane. */
  ratio: number;
  /** Live measured size of the split container in CSS pixels. */
  containerSize: number;
  /** Thickness of the draggable divider track in CSS pixels. */
  dividerSize: number;
  /** Minimum readable pixel size for the primary (left/top) pane. */
  minPrimaryPx: number;
  /** Minimum readable pixel size for the secondary (right/bottom) pane. */
  minSecondaryPx: number;
  /** Minimum fractional share (0..1) allowed for the primary pane. */
  minPrimaryRatio: number;
  /** Maximum fractional share (0..1) allowed for the primary pane. */
  maxPrimaryRatio: number;
}

export interface ClampedSplitResult {
  /** Clamped size of the primary pane in CSS pixels. */
  primaryPx: number;
  /** Remaining size of the secondary pane in CSS pixels. */
  secondaryPx: number;
  /** Effective clamped ratio (primaryPx / usableSize). */
  clampedRatio: number;
  /** Minimum allowed ratio at the current container size. */
  minRatio: number;
  /** Maximum allowed ratio at the current container size. */
  maxRatio: number;
  /** Minimum allowed pixel size for the primary pane. */
  minPrimaryPx: number;
  /** Maximum allowed pixel size for the primary pane. */
  maxPrimaryPx: number;
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Computes pixel sizes and safe min/max bounds for a two-pane split container.
 * Combines absolute pixel floors (so neither pane collapses to zero or becomes unreadable)
 * with proportional ratio bounds (so layouts adapt cleanly across ultrawide monitors,
 * small laptops, and browser zoom levels).
 */
export function computeClampedSplit(config: SplitClampConfig): ClampedSplitResult {
  const {
    ratio,
    containerSize,
    dividerSize,
    minPrimaryPx,
    minSecondaryPx,
    minPrimaryRatio,
    maxPrimaryRatio,
  } = config;

  const safeDivider = Math.max(0, dividerSize);
  const usableSize = Math.max(0, containerSize - safeDivider);
  const safeMinRatioBound = clampNumber(minPrimaryRatio, 0.05, 0.9);
  const safeMaxRatioBound = clampNumber(maxPrimaryRatio, safeMinRatioBound, 0.95);
  const fallbackRatio = clampNumber(ratio, safeMinRatioBound, safeMaxRatioBound);

  if (usableSize <= 0) {
    return {
      primaryPx: 0,
      secondaryPx: 0,
      clampedRatio: fallbackRatio,
      minRatio: safeMinRatioBound,
      maxRatio: safeMaxRatioBound,
      minPrimaryPx: 0,
      maxPrimaryPx: 0,
    };
  }

  const safeMinPrimary = Math.max(0, minPrimaryPx);
  const safeMinSecondary = Math.max(0, minSecondaryPx);

  let effectiveMinPx = Math.max(safeMinPrimary, usableSize * safeMinRatioBound);
  let effectiveMaxPx = Math.min(usableSize - safeMinSecondary, usableSize * safeMaxRatioBound);

  // On very tight viewports or high zoom where both absolute pixel floors cannot fit at once,
  // share the available space proportionally instead of collapsing either pane to 0px.
  if (effectiveMinPx > effectiveMaxPx) {
    const pxSum = safeMinPrimary + safeMinSecondary;
    if (pxSum > 0 && usableSize < pxSum) {
      const proportionalPx = (safeMinPrimary / pxSum) * usableSize;
      effectiveMinPx = proportionalPx;
      effectiveMaxPx = proportionalPx;
    } else {
      const clampedMin = Math.min(safeMinPrimary, usableSize);
      const clampedMax = Math.max(clampedMin, usableSize - safeMinSecondary);
      effectiveMinPx = clampedMin;
      effectiveMaxPx = clampedMax;
    }
  }

  effectiveMinPx = clampNumber(effectiveMinPx, 0, usableSize);
  effectiveMaxPx = clampNumber(effectiveMaxPx, effectiveMinPx, usableSize);

  const desiredPx = clampNumber(ratio, 0, 1) * usableSize;
  const primaryPx = clampNumber(desiredPx, effectiveMinPx, effectiveMaxPx);
  const secondaryPx = Math.max(0, usableSize - primaryPx);

  return {
    primaryPx,
    secondaryPx,
    clampedRatio: primaryPx / usableSize,
    minRatio: effectiveMinPx / usableSize,
    maxRatio: effectiveMaxPx / usableSize,
    minPrimaryPx: effectiveMinPx,
    maxPrimaryPx: effectiveMaxPx,
  };
}

/**
 * Computes the next desired split ratio from a pixel pointer delta during dragging,
 * returning a clamped ratio bounded by the current container's safe limits.
 */
export function computeRatioFromPixelDelta(
  startPrimaryPx: number,
  deltaPx: number,
  config: Omit<SplitClampConfig, "ratio">
): number {
  const usableSize = Math.max(0, config.containerSize - Math.max(0, config.dividerSize));
  if (usableSize <= 0) {
    return clampNumber(config.minPrimaryRatio, 0.05, 0.95);
  }

  const nextDesiredRatio = (startPrimaryPx + deltaPx) / usableSize;
  const clamped = computeClampedSplit({
    ...config,
    ratio: nextDesiredRatio,
  });

  return clamped.clampedRatio;
}
