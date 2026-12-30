ARG NODE_IMAGE=node:24-bookworm-slim
FROM ${NODE_IMAGE} AS workspace
WORKDIR /srv/orbit
COPY package*.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/

# Sharing the locked npm cache also serializes the memory-intensive steps.
FROM workspace AS frontend
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    --mount=type=bind,source=deploy/build.mjs,target=/build.mjs \
    node /build.mjs npm ci --include=dev -w @orbit/web -w @orbit/contracts --no-audit --no-fund
COPY LICENSE THIRD_PARTY_NOTICES.md THIRD_PARTY_NOTICES.en.md ./
COPY licenses/ licenses/
COPY deploy/notices.mjs deploy/
COPY tsconfig.json ./
COPY packages/contracts/ packages/contracts/
COPY apps/web/ apps/web/
RUN --network=none --mount=type=cache,target=/root/.npm,sharing=locked \
    --mount=type=bind,source=deploy/build.mjs,target=/build.mjs \
    node /build.mjs node_modules/.bin/vite build apps/web \
 && node deploy/notices.mjs web apps/web/dist/THIRD-PARTY-NOTICES.txt

FROM workspace
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4310 ORBIT_UPLOADS=/var/lib/orbit/files
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    --mount=type=bind,source=deploy/build.mjs,target=/build.mjs \
    node /build.mjs npm ci --omit=dev -w @orbit/api -w @orbit/contracts --no-audit --no-fund \
 && mkdir -p "$ORBIT_UPLOADS" && chown node:node "$ORBIT_UPLOADS"
ENV NPM_CONFIG_CACHE=/tmp/npm
COPY LICENSE THIRD_PARTY_NOTICES.md THIRD_PARTY_NOTICES.en.md ./
COPY licenses/ licenses/
COPY deploy/notices.mjs deploy/
RUN --network=none node deploy/notices.mjs api licenses/Api.txt
COPY apps/api/ apps/api/
COPY packages/contracts/ packages/contracts/
RUN --network=none --mount=type=cache,target=/root/.npm,sharing=locked \
    --mount=type=bind,source=tests,target=tests npm run test:transport
COPY --from=frontend /srv/orbit/apps/web/dist/ apps/web/dist/
COPY docs/AGENT.md docs/AGENT.en.md docs/
COPY skills/orbit-collaboration/SKILL.md skills/orbit-collaboration/
# Archives and private source checkouts can have restrictive modes. The
# unprivileged app needs to read source, but must never write to it.
RUN --network=none chmod -R u=rwX,go=rX LICENSE THIRD_PARTY_NOTICES.md THIRD_PARTY_NOTICES.en.md licenses apps/api packages/contracts docs skills apps/web/dist
USER node
RUN --network=none node -e "for(const path of ['apps/api/src/index.ts','packages/contracts/index.ts','apps/web/dist/index.html','docs/AGENT.md','docs/AGENT.en.md']) require('fs').accessSync(path,4)"
EXPOSE 4310
CMD ["node", "apps/api/src/index.ts"]
