# Build context is the repository root: docker build -f bots/bebu/Dockerfile .
# The contract-test runner and ci.yml both do that.

FROM node:26-alpine AS build
RUN npm install -g pnpm@12.26.0
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts \
  && pnpm --filter @platform/bot-bebu... build \
  && pnpm --filter @platform/bot-bebu deploy --prod /out

FROM node:26-alpine
LABEL platform.bot.id="bebu"
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out /app
USER node
EXPOSE 8080
# --expose-gc: the renderer calls gc() after each image so resvg's native pixmaps are freed (D-49, D-54).
CMD ["node", "--expose-gc", "dist/index.js"]
