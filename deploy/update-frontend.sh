#!/usr/bin/env bash
set -euo pipefail
cd /opt/innoprog/apps/INNOPROG-IDE
sha=${1:?expected published revision}
[[ "$sha" =~ ^[0-9a-f]{40}$ && "$(git rev-parse HEAD)" == "$sha" && -z "$(git status --porcelain)" ]]
revision() {
  docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$1"
}
backend=$(revision ide-backend-1)
previous=$(revision ide-frontend-1)
[[ "$backend" =~ ^[0-9a-f]{40}$ && "$previous" =~ ^[0-9a-f]{40}$ ]]
[[ "$(docker inspect -f '{{.Image}}' ide-frontend-1)" == "$(docker image inspect -f '{{.Id}}' "ide-frontend:$previous")" ]]
cd deploy
sudo -n env FRONTEND_IMAGE_TAG="$sha" FRONTEND_IMAGE_REVISION="$sha" \
  PREVIOUS_FRONTEND="ide-frontend:$previous" \
  BACKEND_IMAGE_TAG="$backend" BACKEND_IMAGE_REVISION="$backend" \
  /usr/local/sbin/innoprog-zero-downtime-deploy \
  --profiles /etc/innoprog/zero-downtime/edge.json --service ide -- \
  docker compose -p ide -f docker-compose.edge.yml up -d --no-deps --build frontend
[[ "$(revision ide-frontend-1)" == "$sha" && "$(revision ide-backend-1)" == "$backend" ]]
