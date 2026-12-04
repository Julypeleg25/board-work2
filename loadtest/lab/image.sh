#!/usr/bin/env bash
# Builds the pod image without running npm inside Docker, for hosts where containers cannot reach the npm registry
# (the registry is only routable from the host). Compiles in the main checkout, installs production dependencies on
# the host into a staging folder, and copies both into the image. The image is stamped with the given revision.
#   loadtest/lab/image.sh <revision>
set -euo pipefail
REVISION=${1:?revision to stamp on the image}
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
STAGE=${IMAGE_STAGE_DIR:-$ROOT/../board-work2-image-stage}
(cd "$ROOT" && npm run typecheck >/dev/null && node scripts/copy-assets.mjs >/dev/null)
rm -rf "$STAGE" && mkdir -p "$STAGE/packages"
cp "$ROOT/package.json" "$ROOT/package-lock.json" "$STAGE/"
for package in contract service aggregator client web; do
  mkdir -p "$STAGE/packages/$package"
  cp "$ROOT/packages/$package/package.json" "$STAGE/packages/$package/"
done
for package in contract service aggregator; do cp -R "$ROOT/packages/$package/dist" "$STAGE/packages/$package/dist"; done
(cd "$STAGE" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
  --workspace @herd/service --workspace @herd/contract --workspace @herd/aggregator >/dev/null)
cat > "$STAGE/Dockerfile" <<'DOCKER'
FROM node:22-bookworm-slim
ARG SOURCE_REVISION=unknown
LABEL org.opencontainers.image.revision=${SOURCE_REVISION}
WORKDIR /herd
COPY . .
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
HEALTHCHECK --interval=5s --timeout=3s --retries=20 CMD node -e "fetch('http://127.0.0.1:3000/readiness').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "packages/service/dist/main.js"]
DOCKER
docker build -q -t herd-board-service:loadtest --build-arg SOURCE_REVISION="$REVISION" "$STAGE"
find "$STAGE/node_modules" -name '*.node' | head -5
