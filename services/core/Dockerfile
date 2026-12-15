FROM node:22-bookworm-slim AS workspace
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY packages/ packages/
COPY services/core/package.json services/core/
COPY services/payment/package.json services/payment/
COPY services/notification/package.json services/notification/
COPY e2e/package.json e2e/
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit
COPY services/core/ services/core/
WORKDIR /repo/services/core

FROM workspace AS build
RUN npm run build
WORKDIR /repo
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --omit=dev --workspace services/core --workspace packages
RUN rm -rf services/core/tests services/core/test services/core/coverage packages/*/tests packages/*/test packages/*/coverage

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=build --chown=node:node /repo/node_modules/ node_modules/
COPY --from=build --chown=node:node /repo/packages/ packages/
COPY --from=build --chown=node:node /repo/services/core/ services/core/
WORKDIR /repo/services/core
USER node
CMD ["sh", "-ec", "npm run db:migrate && npm run db:seed && exec npm start"]
