"""Breaks everything around the judge while it works, and checks that every submission still
ends in the right way.

Runs in the "faults" image; see README.md. In one container there are a MongoDB replica set
of three, several judges ("machines"), each with its own network, and a queue that behaves
like Cloud Tasks. What happened is read from the log of the database (oplog), and not from
what the judges say.

Arguments: steps | database | switch | soak [seconds], and any number of them.
JUDGE_LEASE_SECONDS sets the lease (60). SEED repeats the choices of a soak.
"""
import heapq
import http.client
import json
import logging
import os
import random
import signal
import subprocess
import sys
import threading
import time
from collections import Counter
from pathlib import Path

LEASE = int(os.environ.setdefault("JUDGE_LEASE_SECONDS", "60"))
SEED = int(os.environ.get("SEED", time.time_ns() % 10**6))
DB_IP, PORTS = "10.8.0.1", (27017, 27018, 27019)
URI = "mongodb://" + ",".join(f"{DB_IP}:{p}" for p in PORTS) + "/?replicaSet=rs&w=majority"
DB, WORK = "faults", Path("/work")
sys.path.insert(0, os.environ.get("ZAP_BE", "/be"))
os.environ.update(MONGODB_URI=URI, PRODUCTION_DATABASE_NAME=DB, QA_DATABASE_NAME=DB + "_qa", GCP_PROJECT_ID="", TASKS_EXECUTION_LEASE_SECONDS="5")

from pymongo import MongoClient  # noqa: E402
from pymongo.errors import OperationFailure, PyMongoError  # noqa: E402

logging.disable(logging.CRITICAL)
start = time.time()


def say(*words):
    print(f"[{time.time() - start:6.1f}]", *words, flush=True)


def sh(command):
    subprocess.run(command, shell=True, check=True, stdout=subprocess.DEVNULL)


def until(condition, limit, every=0.05):
    end = time.time() + limit
    while time.time() < end:
        try:
            if value := condition():
                return value
        except PyMongoError:
            pass
        time.sleep(every)
    return None


# ---------------------------------------------------------------- the database

class Database:
    def __init__(self):
        sh(f"ip addr add {DB_IP}/32 dev lo")
        self.nodes = {}
        for port in PORTS:
            (WORK / str(port)).mkdir(parents=True)
            self.start(port)
        first = MongoClient(DB_IP, PORTS[0], directConnection=True)
        until(lambda: first.admin.command("ping"), 20)
        first.admin.command("replSetInitiate", {"_id": "rs", "settings": {"electionTimeoutMillis": 3000}, "members": [
            {"_id": i, "host": f"{DB_IP}:{p}", "priority": 1} for i, p in enumerate(PORTS)]})
        self.client = MongoClient(URI, serverSelectionTimeoutMS=60_000)
        until(lambda: self.client.admin.command("hello")["isWritablePrimary"], 30)
        self.db = self.client[DB]

    def start(self, port):
        self.nodes[port] = subprocess.Popen(
            ["mongod", "--replSet", "rs", "--bind_ip", DB_IP, "--port", str(port), "--dbpath", str(WORK / str(port)), "--quiet",
             "--setParameter", "enableTestCommands=1", "--wiredTigerCacheSizeGB", "0.25", "--oplogSize", "900"], stdout=subprocess.DEVNULL)

    def primary(self):
        until(lambda: self.client.admin.command("ping"), 60)
        return until(lambda: self.client.primary, 60)[1]

    def signal(self, sig, ports=PORTS):
        for port in ports:
            self.nodes[port].send_signal(sig)

    def pause(self, seconds, ports=PORTS):
        self.signal(signal.SIGSTOP, ports)
        time.sleep(seconds)
        self.signal(signal.SIGCONT, ports)

    def crash(self, seconds, ports):
        self.signal(signal.SIGKILL, ports)
        time.sleep(seconds)
        for port in ports:
            self.nodes[port].wait()
            self.start(port)

    def step_down(self):
        try:
            self.client.admin.command("replSetStepDown", 5, force=True)
        except PyMongoError:
            pass

    def slow(self, commands, ms, mode="alwaysOn"):
        """The judges' commands wait this long before they are carried out. 0 ends it."""
        for port in PORTS:
            node = MongoClient(DB_IP, port, directConnection=True, serverSelectionTimeoutMS=5000)
            node.admin.command({"configureFailPoint": "failCommand", "mode": mode if ms else "off", **({"data": {
                "failCommands": commands, "blockConnection": True, "blockTimeMS": ms, "appName": "zap-judge"}} if ms else {})})
            node.close()


# ---------------------------------------------------------------- the machines

class Machine:
    """One judge in its own network. It judges one job at a time and comes back after a crash."""
    count = 0

    def __init__(self):
        Machine.count += 1
        n = self.n = Machine.count
        self.ip, self.busy, self.log = f"10.9.{n}.2", threading.Lock(), WORK / f"judge{n}.log"
        sh(f"ip netns add m{n} && ip link add v{n} type veth peer name e{n} netns m{n} && ip addr add 10.9.{n}.1/30 dev v{n} && ip link set v{n} up"
           f" && ip -n m{n} addr add {self.ip}/30 dev e{n} && ip -n m{n} link set e{n} up && ip -n m{n} link set lo up"
           f" && ip -n m{n} route add default via 10.9.{n}.1 && mkdir -p /var/lib/zap-judge")
        self.process = None
        self.start()

    def start(self):
        # Not "ip netns exec": that hides the control groups.
        with self.log.open("a") as log:
            self.process = subprocess.Popen(["nsenter", f"--net=/run/netns/m{self.n}", "unshare", "-m", "sh", "-c",
                                             "mount -t tmpfs none /var/lib/zap-judge && exec /judge/zap-judge"], stdout=log, stderr=log)
        if not until(self.healthy, 20):
            raise RuntimeError(f"machine {self.n} did not start: {self.log.read_text()[-1000:]}")

    def healthy(self):
        try:
            c = http.client.HTTPConnection(self.ip, 8080, timeout=1)
            c.request("GET", "/health")
            return c.getresponse().status == 200
        except OSError:
            return False

    def kill(self, sig=signal.SIGKILL):
        self.process.send_signal(sig)
        self.process.wait()
        self.start()

    def freeze(self, seconds):
        process = self.process
        process.send_signal(signal.SIGSTOP)
        time.sleep(seconds)
        process.send_signal(signal.SIGCONT)

    def cut(self, seconds, only_answers=False):
        """No packets to or from the database, without an error. Or they arrive, and only the answers are lost."""
        rules = [f"INPUT -s {DB_IP} -j DROP"] + ([] if only_answers else [f"OUTPUT -d {DB_IP} -j DROP"])
        for action in ("-A", "-D"):
            for rule in rules:
                sh(f"nsenter --net=/run/netns/m{self.n} iptables -w {action} {rule}")
            if action == "-A":
                time.sleep(seconds)

    def post(self, id, retry):
        c = http.client.HTTPConnection(self.ip, 8080, timeout=1800)
        try:
            c.request("POST", "/internal/tasks/execute", json.dumps({"submissionId": id, "environment": "production"}),
                      {"X-CloudTasks-TaskRetryCount": str(retry)})
            r = c.getresponse()
            return r.status, json.loads(r.read()).get("reason")
        except (OSError, http.client.HTTPException, ValueError):
            return 500, "no answer"
        finally:
            c.close()


# ---------------------------------------------------------------- the queue

class Queue:
    """Cloud Tasks: calls until the answer is 200, with growing waits. No free machine is a 429."""

    def __init__(self, machines, first, longest):
        self.machines, self.first, self.longest = machines, first, longest
        self.codes, self.open, self.lock, self.heap, self.number = Counter(), 0, threading.Lock(), [], 0
        self.history, self.closed = {}, False
        threading.Thread(target=self.run, daemon=True).start()

    def add(self, id, delay=0.0, retry=0, on=None):
        with self.lock:
            self.number += 1
            self.open += retry == 0
            heapq.heappush(self.heap, (time.time() + delay, self.number, id, retry, on))

    def run(self):
        while not self.closed:
            with self.lock:
                due = [heapq.heappop(self.heap) for _ in range(len(self.heap)) if self.heap and self.heap[0][0] <= time.time()]
            for _, _, id, retry, on in due:
                threading.Thread(target=self.call, args=(id, retry, on), daemon=True).start()
            time.sleep(0.01)

    def call(self, id, retry, on):
        for m in [on] if on and retry == 0 else random.sample(self.machines, len(self.machines)):
            if m.busy.acquire(blocking=False):
                try:
                    code, reason = m.post(id, retry)
                finally:
                    m.busy.release()
                break
        else:
            code, reason = 429, "no machine"
        with self.lock:
            self.codes[f"{code} {reason or 'judged'}"] += 1
            self.history.setdefault(id, []).append((round(time.time() - start, 1), code, reason))
            if code == 200:
                self.open -= 1
                return
        self.add(id, min(self.longest, self.first * 2**min(retry, 20)) * random.uniform(0.9, 1.1), retry + 1)

    def drain(self, limit):
        end = time.time() + limit
        while self.open and time.time() < end:
            time.sleep(0.1)
        return self.open


# ---------------------------------------------------------------- the submissions

SLOW_C = "#include <regex>\n#include <iostream>\nint main() { int n; std::cin >> n; std::regex r(\"a+\"); std::cout << n * 2; }\n"
PROGRAMS = {  # name: language, source, verdict
    "quick": ("python", "print(int(input()) * 2)", "ACCEPTED"),
    "wrong": ("python", "print(3)", "WRONG_ANSWER"),
    "crash": ("python", "print(int(input()) // 0)", "RUNTIME_ERROR"),
    "slow": ("python", "import time\ntime.sleep(1)\nprint(int(input()) * 2)", "ACCEPTED"),
    "compile": ("cpp", SLOW_C, "ACCEPTED"),
    "error": ("c", "int main( {", "COMPILE_ERROR"),
}


class World:
    def __init__(self, machines, first=0.5, longest=5):
        self.database = Database()
        self.db = self.database.db
        from app.questions.models import QuestionCreate
        question = QuestionCreate(slug="q", title="q", statement="", executionLimits={"timeMs": 10_000, "memoryMb": 256, "outputKb": 64}, testCases=[
            {"id": str(i), "visibility": "HIDDEN", "enabled": True, "input": str(i), "expectedOutput": str(2 * i)} for i in range(3)])
        self.db.questions.insert_one({**question.model_dump(mode="json"), "_id": "q", "id": "q"})
        self.machines = [Machine() for _ in range(machines)]
        self.queue = Queue(self.machines, first, longest)
        self.sent, self.cancelled, self.no_limit = {}, set(), set()
        self.failures = []

    def fail(self, text):
        self.failures.append(text)
        say("   PROBLEM", text)

    def submit(self, id, kind, user=None, contest=None, on=None, times=1):
        language, source, verdict = PROGRAMS[kind]
        doc = {"_id": id, "id": id, "userId": user or "u-" + id, "contestId": contest, "questionId": "q", "language": language, "mode": "SUBMIT",
               "sourceCode": source, "status": "QUEUED", "verdict": None, "startedAt": None, "errorMessage": None,
               "createdAt": time.strftime("%Y-%m-%dT%H:%M:%S.000000+00:00", time.gmtime())}
        self.sent[id] = {"verdict": verdict, "user": doc["userId"], "contest": contest, "kind": kind}
        while True:
            try:
                self.db.submissions.insert_one(doc)
                break
            except PyMongoError as e:
                if getattr(e, "code", 0) == 11000:
                    break
                time.sleep(0.5)
        for _ in range(times):
            self.queue.add(id, on=on if times == 1 else None)

    def cancel(self, id):
        """The same as the cancel button."""
        from app.submissions.models import SubmissionStatus, SubmissionVerdict
        from app.submissions.service import SubmissionService
        service = SubmissionService(self.db, object())
        try:
            if service.get_submission(id).status not in (SubmissionStatus.COMPLETED, SubmissionStatus.FAILED):
                self.cancelled.add(id)
                service.update_submission_status(id, SubmissionStatus.COMPLETED, SubmissionVerdict.CANCELLED)
        except PyMongoError:
            pass

    def state(self, id):
        return self.db.submissions.find_one({"_id": id}, {"testResults": 0, "sourceCode": 0}) or {}

    def check(self, what, limit):
        """Waits for the queue and compares what happened with what must have happened."""
        left = self.queue.drain(limit)
        self.database.primary()
        problems = [f"{left} tasks are still open"] if left else []
        ended, claims, late, late_cancel = Counter(), Counter(), set(), set()
        holder = {}
        for entry in self.database.client.local["oplog.rs"].find({"ns": DB + ".submissions", "op": "u"}).sort("$natural", 1):
            id, diff = entry["o2"]["_id"], entry["o"].get("diff", {})
            new = {**diff.get("i", {}), **diff.get("u", {})}
            inner = diff.get("sjudge", {})
            by = new.get("judge", {}).get("by") or inner.get("u", {}).get("by")
            if ended[id] and "status" not in new and new.get("verdict") == "CANCELLED" and id in self.cancelled:
                late_cancel.add(id)  # the API looks and then writes, so it can replace a result that came in between
            elif ended[id] and "status" not in new:
                late.add(id)
            if by and by != holder.get(id):
                claims[id] += 1
                holder[id] = by
            if new.get("status") in ("COMPLETED", "FAILED"):
                ended[id] += 1
        statuses, tries = Counter(), Counter()
        for id, sent in self.sent.items():
            d, verdict = self.state(id), sent["verdict"]
            count, used = d.get("judge", {}).get("tries", 0), d.get("status") == "FAILED"
            statuses[f"{d.get('status')} {d.get('verdict')}"] += 1
            tries[count] += 1

            def wrong(text):
                problems.append(f"{id} ({sent['kind']}): {text}; {d.get('status')} {d.get('verdict')} {d.get('judge')} claims {claims[id]}, calls {self.queue.history.get(id)}")
            if d.get("status") not in ("COMPLETED", "FAILED"):
                wrong("not finished")
                continue
            if ended[id] != 1:
                wrong(f"ended {ended[id]} times")
            if id in late:
                wrong("changed after the end")
            if used and (count < 4 or d["errorMessage"] != "System error, please submit again."):
                wrong("failed before three tries")
            if count > 3 and not used and d["verdict"] != "CANCELLED":
                wrong("the code ran after three failed tries")
            if not used and d["verdict"] != verdict and not (d["verdict"] == "CANCELLED" and id in self.cancelled):
                wrong(f"should be {verdict}")
            if used and id not in self.no_limit:
                wrong("failed")
            if d["verdict"] not in ("CANCELLED", "COMPILE_ERROR") and not used and len(d.get("testResults", [None] * 3)) != 3:
                wrong("not all tests")
        students = Counter(s["user"] for id, s in self.sent.items() if not s["contest"] and id not in self.cancelled)
        maybe = Counter(s["user"] for id, s in self.sent.items() if id in self.cancelled and not s["contest"])
        for id in late_cancel & self.sent.keys():  # ZAP-BE then counts it again
            maybe[self.sent[id]["user"]] += not self.sent[id]["contest"]
        for user in {s["user"] for s in self.sent.values()}:
            record = self.db.user_activities.find_one({"_id": user}) or {}
            counted = record.get("problems", {}).get("q", {}).get("attemptsCount", 0)
            if not students[user] <= counted <= students[user] + maybe[user]:
                problems.append(f"{user}: counted {counted}, sent {students[user]} and {maybe[user]} cancelled: {[i for i, s in self.sent.items() if s['user'] == user]}")
        say(f"{what}: {len(self.sent)} submissions, {len(problems)} problems; {dict(statuses)}; tries {dict(sorted(tries.items()))}; claims {sum(claims[id] for id in self.sent)}")
        if late_cancel & self.sent.keys():
            say("   results replaced by the cancel button, a fault of ZAP-BE:", len(late_cancel & self.sent.keys()))
        say("   answers:", dict(self.queue.codes.most_common()))
        for p in problems[:12]:
            say("   PROBLEM", p)
        self.failures += problems
        self.queue.codes.clear()
        self.sent, self.cancelled = {}, set()


# ---------------------------------------------------------------- the groups

# step: program, commands that are slowed down, how to see that the step was reached
STEPS = {
    "claim": ("quick", ["findAndModify"], lambda d, age: d.get("status") == "QUEUED" and age > 0.8),
    "question": ("quick", ["aggregate"], lambda d, age: d.get("status") == "RUNNING"),
    "compile": ("compile", [], lambda d, age: d.get("status") == "RUNNING"),
    "tests": ("slow", [], lambda d, age: d.get("status") == "RUNNING" and age > 1.6),
    "save": ("quick", ["update"], lambda d, age: d.get("status") == "RUNNING" and age > 1.5),
    "activity": ("quick", ["find"], lambda d, age: d.get("status") == "COMPLETED"),
}


def steps(world):
    """Every fault of one machine, at every step."""
    faults = {
        "kill": lambda m, id: m.kill(),
        "stop": lambda m, id: m.kill(signal.SIGTERM),
        "cancel": lambda m, id: world.cancel(id),
        "delete": lambda m, id: world.db.submissions.delete_one({"_id": id}),
        "again": lambda m, id: [world.queue.add(id) for _ in range(3)],
        "cut": lambda m, id: m.cut(4),
        "answers": lambda m, id: m.cut(20, only_answers=True),
        "freeze": lambda m, id: m.freeze(LEASE + 3),
        "always": lambda m, id: poison(world, id, m),
    }
    for step, (kind, slowed, reached) in STEPS.items():
        if slowed:
            world.database.slow(slowed, 2500)
        threads, deleted = [], []
        missed = []

        def one(fault, act, machine):
            id = f"{step}-{fault}"
            if fault == "always":
                world.no_limit.add(id)
            world.submit(id, kind, on=machine)
            begin = time.time()
            if until(lambda: reached(world.state(id), time.time() - begin), 10, 0.02) is None:
                missed.append(id)
            act(machine, id)
            if fault == "delete":
                deleted.append(id)
        for (fault, act), machine in zip(faults.items(), world.machines):
            threads.append(threading.Thread(target=one, args=(fault, act, machine)))
            threads[-1].start()
        time.sleep(4)
        world.database.slow([], 0)
        for t in threads:
            t.join()
        if missed:
            world.fail(f"step not reached: {missed}")
        for id in deleted:
            if world.queue.drain(LEASE * 6) == 0 and world.state(id):
                world.fail(f"{id} came back")
            world.sent.pop(id)
        world.check(f"faults at step {step}", LEASE * 6 + 60)


def poison(world, id, machine):
    """Every machine that starts to judge this one dies, as if the judge ran out of memory."""
    last = None
    machine.kill()
    end = time.time() + LEASE * 6 + 60
    while time.time() < end:
        d = world.state(id)
        if d.get("status") in ("COMPLETED", "FAILED"):
            return
        by = d.get("judge", {}).get("by")
        if d.get("status") == "RUNNING" and by != last and d["judge"]["tries"] <= 3:
            last = by
            for m in world.machines:
                if m.log.exists() and current(m) == id:
                    m.kill()
        time.sleep(0.02)


jobs = {}


def current(machine):
    return jobs.get(machine.n)


def database(world):
    """The database fails while many submissions are each at another step."""
    d = world.database
    faults = {
        "paused for 3 s": lambda: d.pause(3),
        "new primary": d.step_down,
        "primary crashes, back after 5 s": lambda: d.crash(5, [d.primary()]),
        "primary hangs for 12 s": lambda: d.pause(12, [d.primary()]),
        "paused for 25 s": lambda: d.pause(25),
        "all crash, back after 15 s": lambda: d.crash(15, PORTS),
        f"all down for {LEASE + 15} s, longer than the lease": lambda: d.crash(LEASE + 15, PORTS),
    }
    kinds = ["quick", "slow", "compile", "wrong"]
    for n, (name, fault) in enumerate(faults.items()):
        d.slow(["findAndModify", "aggregate", "update", "find"], 700)
        for i in range(len(world.machines)):
            world.submit(f"db{n}-{i}", kinds[i % 4], on=world.machines[i])
            time.sleep(0.45)
        found = Counter()
        for id in world.sent:
            s = world.state(id)
            counted = world.db.user_activities.count_documents({"_id": world.sent[id]["user"]})
            found[s["status"] if s["status"] != "COMPLETED" else "COMPLETED, counted" if counted else "COMPLETED, not counted"] += 1
        fault()
        if "crash" not in name and "down" not in name:
            d.primary()
            d.slow([], 0)  # a crash ends it by itself, but only for the nodes that crashed
        else:
            d.primary()
            time.sleep(2)
            d.slow([], 0)
        world.check(f"{name}, at {dict(found)}", LEASE * 4 + 60)


def switch(world):
    """The first executor and this judge at the same database."""
    from fastapi import HTTPException, Request
    from executor.tasks import handler

    def old(id):
        try:
            return 200, handler.execute_task(Request({"type": "http", "headers": []}), handler.TaskPayload(submissionId=id))
        except HTTPException as e:
            return e.status_code, {}
    m = world.machines[0]
    # Ours is alive for longer than the lease of the first executor (5 s here): that must not take it.
    PROGRAMS["long"] = ("python", "import time\ntime.sleep(4)\nprint(int(input()) * 2)", "ACCEPTED")
    world.submit("alive", "long", on=m)
    time.sleep(8)
    code, _ = old("alive")
    if code != 503:
        world.fail(f"the first executor answered {code} for a submission in work")
    world.check("renewed for the first executor", 60)
    # Our machine freezes. The first executor takes over, and ours must not touch its result.
    world.submit("frozen", "slow", on=m)
    until(lambda: world.state("frozen")["status"] == "RUNNING", 10)
    time.sleep(0.3)
    by = world.state("frozen")["judge"]["by"]
    m.process.send_signal(signal.SIGSTOP)
    time.sleep(6 + LEASE / 12)
    code, answer = old("frozen")
    done = world.state("frozen")
    m.process.send_signal(signal.SIGCONT)
    world.check("taken over by the first executor", 60)
    if code != 200 or answer.get("verdict") != "ACCEPTED" or done["judge"]["by"] != by or world.state("frozen") != done:
        world.fail(f"taking over: {code} {answer} {done}")
    # The cancel button looked before our result came, and writes after it.
    from app.submissions.models import SubmissionStatus, SubmissionVerdict
    from app.submissions.service import SubmissionService
    service = SubmissionService(world.db, object())
    world.submit("cancelled", "quick")
    world.queue.drain(30)
    world.cancelled.add("cancelled")
    service.update_submission_status("cancelled", SubmissionStatus.COMPLETED, SubmissionVerdict.CANCELLED)
    world.check("cancelled at the same moment", 60)
    # The first executor gave one back after an error; ours takes it.
    world.submit("given", "quick", times=0)
    service.claim_submission("given")
    service.requeue_submission("given", "trouble")
    world.queue.add("given")
    world.check("given back by the first executor", 60)


def soak(world, seconds):
    """Random faults, several at a time, while submissions keep coming."""
    rng, d, m = random.Random(SEED), world.database, world.machines
    say(f"soak for {seconds} s with seed {SEED}")
    end, faults, threads = time.time() + seconds, Counter(), []

    def machine_fault(machine):
        name, f = rng.choice([
            ("kill", machine.kill), ("kill", machine.kill), ("stop", lambda: machine.kill(signal.SIGTERM)),
            ("cut", lambda: machine.cut(rng.uniform(1, 20))), ("answers lost", lambda: machine.cut(rng.uniform(1, 20), True)),
            ("freeze", lambda: machine.freeze(rng.uniform(0.5, 1.5 * min(LEASE, 25))))])
        faults[name] += 1
        try:
            f()
        finally:
            machine.fault.release()

    def machine_faults(rng):
        while time.time() < end:
            time.sleep(rng.uniform(0.3, 1.5))
            machine = rng.choice(m)
            if machine.fault.acquire(blocking=False):
                threads.append(threading.Thread(target=machine_fault, args=(machine,)))
                threads[-1].start()

    def database_faults(rng):
        while time.time() < end:
            time.sleep(rng.uniform(5, 15))
            name, f = rng.choice([
                ("new primary", d.step_down), ("one paused", lambda: d.pause(rng.uniform(1, 12), [rng.choice(PORTS)])),
                ("all paused", lambda: d.pause(rng.uniform(1, 12))), ("one crash", lambda: d.crash(rng.uniform(1, 10), [rng.choice(PORTS)])),
                ("all crash", lambda: d.crash(rng.uniform(3, 1.5 * min(LEASE, 25)), PORTS))])
            faults["database: " + name] += 1
            f()

    for machine in m:
        machine.fault = threading.Lock()
    for f in (machine_faults, database_faults):
        t = threading.Thread(target=f, args=(random.Random(rng.random()),))
        t.start()
        threads.append(t)
    kinds, n = ["quick", "quick", "slow", "wrong", "compile", "crash", "error"], 0
    while time.time() < end:
        id = f"soak-{n}"
        world.no_limit.add(id)  # with so many faults, three tries can all fail
        world.submit(id, rng.choice(kinds), user=f"student{n // 5}", contest="c" if n % 5 == 0 else None, times=rng.choice([1, 1, 1, 1, 2, 3]))
        if rng.random() < 0.1:
            threads.append(threading.Timer(rng.uniform(0, 4), world.cancel, (id,)))
            threads[-1].start()
        n += 1
        time.sleep(rng.expovariate(len(m) / 5))
    for t in threads:  # it may still grow
        t.join()
    say("faults:", dict(faults.most_common()))
    world.check("soak", LEASE * 8 + 180)


def main():
    global SEED
    random.seed(SEED)
    words = sys.argv[1:] or ["steps", "database", "switch", "soak"]
    world = World(machines=9 if "steps" in words else 8)
    post = Machine.post

    def remembering(machine, id, retry):
        jobs[machine.n] = id
        try:
            return post(machine, id, retry)
        finally:
            jobs.pop(machine.n, None)
    Machine.post = remembering
    say(f"ready: {len(world.machines)} machines, lease {LEASE} s")
    while words:
        word = words.pop(0)
        if word == "soak":
            soak(world, int(words.pop(0)) if words and words[0].isdigit() else 120)
        else:
            {"steps": steps, "database": database, "switch": switch}[word](world)
    lines = Counter()
    for m in world.machines:
        for line in m.log.read_text().splitlines():
            try:
                line = json.loads(line)
                lines[line["message"]] += 1
                if line["message"] == "submission" and not (line["submissionId"] and "retry" in line and line["status"]):
                    world.fail(f"log line {line}")
            except ValueError:
                world.fail(f"not a log line: {line[:300]}")
    say("log lines:", dict(lines))
    say("FAILED" if world.failures else "ALL AS EXPECTED", len(world.failures))
    os._exit(bool(world.failures))


main()
