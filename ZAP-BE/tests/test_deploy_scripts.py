"""The scripts of the pipeline in infra/scripts, with a pretended gcloud and docker."""
import json
import os
import subprocess
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parents[2] / "infra" / "scripts"
SWITCHES = ("JUDGE_V2_ENABLED", "JUDGE_V2_QA_ENABLED", "TEST_STORAGE_ENABLED")

# Keeps the services in a file and writes down every call. BROKEN names a service that never becomes ready.
FAKE = """#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
here, args = Path(__file__).parent, sys.argv[1:]
state = json.loads((here / "state.json").read_text())
with open(here / "calls", "a") as calls: print(Path(__file__).name, *args, file=calls)
if Path(__file__).name == "docker": sys.exit(args[:3] == ["buildx", "imagetools", "inspect"])
if args[:3] == ["run", "services", "list"]: print("\\n".join(state))
if args[:3] == ["run", "services", "describe"]: print(json.dumps(state[args[3]]))
if args[:3] == ["run", "services", "update"]:
    s = state[args[3]]
    s["spec"]["template"]["spec"]["containers"][0]["image"] = next(a[8:] for a in args if a.startswith("--image="))
    s["status"]["latestCreatedRevisionName"] = "new"
    broken = args[3] == os.environ.get("BROKEN")
    if not broken: s["status"].update(latestReadyRevisionName="new", traffic=[{"revisionName": "new", "percent": 100}])
    (here / "state.json").write_text(json.dumps(state))
    sys.exit(broken)
"""


def service(image="old", **env):
    return {"spec": {"template": {"spec": {"containers": [{"image": image, "env": [{"name": k, "value": v} for k, v in env.items()]}]}}},
            "status": {"conditions": [{"type": "Ready", "status": "True"}], "latestReadyRevisionName": "r1", "latestCreatedRevisionName": "r1",
                       "traffic": [{"revisionName": "r1", "percent": 100}]}}


@pytest.fixture
def run(tmp_path):
    def run(script, services, **env):
        for name in ("gcloud", "docker"):
            (tmp_path / name).write_text(FAKE)
            (tmp_path / name).chmod(0o755)
        (tmp_path / "state.json").write_text(json.dumps(services))
        (tmp_path / "calls").write_text("")
        off = dict.fromkeys(SWITCHES, "false")
        done = subprocess.run([SCRIPTS / script], capture_output=True, text=True,
                              env={**off, "PATH": f"{tmp_path}:{os.environ['PATH']}", "HOME": str(tmp_path), **env})
        done.calls = (tmp_path / "calls").read_text()
        return done
    return run


def image(part="judge"):
    version = subprocess.run([SCRIPTS / f"{part}-version.sh"], capture_output=True, text=True, check=True).stdout.strip()
    return f"asia-south1-docker.pkg.dev/zap-platform-prod/zap-images/zap-{part}:{version}"


def both(image):
    return {"zap-api": service(), "zap-judge": service(image), "zap-judge-play": service(image)}


def test_judge_not_created_yet(run):
    done = run("deploy-judge.sh", {"zap-api": service()}, JUDGE_TESTED="true")
    assert done.returncode == 0 and f"create-judge.sh {image()}" in done.stdout
    assert "--push" in done.calls and "update" not in done.calls
    done = run("deploy-judge.sh", {"zap-api": service()}, JUDGE_TESTED="true", JUDGE_V2_QA_ENABLED="true")
    assert done.returncode == 1 and "--push" not in done.calls


def test_judge_deploys_a_new_version_only(run):
    done = run("deploy-judge.sh", both("old"), JUDGE_TESTED="true")
    assert done.returncode == 0, done
    assert done.calls.count("run services update") == 2 and done.calls.count(f"--image={image()}") == 2
    done = run("deploy-judge.sh", both(image()))
    assert done.returncode == 0 and "update" not in done.calls and "docker" not in done.calls


def test_judge_stops_the_pipeline(run):
    done = run("deploy-judge.sh", both("old"), JUDGE_TESTED="false")
    assert done.returncode == 1 and "update" not in done.calls
    done = run("deploy-judge.sh", both("old"), JUDGE_TESTED="true", BROKEN="zap-judge")
    assert done.returncode == 1 and "zap-judge-play --project" not in done.calls.split("run services update")[1]


def test_quiz_not_created_yet(run):
    done = run("deploy-quiz.sh", {"zap-api": service()}, QUIZ_TESTED="true")
    assert done.returncode == 0 and f"create-quiz.sh {image('quiz')}" in done.stdout
    assert "--push" in done.calls and "update" not in done.calls
    done = run("deploy-quiz.sh", {"zap-api": service()}, QUIZ_TESTED="false")
    assert done.returncode == 0 and "--push" not in done.calls


def test_quiz_deploys_a_new_version_only(run):
    done = run("deploy-quiz.sh", {"zap-quiz": service()}, QUIZ_TESTED="true")
    assert done.returncode == 0, done
    assert done.calls.count("run services update zap-quiz") == 1 and f"--image={image('quiz')}" in done.calls
    done = run("deploy-quiz.sh", {"zap-quiz": service(image("quiz"))})
    assert done.returncode == 0 and "update" not in done.calls and "docker" not in done.calls


def test_quiz_says_when_it_was_not_deployed(run):
    done = run("deploy-quiz.sh", {"zap-quiz": service()}, QUIZ_TESTED="false")
    assert done.returncode == 1 and "update" not in done.calls
    assert run("deploy-quiz.sh", {"zap-quiz": service()}, QUIZ_TESTED="true", BROKEN="zap-quiz").returncode == 1


@pytest.mark.parametrize("last, live, file, expected, warns", [
    (None, None, "false", "false", False),   # the first deploy
    ("false", "false", "true", "true", False),  # turned on in ci.yml
    ("true", "true", "false", "false", False),  # turned off in ci.yml
    ("true", "false", "true", "false", True),  # turned off by hand: stays off
    ("true", "false", "false", "false", False),  # and then in ci.yml
    ("false", "true", "false", "true", True),  # turned on by hand
])
def test_switches(run, last, live, file, expected, warns):
    env = {}
    if last:
        env = {"PIPELINE_SWITCHES": f"JUDGE_V2_ENABLED:{last}", "JUDGE_V2_ENABLED": live}
    done = run("api-switches.sh", {"zap-api": service(**env)}, JUDGE_V2_ENABLED=file)
    assert done.returncode == 0, done.stderr
    remembered = last if warns else file
    assert done.stdout.strip() == (
        f"JUDGE_V2_ENABLED={expected}~JUDGE_V2_QA_ENABLED=false~TEST_STORAGE_ENABLED=false"
        f"~PIPELINE_SWITCHES=JUDGE_V2_ENABLED:{remembered} JUDGE_V2_QA_ENABLED:false TEST_STORAGE_ENABLED:false")
    assert ("::warning::" in done.stderr) == warns


def test_storage_switch_needs_a_bucket(run):
    assert run("api-switches.sh", {"zap-api": service()}, TEST_STORAGE_ENABLED="true").returncode == 1
    assert run("api-switches.sh", {"zap-api": service()}, TEST_STORAGE_ENABLED="true", TEST_STORAGE_BUCKET="b").returncode == 0
