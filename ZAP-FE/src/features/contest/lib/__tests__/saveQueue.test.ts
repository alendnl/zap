import test from "node:test";
import assert from "node:assert/strict";
import { SaveQueue, type SaveQueueStatus, type SyncBatch } from "../saveQueue.ts";

interface FakeTimer {
  id: number;
  at: number;
  fn: () => void;
}

function createFakeClock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, FakeTimer>();
  return {
    setTimer: (fn: () => void, ms: number) => {
      const id = nextId++;
      timers.set(id, { id, at: now + ms, fn });
      return id;
    },
    clearTimer: (handle: unknown) => {
      timers.delete(handle as number);
    },
    async advance(ms: number) {
      const target = now + ms;
      while (true) {
        let earliest: FakeTimer | undefined;
        for (const t of timers.values()) {
          if (t.at <= target && (!earliest || t.at < earliest.at)) earliest = t;
        }
        if (!earliest) break;
        now = earliest.at;
        timers.delete(earliest.id);
        earliest.fn();
        await Promise.resolve();
        await Promise.resolve();
      }
      now = target;
    },
  };
}

test("60 MCQ clicks in 2 minutes send fewer than 40 saves and keep newest per question", async () => {
  const clock = createFakeClock();
  const sent: SyncBatch[] = [];
  const queue = new SaveQueue({
    send: async (batch) => { sent.push(batch); },
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });

  for (let i = 0; i < 60; i++) {
    const qid = `q-${i % 10}`;
    queue.enqueueMcq({ questionId: qid, selectedOptionId: `opt-${i}` });
    await clock.advance(2_000);
  }
  await clock.advance(10_000);

  assert.ok(sent.length > 0 && sent.length < 40, `expected < 40 saves, got ${sent.length}`);
  const finalByQ = new Map<string, string | null | undefined>();
  for (const b of sent) for (const d of b.mcqDeltas ?? []) finalByQ.set(d.questionId, d.selectedOptionId);
  for (let q = 0; q < 10; q++) {
    assert.equal(finalByQ.get(`q-${q}`), `opt-${50 + q}`);
  }
});

test("debounces 3s after last change and caps wait at 10s", async () => {
  const clock = createFakeClock();
  const sent: SyncBatch[] = [];
  const queue = new SaveQueue({
    send: async (batch) => { sent.push(batch); },
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });

  queue.enqueueMcq({ questionId: "q1", selectedOptionId: "a" });
  await clock.advance(2_000);
  assert.equal(sent.length, 0);
  await clock.advance(1_000);
  assert.equal(sent.length, 1);

  // Continuous clicks every 2 s still flush at 10 s
  for (let i = 0; i < 5; i++) {
    queue.enqueueMcq({ questionId: "q2", selectedOptionId: `o${i}` });
    await clock.advance(2_000);
  }
  assert.equal(sent.length, 2);
});

test("only one save is in flight at a time", async () => {
  const clock = createFakeClock();
  let inFlight = 0;
  let maxInFlight = 0;
  const resolvers: Array<() => void> = [];
  const queue = new SaveQueue({
    send: () => new Promise<void>((resolve) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      resolvers.push(() => { inFlight -= 1; resolve(); });
    }),
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });

  queue.enqueueMcq({ questionId: "q1", selectedOptionId: "a" });
  await clock.advance(3_000);
  assert.equal(inFlight, 1);

  queue.enqueueMcq({ questionId: "q2", selectedOptionId: "b" });
  await clock.advance(3_000);
  assert.equal(inFlight, 1);
  assert.equal(maxInFlight, 1);

  resolvers.shift()!();
  await Promise.resolve();
  await Promise.resolve();
  await clock.advance(3_000);
  assert.equal(maxInFlight, 1);
  while (resolvers.length > 0) resolvers.shift()!();
});

test("retries temporary errors after 5s, 10s, then 15s and preserves newer values", async () => {
  const clock = createFakeClock();
  const statuses: SaveQueueStatus[] = [];
  const attempts: SyncBatch[] = [];
  let shouldFail = true;
  const queue = new SaveQueue({
    send: async (batch) => {
      attempts.push(batch);
      if (shouldFail) throw Object.assign(new Error("down"), { status: 503 });
    },
    onStatusChange: (s) => statuses.push(s),
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });

  queue.enqueueMcq({ questionId: "q1", selectedOptionId: "first" });
  await clock.advance(3_000);
  assert.equal(attempts.length, 1);
  assert.ok(statuses.includes("retrying"));

  // Newer value arrives before first retry
  queue.enqueueMcq({ questionId: "q1", selectedOptionId: "newer" });

  await clock.advance(4_999);
  assert.equal(attempts.length, 1);
  await clock.advance(1);
  assert.equal(attempts.length, 2);
  assert.equal(attempts[1].mcqDeltas?.[0].selectedOptionId, "newer");

  await clock.advance(9_999);
  assert.equal(attempts.length, 2);
  await clock.advance(1);
  assert.equal(attempts.length, 3);

  shouldFail = false;
  await clock.advance(15_000);
  assert.equal(attempts.length, 4);
  assert.equal(statuses.at(-1), "idle");
});

test("flushKeepalive prioritizes answers first within 64 KB and flushNow sends immediately", async () => {
  const clock = createFakeClock();
  const calls: Array<{ batch: SyncBatch; keepalive?: boolean }> = [];
  const queue = new SaveQueue({
    send: async (batch, opts) => { calls.push({ batch, keepalive: opts?.keepalive }); },
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });

  queue.enqueueMcq({ questionId: "q1", selectedOptionId: "a" });
  queue.enqueueCoding({ questionId: "c1", language: "python", code: "x".repeat(70_000) });
  queue.flushKeepalive();
  await Promise.resolve();

  assert.equal(calls.length, 1);
  assert.equal(calls[0].keepalive, true);
  assert.equal(calls[0].batch.mcqDeltas?.[0].selectedOptionId, "a");
  assert.equal(calls[0].batch.codingDeltas, undefined);

  await queue.flushNow();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].batch.codingDeltas?.[0].code.length, 70_000);
});

test("hasPendingAnswers ignores coding-only deltas and reactivate recovers after dispose", async () => {
  const clock = createFakeClock();
  const calls: SyncBatch[] = [];
  const queue = new SaveQueue({
    send: async (batch) => { calls.push(batch); },
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });

  queue.enqueueCoding({ questionId: "c1", language: "python", code: "print(1)" });
  assert.equal(queue.hasPending(), true);
  assert.equal(queue.hasPendingAnswers(), false);

  queue.enqueueMcq({ questionId: "q1", selectedOptionId: "b" });
  assert.equal(queue.hasPendingAnswers(), true);

  // StrictMode cleanup calls dispose(), remount calls reactivate().
  queue.dispose();
  queue.reactivate();
  await queue.flushNow();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].mcqDeltas?.[0].selectedOptionId, "b");
  assert.equal(queue.hasPendingAnswers(), false);
});

test("flushKeepalive keeps timers, skips oversized items, reserves headroom, and deduplicates proctoring", async () => {
  const clock = createFakeClock();
  const calls: Array<{ batch: SyncBatch; keepalive?: boolean }> = [];
  const queue = new SaveQueue({
    send: async (batch, opts) => { calls.push({ batch, keepalive: opts?.keepalive }); },
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });

  queue.enqueueCoding({ questionId: "big", language: "python", code: "a".repeat(63_500) });
  queue.enqueueCoding({ questionId: "small", language: "python", code: "print(2)" });
  queue.enqueueProctoring({ tabSwitchCount: 1, newViolation: { type: "TAB_SWITCH", timestamp: "t1" } });

  // visibilitychange: no proctoring, keeps timer alive, skips big but includes small.
  queue.flushKeepalive({ includeProctoring: false });
  await Promise.resolve();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].batch.proctoringDeltas, undefined);
  assert.deepEqual(calls[0].batch.codingDeltas?.map((d) => d.questionId), ["small"]);

  // Repeated pagehide sends proctoring once.
  queue.flushKeepalive({ includeProctoring: true });
  queue.flushKeepalive({ includeProctoring: true });
  await Promise.resolve();
  assert.equal(calls[1].batch.proctoringDeltas?.length, 1);
  assert.equal(calls[2].batch.proctoringDeltas, undefined);

  // Pending debounce timer still fires so the oversized draft is saved.
  await clock.advance(3_000);
  assert.equal(calls.length, 4);
  assert.equal(calls[3].batch.codingDeltas?.length, 2);
});
