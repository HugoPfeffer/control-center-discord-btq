# Build context is the repository root: docker build -f platform/dashboard/Dockerfile .
# This container is build-only. It copies the built SPA into the dashboard_dist volume
# that Caddy serves, then exits 0. Compose starts Caddy only after it succeeds.

FROM node:26-alpine AS build
RUN npm install -g pnpm@12.26.0
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts \
  && pnpm --filter @platform/dashboard build

FROM busybox:1.37
LABEL org.opencontainers.image.source="https://github.com/HugoPfeffer/control-center-discord-btq"
COPY --from=build /repo/platform/dashboard/dist /dist
CMD ["sh", "-c", "rm -rf /srv/* && cp -r /dist/. /srv/ && echo dashboard files copied"]
