#!/usr/bin/env bash
# ==============================================================================
# Used by the pipeline (ci.yml): prints the switches for zap-api as A=true~B=false~...
# The values come from ci.yml. But if somebody changed a switch by hand since the last
# deploy, the live value stays, with a warning, until it and ci.yml say the same.
# PIPELINE_SWITCHES on zap-api remembers what the pipeline set last.
# ==============================================================================

set -euo pipefail

if [[ "${TEST_STORAGE_ENABLED:-}" == "true" && -z "${TEST_STORAGE_BUCKET:-}" ]]; then
  echo "::error::TEST_STORAGE_ENABLED is on in ci.yml, but TEST_STORAGE_BUCKET is empty." >&2
  exit 1
fi

gcloud run services describe "${API_SERVICE:-zap-api}" --project="${PROJECT_ID:-zap-platform-prod}" \
  --region="${REGION:-asia-south1}" --format=json | python3 -c '
import json, os, sys
env = json.load(sys.stdin)["spec"]["template"]["spec"]["containers"][0].get("env", [])
live = {e["name"]: e.get("value", "") for e in env}
last = dict(p.split(":") for p in live.get("PIPELINE_SWITCHES", "").split())
result, record = [], []
for name in ("JUDGE_V2_ENABLED", "JUDGE_V2_QA_ENABLED", "TEST_STORAGE_ENABLED"):
    value, now = os.environ[name], live.get(name, "false").lower()
    if value not in ("true", "false"):
        sys.exit(f"::error::{name} in ci.yml must be true or false, not {value!r}")
    before = last.get(name, now)
    if now not in (before, value):
        print(f"::warning::{name} was changed by hand to {now}, so it stays {now}. ci.yml says {value}. See docs/infrastructure/turn-judge-off.md", file=sys.stderr)
        value = now
    else:
        before = value
    result.append(f"{name}={value}")
    record.append(f"{name}:{before}")
print("~".join(result + ["PIPELINE_SWITCHES=" + " ".join(record)]))
'
