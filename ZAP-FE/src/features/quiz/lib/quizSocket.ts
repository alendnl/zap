import type { QuizCounts } from "@/types/quiz";

/**
 * The connection of a page to a running quiz. The service pushes every change; this class
 * only keeps the connection alive. If WebSockets do not work, it asks regularly instead.
 */

/** What this class needs of a state, for students and hosts. */
export interface AnyQuizState extends QuizCounts {
  version: number;
  run: string;
  now: number;
}

/** "polling": no WebSocket possible, the page is up to date anyway. */
export type QuizConnection = "connecting" | "connected" | "polling";

/** Why the connection has ended for good. */
export type QuizEnd = "signin" | "not-joined" | "gone" | "too-many" | "finished";

export interface QuizSocketOptions<S extends AnyQuizState> {
  /** http(s) address of the service. */
  url: string;
  quizId: string;
  host?: boolean;
  getToken: () => string | null;
  fetchState: () => Promise<S>;
  onState: (state: S) => void;
  onCounts: (counts: QuizCounts & { connected?: number }) => void;
  onConnection: (connection: QuizConnection) => void;
  onEnd: (end: QuizEnd, reason: string) => void;
  /** For tests. */
  WebSocketImpl?: new (url: string) => WebSocket;
  random?: () => number;
}

export const RETRY_MS = [500, 1000, 2000, 5000, 10_000];
const RESTART_MS = 500;
const FIRST_MESSAGE_MS = 10_000;
export const DEAD_MS = 45_000;
const FAILURES_BEFORE_POLLING = 3;
export const POLL_MS = 3000;
export const RETRY_WHILE_POLLING_MS = 30_000;

const ENDS: Record<number, QuizEnd> = {
  1000: "finished",
  4401: "signin",
  4403: "not-joined",
  4404: "gone",
  4409: "too-many",
};

type Timer = ReturnType<typeof setTimeout>;

export class QuizSocket<S extends AnyQuizState> {
  private options: QuizSocketOptions<S>;
  private socket: WebSocket | null = null;
  private stopped = true;
  private failures = 0;
  private last: { version: number; run: string; now: number } | null = null;
  private lastMessageAt = 0;
  private offset: number | null = null;
  private connection: QuizConnection | null = null;
  private retryTimer: Timer | undefined;
  private deadTimer: Timer | undefined;
  private pollTimer: Timer | undefined;
  private polling = false;

  constructor(options: QuizSocketOptions<S>) {
    this.options = options;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.failures = 0;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.stopPolling();
    clearTimeout(this.retryTimer);
    this.drop();
  }

  /** The time of the service, as well as this page can know it. */
  serverNow(): number {
    return Date.now() + (this.offset ?? 0);
  }

  /** The page became visible, or the network is back: do not wait for the next try. */
  wake(): void {
    if (this.stopped) return;
    const silent = Date.now() - this.lastMessageAt;
    if (this.connection === "connected" && silent < DEAD_MS / 2) return;
    clearTimeout(this.retryTimer);
    this.connect();
  }

  /** Takes a state that came another way, such as the answer to a button. */
  accept(state: S): boolean {
    const last = this.last;
    if (last && (state.run === last.run ? state.version < last.version : state.now < last.now)) {
      return false;
    }
    this.last = { version: state.version, run: state.run, now: state.now };
    this.syncClock(state.now);
    this.options.onState(state);
    return true;
  }

  private syncClock(now: number): void {
    // A message is never early, only late. So the largest difference is the best one.
    const offset = now - Date.now();
    if (this.offset === null || offset > this.offset) this.offset = offset;
  }

  private setConnection(connection: QuizConnection): void {
    if (this.connection === connection) return;
    this.connection = connection;
    this.options.onConnection(connection);
  }

  private connect(): void {
    this.drop();
    if (!this.polling) this.setConnection("connecting");
    const address = `${this.options.url.replace(/^http/, "ws")}/v1/live?quiz=${encodeURIComponent(this.options.quizId)}`;
    let socket: WebSocket;
    try {
      socket = new (this.options.WebSocketImpl ?? WebSocket)(address);
    } catch {
      this.failed();
      return;
    }
    this.socket = socket;
    this.watch(FIRST_MESSAGE_MS);
    socket.onopen = () => {
      // Never in the address, because addresses are written into logs.
      const token = this.options.getToken() ?? "";
      socket.send(JSON.stringify({ type: "hello", token, host: Boolean(this.options.host) }));
    };
    socket.onmessage = (event: MessageEvent) => {
      if (this.socket === socket) this.receive(String(event.data));
    };
    socket.onclose = (event: CloseEvent) => {
      if (this.socket !== socket) return;
      const end = ENDS[event.code];
      if (end) this.end(end, event.reason);
      else if (event.code === 1012) this.retryIn(RESTART_MS); // the service asks for it
      else this.failed();
    };
  }

  private receive(text: string): void {
    let message: { type?: string; now?: number };
    try {
      message = JSON.parse(text);
    } catch {
      return;
    }
    this.lastMessageAt = Date.now();
    this.watch(DEAD_MS);
    if (message.type === "state") {
      if (this.connection !== "connected") this.offset = null; // the clock may have been changed
      this.failures = 0;
      this.stopPolling();
      this.setConnection("connected");
      this.accept(message as unknown as S);
      return;
    }
    if (typeof message.now === "number") this.syncClock(message.now);
    if (message.type === "counts") {
      const { players, answered, connected } = message as QuizCounts & { connected?: number };
      this.options.onCounts({ players, answered, connected });
    }
  }

  private watch(ms: number): void {
    clearTimeout(this.deadTimer);
    this.deadTimer = setTimeout(() => this.failed(), ms);
  }

  private failed(): void {
    this.failures += 1;
    if (this.failures >= FAILURES_BEFORE_POLLING) {
      this.retryIn(RETRY_WHILE_POLLING_MS);
      this.startPolling();
      return;
    }
    this.retryIn(RETRY_MS[Math.min(this.failures, RETRY_MS.length) - 1]);
  }

  private retryIn(ms: number): void {
    this.drop();
    if (!this.polling) this.setConnection("connecting");
    // Between half and one and a half of it, so that a whole class does not come back at once.
    const random = this.options.random ?? Math.random;
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.connect(), ms * (0.5 + random()));
  }

  private startPolling(): void {
    if (this.polling) return;
    this.polling = true;
    const poll = async () => {
      try {
        const state = await this.options.fetchState();
        if (!this.polling) return;
        this.setConnection("polling");
        this.accept(state);
      } catch (error: unknown) {
        if (!this.polling) return;
        const { status, message } = error as { status?: number; message?: string };
        if (status === 401) return this.end("signin", "");
        if (status === 403) return this.end("not-joined", "");
        if (status === 404 || status === 409) return this.end("gone", message ?? "");
        this.setConnection("connecting");
      }
      this.pollTimer = setTimeout(() => void poll(), POLL_MS);
    };
    void poll();
  }

  private stopPolling(): void {
    this.polling = false;
    clearTimeout(this.pollTimer);
  }

  private end(end: QuizEnd, reason: string): void {
    this.stop();
    this.options.onEnd(end, reason);
  }

  private drop(): void {
    clearTimeout(this.deadTimer);
    const socket = this.socket;
    this.socket = null;
    if (!socket) return;
    socket.onopen = socket.onmessage = socket.onclose = null;
    try {
      socket.close();
    } catch {
      // It is gone already.
    }
  }
}
