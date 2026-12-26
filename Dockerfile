# Oilrig: one container serves the built client and runs the world server.

FROM node:24-slim AS base
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/client/package.json apps/client/
COPY apps/design-studio/package.json apps/design-studio/
COPY apps/server/package.json apps/server/
COPY packages/model-api/package.json packages/model-api/
COPY packages/audio/package.json packages/audio/
COPY packages/models/environment/ocean/package.json packages/models/environment/ocean/
COPY packages/models/environment/particle-effects/package.json packages/models/environment/particle-effects/
COPY packages/models/environment/sky/package.json packages/models/environment/sky/
COPY packages/models/world/bridge/package.json packages/models/world/bridge/
COPY packages/models/world/deck-equipment/package.json packages/models/world/deck-equipment/
COPY packages/models/world/furniture/package.json packages/models/world/furniture/
COPY packages/models/world/landscaping/package.json packages/models/world/landscaping/
COPY packages/models/world/lighting/package.json packages/models/world/lighting/
COPY packages/models/world/platform/package.json packages/models/world/platform/
COPY packages/models/world/tender/package.json packages/models/world/tender/
COPY packages/models/aircraft/manta/package.json packages/models/aircraft/manta/
COPY packages/models/aircraft/or-04/package.json packages/models/aircraft/or-04/
COPY packages/models/aircraft/rescue-vtol/package.json packages/models/aircraft/rescue-vtol/
COPY packages/models/characters/courier/package.json packages/models/characters/courier/
COPY packages/models/characters/fiddler/package.json packages/models/characters/fiddler/
COPY packages/models/characters/heron/package.json packages/models/characters/heron/
COPY packages/models/characters/medusa/package.json packages/models/characters/medusa/
COPY packages/models/characters/skipper/package.json packages/models/characters/skipper/
COPY packages/shared/geometry/package.json packages/shared/geometry/
COPY packages/shared/package.json packages/shared/

# The client, built with Vite.
FROM base AS build
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages/shared/src packages/shared/src
COPY packages/shared/geometry packages/shared/geometry
COPY packages/model-api packages/model-api
COPY packages/models/aircraft/manta packages/models/aircraft/manta
COPY packages/models/aircraft/rescue-vtol packages/models/aircraft/rescue-vtol
COPY packages/audio packages/audio
COPY packages/models/world packages/models/world
COPY packages/models/environment packages/models/environment
COPY apps/client apps/client
RUN pnpm build

# What the server needs to run, without the build and test tools.
FROM base AS deps
RUN pnpm install --frozen-lockfile --prod --filter "@oilrig/server..."

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    DATA_DIR=/data \
    STATIC_DIR=/app/apps/client/dist/client
# Node runs the TypeScript sources as they are. It does not do that for files under
# node_modules, so the workspace packages stay where pnpm links to them.
COPY --from=deps /app/node_modules node_modules
COPY --from=deps /app/apps/server/node_modules apps/server/node_modules
COPY --from=deps /app/packages/shared/node_modules packages/shared/node_modules
COPY package.json pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/
COPY packages/shared/src packages/shared/src
COPY packages/model-api packages/model-api
# Only data entry points are needed in the server. No Studio assets or model renderer.
COPY packages/models/aircraft/manta/package.json packages/models/aircraft/manta/
COPY packages/models/aircraft/manta/src/definition.ts packages/models/aircraft/manta/src/
COPY packages/models/aircraft/rescue-vtol/package.json packages/models/aircraft/rescue-vtol/
COPY packages/models/aircraft/rescue-vtol/definition.js packages/models/aircraft/rescue-vtol/
COPY packages/models/world/platform/package.json packages/models/world/platform/
COPY packages/models/world/platform/src/definition.ts packages/models/world/platform/src/dimensions.ts packages/models/world/platform/src/rig.ts packages/models/world/platform/src/
COPY packages/models/world/bridge/package.json packages/models/world/bridge/
COPY packages/models/world/bridge/src/definition.ts packages/models/world/bridge/src/shell.ts packages/models/world/bridge/src/
COPY packages/models/environment/ocean/package.json packages/models/environment/ocean/
COPY packages/models/environment/ocean/src/definition.ts packages/models/environment/ocean/src/seaState.ts packages/models/environment/ocean/src/
COPY apps/server/package.json apps/server/
COPY apps/server/src apps/server/src
COPY --from=build /app/apps/client/dist/client apps/client/dist/client
# The database lives in /data: mount a volume there, or it is lost with the container.
RUN mkdir /data && chown node:node /data
VOLUME /data
EXPOSE 8787
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/server/src/main.ts"]
