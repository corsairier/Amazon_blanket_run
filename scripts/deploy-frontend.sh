#!/usr/bin/env bash
# Manual Amplify Hosting deploy (used until the repo is connected for CI/CD).
# Usage: AWS_PROFILE=blanket scripts/deploy-frontend.sh <amplify-app-id> [branch]
set -euo pipefail
APP_ID=${1:?amplify app id}
BRANCH=${2:-main}
npm run build
ZIP=$(mktemp -d)/dist.zip
(cd dist && zip -qr "$ZIP" .)
read -r JOB URL < <(aws amplify create-deployment --app-id "$APP_ID" --branch-name "$BRANCH" --query '[jobId,zipUploadUrl]' --output text)
curl -sf -X PUT -H 'Content-Type: application/zip' --upload-file "$ZIP" "$URL"
aws amplify start-deployment --app-id "$APP_ID" --branch-name "$BRANCH" --job-id "$JOB" >/dev/null
for _ in $(seq 1 60); do
  STATUS=$(aws amplify get-job --app-id "$APP_ID" --branch-name "$BRANCH" --job-id "$JOB" --query job.summary.status --output text)
  [[ $STATUS == SUCCEED || $STATUS == FAILED ]] && break
  sleep 5
done
echo "Deploy $STATUS: https://$BRANCH.$APP_ID.amplifyapp.com"
