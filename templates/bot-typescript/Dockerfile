# Build context is the repository root: docker build -f bots/starter-id/Dockerfile .
# The contract-test runner and ci.yml both do that.

FROM node:26-alpine AS build
RUN npm install -g pnpm@12.26.0
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts \
  && pnpm --filter @platform/template-typescript... build \
  && pnpm --filter @platform/template-typescript deploy --prod /out

FROM node:26-alpine
LABEL platform.bot.id="starter-id"
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out /app
USER node
EXPOSE 8080
CMD ["node", "dist/index.js"]
