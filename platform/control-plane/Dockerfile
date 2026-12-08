# Build context is the repository root: docker build -f platform/control-plane/Dockerfile .
FROM node:26-alpine AS build
RUN npm install -g pnpm@12.26.0
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts \
  && pnpm --filter @platform/control-plane... build \
  && pnpm --filter @platform/control-plane deploy --prod /out

FROM node:26-alpine
LABEL org.opencontainers.image.source="https://github.com/HugoPfeffer/control-center-discord-btq"
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out /app
# Root is required: the Docker socket on the VM is owned by root:docker and the
# container must read and write it. Bots never run as root; this service does.
EXPOSE 8080
ENTRYPOINT ["node", "dist/cli.js"]
CMD ["serve"]
