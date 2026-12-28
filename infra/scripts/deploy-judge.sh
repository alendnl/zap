#!/usr/bin/env bash
# ==============================================================================
# Used by the pipeline (ci.yml): puts this commit's judge on zap-judge and zap-judge-play.
# It changes only their image. create-judge.sh sets the rest, switch-scaling.sh the limits.
#   Both live already       nothing to do
#   Not created yet         only builds the image that create-judge.sh needs
#   A new version fails     Cloud Run keeps the old one serving, and this script fails,
#                           so the pipeline does not deploy the API
# JUDGE_TESTED=true says that the tests of the judge passed in this run.
# ==============================================================================

set -euo pipefail

PROJECT_ID="${PROJECT_ID:-zap-platform-prod}"
REGION="${REGION:-asia-south1}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/${AR_REPOSITORY:-zap-images}/zap-judge:$("$SCRIPT_DIR/judge-version.sh")"
SERVICES="zap-judge zap-judge-play"

# Whether a service runs $IMAGE, for all requests. The judge opens its port only after its
# sandbox passed a test, so "Ready" also means healthy. No request is sent to it.
is_live() {
  gcloud run services describe "$1" --project="$PROJECT_ID" --region="$REGION" --format=json | python3 -c '
import json, sys
d = json.load(sys.stdin)
s = d["status"]
image = d["spec"]["template"]["spec"]["containers"][0]["image"]
ready = any(c["type"] == "Ready" and c["status"] == "True" for c in s.get("conditions", []))
revision = s.get("latestReadyRevisionName")
percent = sum(t.get("percent") or 0 for t in s.get("traffic", []) if t.get("revisionName") == revision)
print(f"{sys.argv[1]}: ready={ready}, revision={revision}, requests={percent}%, image={image}")
sys.exit(not (image == sys.argv[2] and ready and revision == s.get("latestCreatedRevisionName") and percent == 100))
' "$1" "$IMAGE"
}

build() {
  if [[ "${JUDGE_TESTED:-}" != "true" ]]; then
    echo "::error::The judge of this commit is not live, and its tests did not run this time. Start the workflow by hand on main with the target 'all'."
    exit 1
  fi
  if docker buildx imagetools inspect "$IMAGE" >/dev/null 2>&1; then
    echo "The image exists: $IMAGE"
    return
  fi
  docker buildx build --platform linux/amd64 --target judge \
    --cache-from=type=gha,scope=zap-judge-suite --cache-from=type=gha,scope=zap-judge \
    --cache-to=type=gha,mode=min,scope=zap-judge \
    -t "$IMAGE" --push "$SCRIPT_DIR/../../ZAP-JUDGE"
}

existing="$(gcloud run services list --project="$PROJECT_ID" --region="$REGION" --format='value(metadata.name)')"
for service in $SERVICES; do
  if ! grep -qx "$service" <<<"$existing"; then
    if [[ "${JUDGE_V2_ENABLED:-}" == "true" || "${JUDGE_V2_QA_ENABLED:-}" == "true" ]]; then
      echo "::error::$service does not exist, but a switch of the new judge is on in ci.yml. Nothing was deployed."
      exit 1
    fi
    if [[ "${JUDGE_TESTED:-}" == "true" ]]; then build; fi
    echo "::warning::$service does not exist yet, so the judge was not deployed. To create it: infra/scripts/create-judge.sh $IMAGE"
    exit 0
  fi
done

old=""
for service in $SERVICES; do
  is_live "$service" || old="$old $service"
done
if [[ -z "$old" ]]; then
  echo "This version of the judge is live already."
  exit 0
fi

build
for service in $old; do
  echo "Deploying $service..."
  gcloud run services update "$service" --project="$PROJECT_ID" --region="$REGION" --image="$IMAGE" --quiet
  is_live "$service" || {
    echo "::error::$service does not serve the new version. If its requests were sent to an older one by hand, see docs/infrastructure/turn-judge-off.md."
    exit 1
  }
done
