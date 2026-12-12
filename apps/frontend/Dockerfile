FROM node:24-bookworm-slim AS builder

WORKDIR /app

COPY apps/frontend/package.json apps/frontend/package-lock.json apps/frontend/.npmrc ./

RUN npm ci

COPY apps/frontend/ ./

RUN npm run build


FROM nginx/nginx-unprivileged:stable-alpine

COPY --from=builder /app/dist/client/ /usr/share/nginx/html/

COPY apps/frontend/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 8080
