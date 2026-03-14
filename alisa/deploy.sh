#!/usr/bin/env bash
# =============================================================
# deploy.sh — Automated deployment of ALISA to Google Cloud Run
#
# Usage:
#   ./deploy.sh PROJECT_ID [REGION]
#
# Example:
#   ./deploy.sh my-gcp-project us-central1
#
# Prerequisites:
#   - gcloud CLI installed and authenticated (gcloud auth login)
#   - A .env file with your secrets (see .env.example)
#   - Docker installed (for local builds) OR use --source deploy
#
# This script:
#   1. Enables required GCP APIs
#   2. Creates Artifact Registry repo (if needed)
#   3. Builds the Docker image via Cloud Build
#   4. Deploys to Cloud Run with env vars from .env
# =============================================================

set -euo pipefail

# ---- Config ----
PROJECT_ID="${1:?Usage: ./deploy.sh PROJECT_ID [REGION]}"
REGION="${2:-us-central1}"
SERVICE_NAME="alisa"
REPO_NAME="alisa-repo"
IMAGE_NAME="${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPO_NAME}/${SERVICE_NAME}"

echo "============================================="
echo "  ALISA — Cloud Run Deployment"
echo "============================================="
echo "  Project:  ${PROJECT_ID}"
echo "  Region:   ${REGION}"
echo "  Service:  ${SERVICE_NAME}"
echo "============================================="

# ---- Step 1: Set project ----
echo ""
echo "→ Setting active project..."
gcloud config set project "${PROJECT_ID}"

# ---- Step 2: Enable APIs ----
echo ""
echo "→ Enabling required APIs..."
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  storage.googleapis.com \
  --quiet

# ---- Step 3: Create Artifact Registry repo ----
echo ""
echo "→ Ensuring Artifact Registry repo exists..."
gcloud artifacts repositories describe "${REPO_NAME}" \
  --location="${REGION}" \
  --format="value(name)" 2>/dev/null || \
gcloud artifacts repositories create "${REPO_NAME}" \
  --repository-format=docker \
  --location="${REGION}" \
  --description="ALISA Docker images" \
  --quiet

# ---- Step 4: Build with Cloud Build ----
echo ""
echo "→ Building container image via Cloud Build..."
gcloud builds submit \
  --tag "${IMAGE_NAME}:latest" \
  --timeout=1200 \
  --quiet

# ---- Step 5: Load env vars from .env ----
# Reads KEY=VALUE pairs from .env, skipping comments and blank lines.
# These are passed as runtime env vars to Cloud Run (not baked into the image).
ENV_VARS=""
# Next.js convention: .env.local for secrets, .env as fallback
ENV_FILE=""
if [ -f .env.local ]; then
  ENV_FILE=".env.local"
elif [ -f .env ]; then
  ENV_FILE=".env"
fi

if [ -n "$ENV_FILE" ]; then
  echo ""
  echo "→ Loading environment variables from ${ENV_FILE}..."
  while IFS='=' read -r key value; do
    # Skip empty lines and comments
    [[ -z "$key" || "$key" =~ ^# ]] && continue
    # Strip surrounding quotes from value
    value="${value%\"}"
    value="${value#\"}"
    value="${value%\'}"
    value="${value#\'}"
    # Skip browser-only vars
    [[ "$key" == NEXT_PUBLIC_* ]] && continue
    if [ -n "$ENV_VARS" ]; then
      ENV_VARS="${ENV_VARS},${key}=${value}"
    else
      ENV_VARS="${key}=${value}"
    fi
  done < "$ENV_FILE"
  echo "  Loaded env vars for Cloud Run."
else
  echo ""
  echo "⚠️  No .env.local or .env file found. You'll need to set env vars manually:"
  echo "   gcloud run services update ${SERVICE_NAME} --set-env-vars KEY=VALUE"
fi

# ---- Step 6: Deploy to Cloud Run ----
echo ""
echo "→ Deploying to Cloud Run..."

DEPLOY_CMD=(
  gcloud run deploy "${SERVICE_NAME}"
  --image "${IMAGE_NAME}:latest"
  --region "${REGION}"
  --platform managed
  --allow-unauthenticated
  --port 8080
  --memory 1Gi
  --cpu 1
  --min-instances 0
  --max-instances 10
  --timeout 300
  --quiet
)

# Append env vars if we have them
if [ -n "$ENV_VARS" ]; then
  DEPLOY_CMD+=(--set-env-vars "${ENV_VARS}")
fi

"${DEPLOY_CMD[@]}"

# ---- Done ----
echo ""
echo "============================================="
echo "  ✅ Deployment complete!"
echo "============================================="
echo ""
SERVICE_URL=$(gcloud run services describe "${SERVICE_NAME}" \
  --region "${REGION}" \
  --format="value(status.url)")
echo "  🌐 URL: ${SERVICE_URL}"
echo ""
echo "  To view logs:"
echo "    gcloud run services logs read ${SERVICE_NAME} --region ${REGION}"
echo ""
echo "  To update env vars:"
echo "    gcloud run services update ${SERVICE_NAME} --region ${REGION} --set-env-vars KEY=VALUE"
echo ""