import assert from "node:assert/strict";
import { test } from "node:test";
import type { ContestSubmitResponse } from "@/types/contest";
import { contestItemLabel, finishContest, localDeadline, pollMarks, sendUntilArrived } from "../contestFinish.ts";

const RESULT = { submissionId: "c1", contestId: "c", totalScore: 10 } as ContestSubmitResponse;
const error = (status?: number, detail?: unknown) => Object.assign(new Error("x"), { status, detail });

/** Time that passes only in wait(). */
function clock() {
  let time = 0;
  const waits: number[] = [];
  return { now: () => time, waits, wait: async (ms: number) => { waits.push(ms); time += ms; await new Promise((r) => setImmediate(r)); } };
}

function finishing(answers: Array<ContestSubmitResponse | Error>, options: Partial<Parameters<typeof finishContest>[0]> = {}) {
  const time = clock();
  const calls: string[] = [];
  const promise = finishContest({
    sending: [], isTimeUp: false, now: time.now, wait: time.wait,
    save: async () => { calls.push("save"); },
    finish: async () => {
      calls.push("finish");
      const next = answers.length > 1 ? answers.shift()! : answers[0];
      if (next instanceof Error) throw next;
      return next;
    },
    onRetry: () => { calls.push("retry"); },
    ...options,
  });
  return { promise, calls, time };
}

test("finishes at once if nothing is on its way", async () => {
  const { promise, calls } = finishing([RESULT]);
  assert.deepEqual(await promise, { kind: "finished", result: RESULT });
  assert.deepEqual(calls, ["finish"]);
});

test("a Submit that was just pressed arrives before the finish, and the answers are saved meanwhile", async () => {
  let arrived = false;
  let finishedBefore = false;
  const { promise, calls } = finishing([RESULT], {
    sending: [new Promise<void>((resolve) => { setTimeout(() => { arrived = true; resolve(); }, 20); })],
    wait: () => new Promise(() => {}),
    finish: async () => { finishedBefore = !arrived; return RESULT; },
  });
  await promise;
  assert.equal(finishedBefore, false);
  assert.deepEqual(calls, ["save"]);
});

test("a Submit that never arrives or fails does not block the finish", async () => {
  assert.equal((await finishing([RESULT], { sending: [new Promise(() => {})] }).promise).kind, "finished");
  assert.equal((await finishing([RESULT], { sending: [Promise.reject(error(403))] }).promise).kind, "finished");
  assert.equal((await finishing([RESULT], { sending: [Promise.resolve()], save: async () => { throw error(); } }).promise).kind, "finished");
});

test("the button gives the page back after 15 seconds without a server", async () => {
  const { promise, time } = finishing([error()]);
  assert.equal((await promise).kind, "failed");
  assert.equal(time.now(), 15_000);
});

test("when the time is up, it never stops trying", async () => {
  const answers = [...Array.from({ length: 200 }, (_, i) => error([undefined, 500, 503, 429][i % 4])), RESULT];
  const { promise, calls } = finishing(answers, { isTimeUp: true });
  assert.equal((await promise).kind, "finished");
  assert.equal(calls.filter((c) => c === "retry").length, 200);
});

test("a refusal is not repeated", async () => {
  const { promise, calls } = finishing([error(403)], { isTimeUp: true });
  assert.equal((await promise).kind, "failed");
  assert.deepEqual(calls, ["finish"]);
});

test("the server says that there is time left", async () => {
  const { promise } = finishing([error(409, { endsAt: "2026-12-28T10:00:00Z", serverNow: "2026-12-28T09:50:00Z" })], { isTimeUp: true });
  const outcome = await promise;
  assert.equal(outcome.kind, "not-ended");
  if (outcome.kind === "not-ended") assert.equal(localDeadline(outcome.clock), 600_000);
});

test("a lost Submit is sent again only while finishing, and not if it was refused", async () => {
  const { wait } = clock();
  let sent = 0;
  const again = async () => { sent += 1; if (sent < 3) throw error(); return "id"; };
  assert.equal(await sendUntilArrived(Promise.reject(error()), again, () => true, wait), "id");
  assert.equal(sent, 3);
  await assert.rejects(sendUntilArrived(Promise.reject(error()), again, () => false, wait));
  await assert.rejects(sendUntilArrived(Promise.reject(error(403)), again, () => true, wait));
  assert.equal(sent, 3);
});

function polling(answer: (asked: number, ids: string[]) => Promise<{ changed: boolean; submission?: ContestSubmitResponse }>, options = {}) {
  const time = clock();
  const seen: ContestSubmitResponse[] = [];
  let asked = 0;
  const promise = pollMarks({
    result: { ...RESULT, pendingSubmits: ["a", "b"], codingState: { q: { code: {}, lastLanguage: "python", status: "SUBMITTED" } } },
    get: (ids) => { asked += 1; return answer(asked, ids); },
    onUpdate: (r) => seen.push(r), isActive: () => true, isVisible: () => true, now: time.now, wait: time.wait, ...options,
  });
  return { promise, seen, time, asked: () => asked };
}

test("asks every 2 seconds for 30 seconds, then every 20", async () => {
  const { promise, time } = polling(async (asked) => (asked < 20 ? { changed: false } : { changed: true, submission: RESULT }));
  await promise;
  assert.deepEqual(time.waits, [...Array(15).fill(2_000), ...Array(5).fill(20_000)]);
});

test("asks only for what is still missing, and keeps the drafts", async () => {
  const asked: string[][] = [];
  const { promise, seen } = polling(async (n, ids) => {
    asked.push(ids);
    return { changed: true, submission: { ...RESULT, codingState: {}, pendingSubmits: n === 1 ? ["b"] : [] } };
  });
  await promise;
  assert.deepEqual(asked, [["a", "b"], ["b"]]);
  assert.ok(seen.every((r) => r.codingState?.q));
});

test("goes on after a bad connection, stops if the attempt was reset", async () => {
  const { promise, asked } = polling(async (n) => { throw error(n < 4 ? undefined : 404); });
  await promise;
  assert.equal(asked(), 4);
});

test("a page in the background does not ask", async () => {
  let checks = 0;
  const { promise, asked } = polling(async () => ({ changed: true, submission: RESULT }), { isVisible: () => ++checks > 5 });
  await promise;
  assert.equal(asked(), 1);
});

test("plain words for every status that is not a verdict", () => {
  assert.equal(contestItemLabel("CHECKING"), "Checking");
  assert.equal(contestItemLabel("MEMORY_LIMIT_EXCEEDED"), null);
});
