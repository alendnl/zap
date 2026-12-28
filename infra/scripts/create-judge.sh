#!/usr/bin/env bash
# ==============================================================================
# Creates everything the new judge (ZAP-JUDGE) needs: the queue zap-judge, the private
# services zap-judge and zap-judge-play, their accounts and the permissions.
# It can run again: what exists is updated. It does not turn the switch on, and it
# changes nothing of zap-api, zap-executor or the queue zap-submissions.
# Usage:
#   ./infra/scripts/create-judge.sh <image of ZAP-JUDGE in Artifact Registry>
#   TEST_STORAGE_BUCKET=<bucket> ./infra/scripts/create-judge.sh <image>
# The pipeline builds the image and prints this command with it. Later versions of the judge
# are deployed by the pipeline (deploy-judge.sh).
# ==============================================================================

set -euo pipefail

IMAGE="${1:-}"
if [[ -z "$IMAGE" ]]; then
  echo "Usage: [TEST_STORAGE_BUCKET=<bucket>] $0 <image>"
  exit 1
fi

# The numbers of machines and jobs, the same in both profiles
source "$(dirname "${BASH_SOURCE[0]}")/../profiles/normal.env"

PROJECT_ID="${GCP_PROJECT_ID:-zap-platform-prod}"
PROJECT_NUMBER="${GCP_PROJECT_NUMBER:-394729648143}"
REGION="${GCP_LOCATION:-asia-south1}"
QUEUE="zap-judge"
JUDGE_SERVICE="zap-judge"
PLAY_SERVICE="zap-judge-play"
MONGODB_SECRET="zap-mongodb-uri"
TEST_STORAGE_BUCKET="${TEST_STORAGE_BUCKET:-}"

ACCOUNTS="${PROJECT_ID}.iam.gserviceaccount.com"
TASK_CALLER_SA="zap-tasks-invoker@${ACCOUNTS}"
API_RUNTIME_SA="zap-api-runtime@${ACCOUNTS}"
JUDGE_RUNTIME_SA="zap-judge-runtime@${ACCOUNTS}"
# Its own account without any permission: the plain compiler needs no database.
PLAY_RUNTIME_SA="zap-judge-play-runtime@${ACCOUNTS}"
DEPLOYER_SA="zap-github-deployer@${ACCOUNTS}"

# The address is also the audience of the token, so the API must use exactly this text.
JUDGE_URL="https://${JUDGE_SERVICE}-${PROJECT_NUMBER}.${REGION}.run.app"
PLAY_URL="https://${PLAY_SERVICE}-${PROJECT_NUMBER}.${REGION}.run.app"

echo "================================================================================"
echo "Creating the new judge"
echo "Project: $PROJECT_ID | Region: $REGION | Image: $IMAGE"
echo "================================================================================"

# 1. Accounts
for name in zap-judge-runtime zap-judge-play-runtime; do
  if ! gcloud iam service-accounts describe "${name}@${ACCOUNTS}" --project="$PROJECT_ID" >/dev/null 2>&1; then
    echo "Creating service account: $name..."
    gcloud iam service-accounts create "$name" --project="$PROJECT_ID" --quiet
  fi
done
echo "Allowing the pipeline to deploy services that run as these accounts..."
for runtime in "$JUDGE_RUNTIME_SA" "$PLAY_RUNTIME_SA"; do
  gcloud iam service-accounts add-iam-policy-binding "$runtime" \
    --project="$PROJECT_ID" \
    --member="serviceAccount:${DEPLOYER_SA}" \
    --role=roles/iam.serviceAccountUser --quiet
done
echo "Allowing the judge to read the database address..."
gcloud secrets add-iam-policy-binding "$MONGODB_SECRET" \
  --project="$PROJECT_ID" \
  --member="serviceAccount:${JUDGE_RUNTIME_SA}" \
  --role=roles/secretmanager.secretAccessor --quiet
JUDGE_ENV="GCP_PROJECT_ID=${PROJECT_ID},TASKS_OIDC_AUDIENCE=${JUDGE_URL},TASKS_SERVICE_ACCOUNT=${TASK_CALLER_SA},PRODUCTION_DATABASE_NAME=zap_platform_prod,QA_DATABASE_NAME=zap_platform_lower"
if [[ -n "$TEST_STORAGE_BUCKET" ]]; then
  echo "Allowing the judge to read the big tests..."
  gcloud storage buckets add-iam-policy-binding "gs://${TEST_STORAGE_BUCKET}" \
    --project="$PROJECT_ID" \
    --member="serviceAccount:${JUDGE_RUNTIME_SA}" \
    --role=roles/storage.objectViewer --quiet
  JUDGE_ENV="${JUDGE_ENV},TEST_STORAGE_BUCKET=${TEST_STORAGE_BUCKET}"
else
  echo "Note: TEST_STORAGE_BUCKET is not given, so the judge cannot read big tests from file storage."
fi

# 2. Services
echo "Deploying Cloud Run service: $JUDGE_SERVICE..."
gcloud run deploy "$JUDGE_SERVICE" \
  --project="$PROJECT_ID" --region="$REGION" --image="$IMAGE" \
  --no-allow-unauthenticated --service-account="$JUDGE_RUNTIME_SA" \
  --execution-environment=gen2 --cpu=1 --memory=2Gi --concurrency=1 \
  --min="$JUDGE_MIN_INSTANCES" --max="$JUDGE_MAX_INSTANCES" \
  --min-instances="$JUDGE_MIN_INSTANCES" --max-instances="$JUDGE_MAX_INSTANCES" --timeout=1800 \
  --update-secrets="MONGODB_URI=${MONGODB_SECRET}:latest" \
  --update-env-vars="$JUDGE_ENV" \
  --quiet

echo "Deploying Cloud Run service: $PLAY_SERVICE..."
gcloud run deploy "$PLAY_SERVICE" \
  --project="$PROJECT_ID" --region="$REGION" --image="$IMAGE" \
  --no-allow-unauthenticated --service-account="$PLAY_RUNTIME_SA" \
  --execution-environment=gen2 --cpu=1 --memory=2Gi --concurrency=1 \
  --min=0 --max="$JUDGE_PLAY_MAX_INSTANCES" --min-instances=0 --max-instances="$JUDGE_PLAY_MAX_INSTANCES" --timeout=60 \
  --update-env-vars="JUDGE_MODE=play,GCP_PROJECT_ID=${PROJECT_ID},TASKS_OIDC_AUDIENCE=${PLAY_URL},API_SERVICE_ACCOUNT=${API_RUNTIME_SA}" \
  --quiet

echo "Allowing Cloud Tasks to call $JUDGE_SERVICE, and the API to call $PLAY_SERVICE..."
gcloud run services add-iam-policy-binding "$JUDGE_SERVICE" \
  --project="$PROJECT_ID" --region="$REGION" \
  --member="serviceAccount:${TASK_CALLER_SA}" \
  --role=roles/run.invoker --quiet
gcloud run services add-iam-policy-binding "$PLAY_SERVICE" \
  --project="$PROJECT_ID" --region="$REGION" \
  --member="serviceAccount:${API_RUNTIME_SA}" \
  --role=roles/run.invoker --quiet

# 3. Queue, after the service it calls. Cloud Tasks gives up only when both the attempts and
# the duration are used up, so a job is tried for at least 2 hours.
ACTION=create
if gcloud tasks queues describe "$QUEUE" --project="$PROJECT_ID" --location="$REGION" >/dev/null 2>&1; then
  ACTION=update
fi
echo "Cloud Tasks queue: $ACTION $QUEUE..."
gcloud tasks queues "$ACTION" "$QUEUE" \
  --project="$PROJECT_ID" --location="$REGION" \
  --max-concurrent-dispatches="$JUDGE_TASKS_MAX_CONCURRENT" \
  --max-attempts=10 \
  --max-retry-duration=7200s \
  --min-backoff=5s \
  --max-backoff=60s \
  --max-doublings=4 \
  --quiet
# The API may already use the account of the task caller in its jobs (see ci.yml).
gcloud tasks queues add-iam-policy-binding "$QUEUE" \
  --project="$PROJECT_ID" --location="$REGION" \
  --member="serviceAccount:${API_RUNTIME_SA}" \
  --role=roles/cloudtasks.enqueuer --quiet

echo "================================================================================"
echo "Done. Nothing uses the new judge yet. ci.yml has the settings for zap-api:"
echo "  JUDGE_QUEUE_NAME=${QUEUE}"
echo "  JUDGE_URL=${JUDGE_URL}"
echo "  JUDGE_PLAY_URL=${PLAY_URL}"
echo "  JUDGE_V2_QA_ENABLED=true   the lower database uses the new judge"
echo "  JUDGE_V2_ENABLED=true      everyone uses the new judge"
echo "================================================================================"
