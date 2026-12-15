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
COPY e2e/ e2e/
WORKDIR /repo/e2e

FROM workspace AS browser
RUN npm exec --no -- playwright install --with-deps chromium
CMD ["npm", "run", "test:e2e"]
