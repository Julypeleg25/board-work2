# Standalone Herd service; no historical application image or host build output required.
FROM node:22-bookworm-slim AS build
# The public registry may be blocked on a build host: pass NPM_REGISTRY to use another one.
ARG NPM_REGISTRY=https://registry.npmjs.org/
ENV NPM_CONFIG_REGISTRY=${NPM_REGISTRY}
WORKDIR /herd
COPY . .
RUN npm ci --ignore-scripts --no-audit --no-fund
RUN npm run typecheck && node scripts/copy-assets.mjs

FROM node:22-bookworm-slim
ARG SOURCE_REVISION=unknown
ARG NPM_REGISTRY=https://registry.npmjs.org/
ENV NPM_CONFIG_REGISTRY=${NPM_REGISTRY}
LABEL org.opencontainers.image.revision=${SOURCE_REVISION}
WORKDIR /herd
COPY package.json package-lock.json ./
COPY packages/contract/package.json packages/contract/
COPY packages/service/package.json packages/service/
COPY packages/aggregator/package.json packages/aggregator/
COPY packages/client/package.json packages/client/
COPY packages/web/package.json packages/web/
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund --workspace @herd/service --workspace @herd/contract --workspace @herd/aggregator
COPY --from=build /herd/packages/contract/dist packages/contract/dist
COPY --from=build /herd/packages/service/dist packages/service/dist
COPY --from=build /herd/packages/aggregator/dist packages/aggregator/dist
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
HEALTHCHECK --interval=5s --timeout=3s --retries=20 CMD node -e "fetch('http://127.0.0.1:3000/readiness').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "packages/service/dist/main.js"]
