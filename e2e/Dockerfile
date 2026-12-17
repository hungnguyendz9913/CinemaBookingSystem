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
COPY e2e/ e2e/
WORKDIR /repo/e2e

FROM workspace AS browser
RUN pnpm exec playwright install --with-deps chromium
CMD ["pnpm", "run", "test:e2e"]
