FROM node:22-bookworm-slim AS base
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
ENV COREPACK_HOME=/opt/corepack
RUN corepack enable && pnpm --version

FROM base AS workspace
COPY apps/web/package.json apps/web/
COPY packages/ packages/
COPY services/core/package.json services/core/
COPY services/payment/package.json services/payment/
COPY services/notification/package.json services/notification/
COPY e2e/package.json e2e/
RUN pnpm install --frozen-lockfile
COPY apps/web/ apps/web/

FROM workspace AS build
ARG VITE_CLOUDINARY_CLOUD_NAME=local-dev-cinema
ENV VITE_CLOUDINARY_CLOUD_NAME=${VITE_CLOUDINARY_CLOUD_NAME}
RUN pnpm --filter ./apps/web run build

FROM nginx:alpine
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY apps/web/nginx-security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /repo/apps/web/dist/ /usr/share/nginx/html/
EXPOSE 3000
