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
COPY services/payment/ services/payment/
WORKDIR /repo/services/payment

FROM workspace AS build
RUN pnpm run build
WORKDIR /repo
RUN CI=true pnpm install --prod --frozen-lockfile
RUN rm -rf services/payment/tests services/payment/test services/payment/coverage packages/*/tests packages/*/test packages/*/coverage

FROM base
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=build --chown=node:node /repo/node_modules/ node_modules/
COPY --from=build --chown=node:node /repo/packages/ packages/
COPY --from=build --chown=node:node /repo/services/payment/ services/payment/
WORKDIR /repo/services/payment
USER node
CMD ["sh", "-ec", "node node_modules/knex/bin/cli.js --knexfile knexfile.js migrate:latest && exec node src/server.js"]
