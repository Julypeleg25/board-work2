# Standalone Herd service; no historical application image or host build output required.
FROM node:22-bookworm-slim AS build
WORKDIR /herd
COPY . .
RUN npm ci --ignore-scripts --no-audit --no-fund
RUN npm run build:service

FROM node:22-bookworm-slim
ARG SOURCE_REVISION=unknown
LABEL org.opencontainers.image.revision=${SOURCE_REVISION}
WORKDIR /herd
COPY package.json package-lock.json ./
COPY packages/models/package.json packages/models/
COPY packages/utils/package.json packages/utils/
COPY packages/service/package.json packages/service/
COPY packages/client/package.json packages/client/
COPY packages/web/package.json packages/web/
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund --workspace @herd/service --workspace @herd/models --workspace @herd/utils
COPY --from=build /herd/packages/models/dist packages/models/dist
COPY --from=build /herd/packages/utils/dist packages/utils/dist
COPY --from=build /herd/packages/service/dist packages/service/dist
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
HEALTHCHECK --interval=5s --timeout=3s --retries=20 CMD node -e "fetch('http://127.0.0.1:3000/readiness').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "packages/service/dist/main.js"]
