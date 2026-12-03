import test from "node:test";
import assert from "node:assert/strict";
import {
  computeClampedSplit,
  computeRatioFromPixelDelta,
} from "../splitPaneMath.ts";

test("preserves thoughtful default ratio on standard desktop sizes", () => {
  const result = computeClampedSplit({
    ratio: 0.4,
    containerSize: 1446,
    dividerSize: 6,
    minPrimaryPx: 260,
    minSecondaryPx: 360,
    minPrimaryRatio: 0.2,
    maxPrimaryRatio: 0.62,
  });

  assert.equal(Math.round(result.primaryPx), 576);
  assert.equal(Math.round(result.secondaryPx), 864);
  assert.ok(Math.abs(result.clampedRatio - 0.4) < 1e-6);
});

test("stops primary pane at readable minimum instead of collapsing to zero", () => {
  const result = computeClampedSplit({
    ratio: 0.0,
    containerSize: 1206,
    dividerSize: 6,
    minPrimaryPx: 260,
    minSecondaryPx: 360,
    minPrimaryRatio: 0.2,
    maxPrimaryRatio: 0.62,
  });

  assert.equal(result.primaryPx, 260);
  assert.equal(result.secondaryPx, 940);
  assert.ok(result.primaryPx >= 260);
});

test("stops secondary pane at readable minimum when dragging divider all the way right/down", () => {
  const result = computeClampedSplit({
    ratio: 1.0,
    containerSize: 906,
    dividerSize: 6,
    minPrimaryPx: 260,
    minSecondaryPx: 360,
    minPrimaryRatio: 0.2,
    maxPrimaryRatio: 0.62,
  });

  // 900 * 0.62 = 558, leaving 342 < 360, so secondary minPx (360) must win -> primary <= 540
  assert.equal(result.primaryPx, 540);
  assert.equal(result.secondaryPx, 360);
});

test("re-clamps safely across high zoom / smaller screens without overlapping or inverting", () => {
  // Simulate 175% zoom on a laptop where desktop container shrinks to 774px
  const result = computeClampedSplit({
    ratio: 0.6,
    containerSize: 774,
    dividerSize: 6,
    minPrimaryPx: 260,
    minSecondaryPx: 360,
    minPrimaryRatio: 0.2,
    maxPrimaryRatio: 0.62,
  });

  // usable = 768 -> max primary = 768 - 360 = 408px
  assert.equal(result.primaryPx, 408);
  assert.equal(result.secondaryPx, 360);
  assert.ok(result.minRatio <= result.clampedRatio);
  assert.ok(result.clampedRatio <= result.maxRatio);

  // Extreme tight viewport where minPrimaryPx + minSecondaryPx > usableSize
  const tight = computeClampedSplit({
    ratio: 0.9,
    containerSize: 506,
    dividerSize: 6,
    minPrimaryPx: 300,
    minSecondaryPx: 300,
    minPrimaryRatio: 0.3,
    maxPrimaryRatio: 0.75,
  });

  assert.equal(tight.primaryPx, 250);
  assert.equal(tight.secondaryPx, 250);
});

test("computeRatioFromPixelDelta clamps pointer drag within safe limits", () => {
  const config = {
    containerSize: 1006,
    dividerSize: 6,
    minPrimaryPx: 300,
    minSecondaryPx: 300,
    minPrimaryRatio: 0.3,
    maxPrimaryRatio: 0.75,
  };

  // Dragging far left should stop at minPrimaryPx (300 / 1000 = 0.30)
  const leftClamped = computeRatioFromPixelDelta(560, -800, config);
  assert.ok(Math.abs(leftClamped - 0.3) < 1e-6);

  // Dragging far right should stop at maxPrimaryPx (700 / 1000 = 0.70 because minSecondaryPx = 300)
  const rightClamped = computeRatioFromPixelDelta(560, 800, config);
  assert.ok(Math.abs(rightClamped - 0.7) < 1e-6);
});

test("problem workspace vertical bounds stop drawer from overtaking editor or collapsing", () => {
  const verticalConfig = {
    containerSize: 906,
    dividerSize: 6,
    minPrimaryPx: 220,
    minSecondaryPx: 200,
    minPrimaryRatio: 0.38,
    maxPrimaryRatio: 0.74,
  };

  // Dragging drawer up stops at 38% editor (342px) / 62% drawer (558px)
  const topStop = computeClampedSplit({ ratio: 0.05, ...verticalConfig });
  assert.equal(topStop.primaryPx, 342);
  assert.equal(topStop.secondaryPx, 558);

  // Dragging drawer down stops at 74% editor (666px) / 26% drawer (234px >= 200px)
  const bottomStop = computeClampedSplit({ ratio: 0.98, ...verticalConfig });
  assert.equal(bottomStop.primaryPx, 666);
  assert.equal(bottomStop.secondaryPx, 234);
});
