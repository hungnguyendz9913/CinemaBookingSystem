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
COPY apps/web/ apps/web/

FROM workspace AS build
RUN npm run build --workspace apps/web

FROM nginx:alpine
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/web/dist/ /usr/share/nginx/html/
EXPOSE 3000
