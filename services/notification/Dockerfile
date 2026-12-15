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
COPY services/notification/ services/notification/
WORKDIR /repo/services/notification

FROM workspace AS build
RUN npm run build
WORKDIR /repo
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --omit=dev --workspace services/notification --workspace packages
RUN rm -rf services/notification/tests services/notification/test services/notification/coverage packages/*/tests packages/*/test packages/*/coverage

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=build --chown=node:node /repo/node_modules/ node_modules/
COPY --from=build --chown=node:node /repo/packages/ packages/
COPY --from=build --chown=node:node /repo/services/notification/ services/notification/
WORKDIR /repo/services/notification
USER node
CMD ["sh", "-ec", "npm run db:migrate && exec npm start"]
