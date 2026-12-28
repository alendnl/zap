import type {
  CodingDelta,
  MCQDelta,
  ProctoringDelta,
  ReviewDelta,
} from "../../../types/contest.ts";

export interface SyncBatch {
  mcqDeltas?: MCQDelta[];
  reviewDeltas?: ReviewDelta[];
  codingDeltas?: CodingDelta[];
  proctoringDeltas?: ProctoringDelta[];
}

export type SaveQueueStatus = "idle" | "saving" | "retrying";

export interface SaveQueueOptions {
  send: (batch: SyncBatch, options?: { keepalive?: boolean }) => Promise<void>;
  isTemporaryError?: (error: unknown) => boolean;
  onStatusChange?: (status: SaveQueueStatus) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  debounceMs?: number;
  maxWaitMs?: number;
  retryDelaysMs?: readonly number[];
  maxKeepaliveBytes?: number;
}

const DEFAULT_DEBOUNCE_MS = 3_000;
const DEFAULT_MAX_WAIT_MS = 10_000;
const DEFAULT_RETRY_DELAYS_MS = [5_000, 10_000, 15_000] as const;
const DEFAULT_MAX_KEEPALIVE_BYTES = 64 * 1024;
// Reserve room for envelope fields (studentId, studentEmail, studentName, timeSpentSeconds, isDelta).
const KEEPALIVE_ENVELOPE_RESERVE_BYTES = 2 * 1024;

function defaultIsTemporary(error: unknown): boolean {
  const status = (error as { status?: number } | null)?.status;
  return status === undefined || status === 0 || status >= 500 || status === 408 || status === 429;
}

function byteLength(value: unknown): number {
  const json = JSON.stringify(value);
  return typeof TextEncoder !== "undefined" ? new TextEncoder().encode(json).length : json.length;
}

/**
 * Coalesces contest answer/review/code/proctoring edits into batched sync requests:
 * - Newest value per question wins.
 * - Sends 3 s after the last change, at latest 10 s after the first unsent change.
 * - At most one sync request is in flight at a time.
 * - Temporary failures re-queue unsuperseded items and retry after 5 s, 10 s, then 15 s.
 */
export class SaveQueue {
  private readonly sendFn: SaveQueueOptions["send"];
  private readonly isTemporary: (error: unknown) => boolean;
  private readonly onStatusChange?: (status: SaveQueueStatus) => void;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private readonly debounceMs: number;
  private readonly maxWaitMs: number;
  private readonly retryDelaysMs: readonly number[];
  private readonly maxKeepaliveBytes: number;

  private mcq = new Map<string, MCQDelta>();
  private review = new Map<string, ReviewDelta>();
  private coding = new Map<string, CodingDelta>();
  private proctoring: ProctoringDelta[] = [];

  private debounceHandle: unknown = null;
  private maxWaitHandle: unknown = null;
  private retryHandle: unknown = null;
  private retryAttempt = 0;
  private inFlight = false;
  private activePromise: Promise<void> | null = null;
  private disposed = false;
  private keepaliveSentProctoring = new WeakSet<ProctoringDelta>();

  constructor(options: SaveQueueOptions) {
    this.sendFn = options.send;
    this.isTemporary = options.isTemporaryError ?? defaultIsTemporary;
    this.onStatusChange = options.onStatusChange;
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
    this.retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
    this.maxKeepaliveBytes = options.maxKeepaliveBytes ?? DEFAULT_MAX_KEEPALIVE_BYTES;
  }

  hasPending(): boolean {
    return this.mcq.size > 0 || this.review.size > 0 || this.coding.size > 0 || this.proctoring.length > 0;
  }

  hasPendingAnswers(): boolean {
    return this.mcq.size > 0 || this.review.size > 0;
  }

  reactivate(): void {
    this.disposed = false;
  }

  enqueueMcq(delta: MCQDelta): void {
    if (this.disposed) return;
    this.mcq.set(delta.questionId, delta);
    this.schedule();
  }

  enqueueReview(delta: ReviewDelta): void {
    if (this.disposed) return;
    this.review.set(delta.questionId, delta);
    this.schedule();
  }

  enqueueCoding(delta: CodingDelta): void {
    if (this.disposed) return;
    this.coding.set(`${delta.questionId}:${delta.language}`, delta);
    this.schedule();
  }

  enqueueProctoring(delta: ProctoringDelta): void {
    if (this.disposed) return;
    this.proctoring.push(delta);
    this.schedule();
  }

  async flushNow(): Promise<void> {
    if (this.disposed) return;
    this.clearTimers();
    if (this.activePromise) {
      await this.activePromise;
    }
    while (this.hasPending() && !this.disposed) {
      const ok = await this.drainOnce();
      if (!ok) break;
    }
  }

  /** Sends remaining changes with keepalive, prioritizing answers first within 64 KB.
   * Keeps pending timers intact so retries still run if the page stays alive or keepalive fails. */
  flushKeepalive(options?: { includeProctoring?: boolean }): void {
    if (this.disposed || !this.hasPending()) return;
    const includeProctoring = options?.includeProctoring ?? false;
    const batch = this.buildKeepaliveBatch(includeProctoring);
    if (!batch) return;
    if (includeProctoring && batch.proctoringDeltas) {
      for (const delta of batch.proctoringDeltas) {
        this.keepaliveSentProctoring.add(delta);
      }
    }
    void this.sendFn(batch, { keepalive: true }).catch(() => {
      // Allow retry on a subsequent pagehide if keepalive failed.
      if (includeProctoring && batch.proctoringDeltas) {
        for (const delta of batch.proctoringDeltas) {
          this.keepaliveSentProctoring.delete(delta);
        }
      }
    });
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimers();
  }

  private schedule(): void {
    if (this.retryHandle !== null) return;
    if (this.debounceHandle !== null) this.clearTimer(this.debounceHandle);
    this.debounceHandle = this.setTimer(() => {
      this.debounceHandle = null;
      this.clearMaxWait();
      void this.drainOnce();
    }, this.debounceMs);

    if (this.maxWaitHandle === null) {
      this.maxWaitHandle = this.setTimer(() => {
        this.maxWaitHandle = null;
        this.clearDebounce();
        void this.drainOnce();
      }, this.maxWaitMs);
    }
  }

  private clearDebounce(): void {
    if (this.debounceHandle !== null) {
      this.clearTimer(this.debounceHandle);
      this.debounceHandle = null;
    }
  }

  private clearMaxWait(): void {
    if (this.maxWaitHandle !== null) {
      this.clearTimer(this.maxWaitHandle);
      this.maxWaitHandle = null;
    }
  }

  private clearTimers(): void {
    this.clearDebounce();
    this.clearMaxWait();
    if (this.retryHandle !== null) {
      this.clearTimer(this.retryHandle);
      this.retryHandle = null;
    }
  }

  private takeBatch(): { batch: SyncBatch; snapMcq: Map<string, MCQDelta>; snapReview: Map<string, ReviewDelta>; snapCoding: Map<string, CodingDelta>; snapProc: ProctoringDelta[] } {
    const snapMcq = new Map(this.mcq);
    const snapReview = new Map(this.review);
    const snapCoding = new Map(this.coding);
    const snapProc = [...this.proctoring];
    this.mcq.clear();
    this.review.clear();
    this.coding.clear();
    this.proctoring = [];

    const batch: SyncBatch = {};
    if (snapMcq.size > 0) batch.mcqDeltas = Array.from(snapMcq.values());
    if (snapReview.size > 0) batch.reviewDeltas = Array.from(snapReview.values());
    if (snapCoding.size > 0) batch.codingDeltas = Array.from(snapCoding.values());
    if (snapProc.length > 0) batch.proctoringDeltas = snapProc;
    return { batch, snapMcq, snapReview, snapCoding, snapProc };
  }

  private restoreUnsuperseded(
    snapMcq: Map<string, MCQDelta>,
    snapReview: Map<string, ReviewDelta>,
    snapCoding: Map<string, CodingDelta>,
    snapProc: ProctoringDelta[]
  ): void {
    for (const [k, v] of snapMcq) if (!this.mcq.has(k)) this.mcq.set(k, v);
    for (const [k, v] of snapReview) if (!this.review.has(k)) this.review.set(k, v);
    for (const [k, v] of snapCoding) if (!this.coding.has(k)) this.coding.set(k, v);
    if (snapProc.length > 0) this.proctoring = [...snapProc, ...this.proctoring];
  }

  private buildKeepaliveBatch(includeProctoring: boolean): SyncBatch | null {
    const budget = Math.max(0, this.maxKeepaliveBytes - KEEPALIVE_ENVELOPE_RESERVE_BYTES);
    const batch: SyncBatch = {};
    const tryAdd = <K extends keyof SyncBatch>(key: K, items: NonNullable<SyncBatch[K]>) => {
      if (items.length === 0) return;
      const accepted: unknown[] = [];
      for (const item of items) {
        const candidate = { ...batch, [key]: [...accepted, item] };
        if (byteLength(candidate) <= budget) {
          accepted.push(item);
        }
      }
      if (accepted.length > 0) {
        (batch as Record<string, unknown>)[key] = accepted;
      }
    };
    // Answers first so MCQ/review selections survive tab close before large code drafts.
    tryAdd("mcqDeltas", Array.from(this.mcq.values()));
    tryAdd("reviewDeltas", Array.from(this.review.values()));
    if (includeProctoring) {
      tryAdd("proctoringDeltas", this.proctoring.filter((d) => !this.keepaliveSentProctoring.has(d)));
    }
    tryAdd("codingDeltas", Array.from(this.coding.values()));
    if (Object.keys(batch).length === 0) return null;
    return batch;
  }

  private async drainOnce(): Promise<boolean> {
    if (this.inFlight || !this.hasPending() || this.disposed) return true;
    this.inFlight = true;
    this.onStatusChange?.("saving");
    const { batch, snapMcq, snapReview, snapCoding, snapProc } = this.takeBatch();

    let succeeded = false;
    this.activePromise = (async () => {
      try {
        await this.sendFn(batch);
        succeeded = true;
        this.retryAttempt = 0;
        this.onStatusChange?.("idle");
      } catch (err: unknown) {
        if (this.isTemporary(err)) {
          this.restoreUnsuperseded(snapMcq, snapReview, snapCoding, snapProc);
          const delay = this.retryDelaysMs[Math.min(this.retryAttempt, this.retryDelaysMs.length - 1)];
          this.retryAttempt += 1;
          this.onStatusChange?.("retrying");
          this.retryHandle = this.setTimer(() => {
            this.retryHandle = null;
            void this.drainOnce();
          }, delay);
        } else {
          this.retryAttempt = 0;
          this.onStatusChange?.("idle");
        }
      } finally {
        this.inFlight = false;
        this.activePromise = null;
        if (succeeded && this.hasPending() && !this.disposed && this.debounceHandle === null) {
          this.schedule();
        }
      }
    })();

    await this.activePromise;
    return succeeded;
  }
}
