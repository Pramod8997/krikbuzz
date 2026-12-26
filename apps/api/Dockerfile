FROM node:22-alpine AS builder
WORKDIR /app
RUN corepack enable

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @krikbuzz/api...

COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @krikbuzz/shared build && pnpm --filter @krikbuzz/api build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN corepack enable

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --prod --filter @krikbuzz/api... --ignore-scripts \
  && rm -rf /root/.local/share/pnpm/store

COPY --from=builder --chown=node:node /app/packages/shared/package.json packages/shared/
COPY --from=builder --chown=node:node /app/packages/shared/dist packages/shared/dist
COPY --from=builder --chown=node:node /app/apps/api/package.json apps/api/
COPY --from=builder --chown=node:node /app/apps/api/dist apps/api/dist
COPY --from=builder --chown=node:node /app/apps/api/drizzle apps/api/drizzle

USER node
EXPOSE 3001
CMD ["node", "apps/api/dist/server.js"]
