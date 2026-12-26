FROM node:22-alpine AS builder
WORKDIR /app
RUN corepack enable

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @krikbuzz/web...

COPY packages/shared packages/shared
COPY apps/web apps/web
RUN pnpm --filter @krikbuzz/shared build && pnpm --filter @krikbuzz/web build

FROM nginx:1.27-alpine
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html
RUN printf 'server {\n  listen 80;\n  server_tokens off;\n  root /usr/share/nginx/html;\n  location /assets/ {\n    add_header Cache-Control "public, max-age=31536000, immutable";\n    try_files $uri =404;\n  }\n  location ~* ^/(sw\\.js|manifest\\.webmanifest|index\\.html)$ {\n    add_header Cache-Control "public, max-age=0, must-revalidate";\n    try_files $uri =404;\n  }\n  location / {\n    try_files $uri $uri/ /index.html;\n  }\n}\n' > /etc/nginx/conf.d/default.conf
EXPOSE 80
