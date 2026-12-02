# herd-board service image for the load tests. Build context: the herd-board directory, after `npm run build`.
# The base is the board lab's own board-api image, so both systems run the same Node 22 runtime on Debian 12
# (and no other base image has to be fetched).
ARG BASE_IMAGE=board-lab-board-api:latest
FROM ${BASE_IMAGE}
ARG SOURCE_REVISION=unknown
LABEL org.opencontainers.image.revision=${SOURCE_REVISION}
WORKDIR /herd
COPY package.json package-lock.json ./
COPY packages/contract/package.json packages/contract/
COPY packages/service/package.json packages/service/
COPY packages/client/package.json packages/client/
COPY packages/web/package.json packages/web/
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund --workspace @herd/service --workspace @herd/contract
COPY packages/contract/dist packages/contract/dist
COPY packages/service/dist packages/service/dist
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
HEALTHCHECK --interval=5s --timeout=3s --retries=20 CMD node -e "fetch('http://127.0.0.1:3000/readiness').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT []
CMD ["node", "packages/service/dist/main.js"]
