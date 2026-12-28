#!/usr/bin/env bash
# ==============================================================================
# Creates everything the live quiz (ZAP-QUIZ) needs: the service zap-quiz, its account and
# the permission to read its two secrets. It can run again: what exists is updated.
# Before the first run, the address of the Redis must be saved as the secret zap-redis-url:
#   docs/infrastructure/cloud-and-pipeline.md, "The live quiz"
# Usage:
#   ./infra/scripts/create-quiz.sh <image of ZAP-QUIZ in Artifact Registry>
# The pipeline builds the image and prints this command with it. Later versions of the quiz
# are deployed by the pipeline (deploy-quiz.sh).
# ==============================================================================

set -euo pipefail

IMAGE="${1:-}"
if [[ -z "$IMAGE" ]]; then
  echo "Usage: $0 <image>"
  exit 1
fi

PROJECT_ID="${GCP_PROJECT_ID:-zap-platform-prod}"
PROJECT_NUMBER="${GCP_PROJECT_NUMBER:-394729648143}"
REGION="${GCP_LOCATION:-asia-south1}"
SERVICE="zap-quiz"
MONGODB_SECRET="zap-mongodb-uri"
REDIS_SECRET="zap-redis-url"
ACCOUNTS="${PROJECT_ID}.iam.gserviceaccount.com"
RUNTIME_SA="zap-quiz-runtime@${ACCOUNTS}"
DEPLOYER_SA="zap-github-deployer@${ACCOUNTS}"
URL="https://${SERVICE}-${PROJECT_NUMBER}.${REGION}.run.app"

echo "Creating the live quiz. Project: $PROJECT_ID | Region: $REGION | Image: $IMAGE"

if ! gcloud secrets describe "$REDIS_SECRET" --project="$PROJECT_ID" >/dev/null 2>&1; then
  echo "The secret $REDIS_SECRET does not exist. Nothing was created."
  exit 1
fi

# 1. Account
if ! gcloud iam service-accounts describe "$RUNTIME_SA" --project="$PROJECT_ID" >/dev/null 2>&1; then
  echo "Creating service account: zap-quiz-runtime..."
  gcloud iam service-accounts create zap-quiz-runtime --project="$PROJECT_ID" --quiet
fi
echo "Allowing the pipeline to deploy a service that runs as this account..."
gcloud iam service-accounts add-iam-policy-binding "$RUNTIME_SA" \
  --project="$PROJECT_ID" \
  --member="serviceAccount:${DEPLOYER_SA}" \
  --role=roles/iam.serviceAccountUser --quiet
echo "Allowing the quiz to read the addresses of MongoDB and Redis..."
for secret in "$MONGODB_SECRET" "$REDIS_SECRET"; do
  gcloud secrets add-iam-policy-binding "$secret" \
    --project="$PROJECT_ID" \
    --member="serviceAccount:${RUNTIME_SA}" \
    --role=roles/secretmanager.secretAccessor --quiet
done

# 2. Service. An open connection counts as one request, so one copy holds 1,000 of them, for at
# most an hour each. Everybody can reach it: it checks the login itself, like the API.
echo "Deploying Cloud Run service: $SERVICE..."
gcloud run deploy "$SERVICE" \
  --project="$PROJECT_ID" --region="$REGION" --image="$IMAGE" \
  --allow-unauthenticated --service-account="$RUNTIME_SA" \
  --cpu=1 --memory=512Mi --concurrency=1000 --timeout=3600 --cpu-boost \
  --min=0 --max=2 --min-instances=0 --max-instances=2 \
  --update-secrets="MONGODB_URI=${MONGODB_SECRET}:latest,REDIS_URL=${REDIS_SECRET}:latest" \
  --update-env-vars='^~^MONGODB_DATABASE=zap_platform_prod~CORS_ORIGINS=["http://localhost:3000","https://codezap-arena.vercel.app","https://www.codezap-arena.vercel.app","https://run.codezap.in","https://codezap.in","https://www.codezap.in"]~CORS_ORIGIN_REGEX=https://([a-z0-9-]+[.])?codezap[.]in|https://codezap-arena-[a-z0-9-]+-alendnl[.]vercel[.]app'"~API_URL=https://zap-api-${PROJECT_NUMBER}.${REGION}.run.app" \
  --quiet

echo "Done. Check: curl ${URL}/health"
echo "The website shows the quiz only with NEXT_PUBLIC_QUIZ_URL=${URL} in Vercel."
