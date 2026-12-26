FROM node:22-alpine
WORKDIR /app
RUN corepack enable

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --prod

COPY packages/shared packages/shared
COPY apps/api apps/api

EXPOSE 3001
CMD ["node", "apps/api/src/index.ts"]
