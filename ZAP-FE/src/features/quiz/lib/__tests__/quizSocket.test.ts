import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { QuizSocket, type AnyQuizState } from "../quizSocket.ts";
import { sendAnswer } from "../sendAnswer.ts";

class FakeSocket {
  static all: FakeSocket[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  sent: string[] = [];
  closed = false;
  openedAt = Date.now();
  url: string;
  constructor(url: string) {
    this.url = url;
    FakeSocket.all.push(this);
  }
  send(text: string) { this.sent.push(text); }
  close() { this.closed = true; }
  fail(code = 1006, reason = "") { this.onclose?.({ code, reason }); }
  message(data: object) { this.onmessage?.({ data: JSON.stringify(data) }); }
}

const state = (version: number, more: object = {}) =>
  ({ type: "state", version, run: "a", now: Date.now(), players: 1, answered: 0, ...more }) as AnyQuizState;

const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

function page(fetchState: () => Promise<AnyQuizState> = async () => state(1), host = false) {
  mock.timers.reset();
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  FakeSocket.all = [];
  const seen = { states: [] as number[], connections: [] as string[], ends: [] as string[], counts: [] as object[], fetched: 0 };
  const socket = new QuizSocket<AnyQuizState>({
    url: "https://quiz.test", quizId: "quiz-1", host, getToken: () => "secret",
    fetchState: () => { seen.fetched++; return fetchState(); },
    onState: (s) => seen.states.push(s.version),
    onCounts: (c) => seen.counts.push(c),
    onConnection: (c) => seen.connections.push(c),
    onEnd: (end, reason) => seen.ends.push(`${end} ${reason}`.trim()),
    WebSocketImpl: FakeSocket as unknown as new (url: string) => WebSocket,
    random: () => 0.5, // exactly the planned time
  });
  socket.start();
  const now = () => FakeSocket.all[FakeSocket.all.length - 1];
  return { socket, seen, now, tick: (ms: number) => mock.timers.tick(ms) };
}

test("says hello with the token, which is not in the address", () => {
  const { seen, now } = page(undefined, true);
  now().onopen?.();
  assert.equal(now().url, "wss://quiz.test/v1/live?quiz=quiz-1");
  assert.deepEqual(JSON.parse(now().sent[0]), { type: "hello", token: "secret", host: true });
  now().message(state(1));
  now().message({ type: "counts", players: 5, answered: 2, connected: 4, now: Date.now() });
  assert.deepEqual(seen.states, [1]);
  assert.deepEqual(seen.counts, [{ players: 5, answered: 2, connected: 4 }]);
  assert.deepEqual(seen.connections, ["connecting", "connected"]);
});

test("ignores older versions, but not those of a new run", () => {
  const { seen, now, tick } = page();
  now().message(state(5));
  now().message(state(4));
  now().message(state(5));
  const late = state(9);
  tick(10);
  now().message(state(1, { run: "b" }));
  now().message(late); // from the run before the reset
  assert.deepEqual(seen.states, [5, 5, 1]);
});

test("tries again after 0.5 and 1 seconds, and at once when the page wakes up", () => {
  const { socket, seen, now, tick } = page();
  now().message(state(1));
  now().fail();
  tick(499);
  assert.equal(FakeSocket.all.length, 1);
  tick(1);
  assert.equal(FakeSocket.all.length, 2);
  now().fail();
  tick(999);
  assert.equal(FakeSocket.all.length, 2);
  tick(1);
  assert.equal(FakeSocket.all.length, 3);
  now().message(state(2));
  now().fail();
  socket.wake();
  assert.equal(FakeSocket.all.length, 4);
  tick(5000);
  assert.equal(FakeSocket.all.length, 4, "the planned try must not come on top");
  assert.deepEqual(seen.connections, ["connecting", "connected", "connecting", "connected", "connecting"]);
});

test("comes back about half a second after the service asked for it", () => {
  const { now, tick } = page();
  now().message(state(1));
  now().fail(1012, "restart");
  tick(500);
  assert.equal(FakeSocket.all.length, 2);
});

test("a silent connection is dead after 45 seconds, pings keep it alive", () => {
  const { now, tick } = page();
  now().message(state(1));
  tick(40_000);
  now().message({ type: "ping", now: Date.now() });
  tick(44_000);
  assert.equal(FakeSocket.all.length, 1);
  tick(1_000);
  assert.equal(now().closed, true);
  tick(500);
  assert.equal(FakeSocket.all.length, 2);
});

test("without WebSockets it asks every 3 seconds, and goes back when they work", async () => {
  let version = 1;
  const { seen, now, tick } = page(async () => state(version++));
  now().fail();
  tick(500);
  now().fail();
  tick(1000);
  now().fail();
  await settle();
  assert.equal(seen.fetched, 1);
  for (let i = 0; i < 3; i++) { tick(3000); await settle(); }
  assert.equal(seen.fetched, 4);
  assert.equal(FakeSocket.all.length, 3);
  for (let i = 0; i < 7; i++) { tick(3000); await settle(); }
  assert.equal(FakeSocket.all.length, 4, "tries the WebSocket again after 30 seconds");
  assert.equal(seen.connections[seen.connections.length - 1], "polling");
  now().message(state(50));
  const asked = seen.fetched;
  tick(20_000);
  await settle();
  assert.equal(seen.fetched, asked);
  assert.equal(seen.connections[seen.connections.length - 1], "connected");
});

test("does not try again when the service says so", async () => {
  for (const [code, end] of [[4401, "signin"], [4403, "not-joined"], [4404, "gone interrupted"], [4409, "too-many"], [1000, "finished"]] as const) {
    const { seen, now, tick } = page();
    now().fail(code, code === 4404 ? "interrupted" : "");
    tick(60_000);
    assert.deepEqual(seen.ends, [end]);
    assert.equal(FakeSocket.all.length, 1);
  }
  const { seen, now, tick } = page(async () => { throw Object.assign(new Error("Interrupted."), { status: 409 }); });
  now().fail(); tick(500); now().fail(); tick(1000); now().fail();
  await settle();
  assert.deepEqual(seen.ends, ["gone Interrupted."]);
});

test("nothing happens after stop", async () => {
  const { socket, seen, now, tick } = page();
  const first = now();
  socket.stop();
  first.message(state(1));
  first.fail();
  tick(60_000);
  await settle();
  assert.deepEqual([seen.states.length, seen.fetched, FakeSocket.all.length], [0, 0, 1]);
});

test("the clock follows the message that was the fastest", () => {
  const { socket, now, tick } = page();
  now().message(state(1, { now: Date.now() + 5000 - 300 })); // the service is 5 s ahead, 300 ms on the way
  now().message({ type: "ping", now: Date.now() + 5000 - 20 });
  now().message({ type: "ping", now: Date.now() + 5000 - 900 });
  tick(100);
  assert.equal(socket.serverNow() - Date.now(), 4980);
});

const failure = (status: number, body: unknown = null) => Object.assign(new Error("x"), { status, body });

test("an answer is sent again after a network error, while time is left", async () => {
  const run = async (results: Array<object | Error>, left = 5000) => {
    let calls = 0;
    const answer = sendAnswer(async () => {
      const result = results[Math.min(calls++, results.length - 1)];
      if (result instanceof Error) throw result;
      return result as { option: number; timeMs: number };
    }, () => left, async () => {});
    return { answer: await answer.catch((e: { status: number }) => e.status), calls };
  };
  const good = { option: 1, timeMs: 10 };
  assert.deepEqual(await run([failure(0), failure(503), good]), { answer: good, calls: 3 });
  assert.deepEqual(await run([failure(0)]), { answer: 0, calls: 3 });
  assert.deepEqual(await run([failure(0), good], 0), { answer: 0, calls: 1 });
  assert.deepEqual(await run([failure(409)]), { answer: 409, calls: 1 });
  assert.deepEqual(await run([failure(409, { answer: { option: 2, timeMs: 7 } })]), { answer: { option: 2, timeMs: 7 }, calls: 1 });
});
