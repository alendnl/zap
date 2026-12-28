#!/usr/bin/env bash
# ==============================================================================
# Used by the pipeline (ci.yml): puts this commit's live quiz on zap-quiz.
# It changes only its image. create-quiz.sh sets the rest.
#   Live already            nothing to do
#   Not created yet         only builds the image that create-quiz.sh needs
#   The new version fails   Cloud Run keeps the old one serving, and this script fails
# A running quiz survives this: its data is in Redis, and the pages connect again.
# QUIZ_TESTED=true says that the tests of the quiz passed in this run.
# ==============================================================================

set -euo pipefail

PROJECT_ID="${PROJECT_ID:-zap-platform-prod}"
REGION="${REGION:-asia-south1}"
SERVICE="zap-quiz"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/${AR_REPOSITORY:-zap-images}/zap-quiz:$("$SCRIPT_DIR/quiz-version.sh")"

# Whether the service runs $IMAGE, for all requests. It opens its port only after it has
# reached Redis and MongoDB, so "Ready" also means healthy.
is_live() {
  gcloud run services describe "$SERVICE" --project="$PROJECT_ID" --region="$REGION" --format=json | python3 -c '
import json, sys
d = json.load(sys.stdin)
s = d["status"]
image = d["spec"]["template"]["spec"]["containers"][0]["image"]
ready = any(c["type"] == "Ready" and c["status"] == "True" for c in s.get("conditions", []))
revision = s.get("latestReadyRevisionName")
percent = sum(t.get("percent") or 0 for t in s.get("traffic", []) if t.get("revisionName") == revision)
print(f"zap-quiz: ready={ready}, revision={revision}, requests={percent}%, image={image}")
sys.exit(not (image == sys.argv[1] and ready and revision == s.get("latestCreatedRevisionName") and percent == 100))
' "$IMAGE"
}

build() {
  if docker buildx imagetools inspect "$IMAGE" >/dev/null 2>&1; then
    echo "The image exists: $IMAGE"
    return
  fi
  docker buildx build --platform linux/amd64 \
    --cache-from=type=gha,scope=zap-quiz --cache-to=type=gha,mode=max,scope=zap-quiz \
    -t "$IMAGE" --push "$SCRIPT_DIR/../../ZAP-QUIZ"
}

existing="$(gcloud run services list --project="$PROJECT_ID" --region="$REGION" --format='value(metadata.name)')"
if ! grep -qx "$SERVICE" <<<"$existing"; then
  if [[ "${QUIZ_TESTED:-}" == "true" ]]; then build; fi
  echo "::warning::$SERVICE does not exist yet, so the live quiz was not deployed. To create it: infra/scripts/create-quiz.sh $IMAGE"
  exit 0
fi

if is_live; then
  echo "This version of the live quiz is live already."
  exit 0
fi
if [[ "${QUIZ_TESTED:-}" != "true" ]]; then
  echo "::error::The live quiz of this commit is not live, and its tests did not run this time. Start the workflow by hand on main with the target 'quiz'."
  exit 1
fi

build
echo "Deploying $SERVICE..."
gcloud run services update "$SERVICE" --project="$PROJECT_ID" --region="$REGION" --image="$IMAGE" --quiet
is_live || {
  echo "::error::$SERVICE does not serve the new version. Cloud Run keeps the one before."
  exit 1
}
