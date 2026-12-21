# syntax=docker/dockerfile:1

FROM node:22-alpine AS base
WORKDIR /app

# Dependencias completas para compilar frontend y ejecutar servidor TypeScript en producción
FROM base AS deps
COPY package.json package-lock.json* bun.lock* ./
RUN npm ci --omit=dev 2>/dev/null || npm install --omit=dev
RUN npm install --no-save tsx

FROM base AS build
COPY package.json package-lock.json* bun.lock* ./
RUN npm ci 2>/dev/null || npm install
COPY . .
ARG VITE_APP_NAME="Contrata 360"
ARG VITE_ENABLE_ENTITY_PORTAL="false"
ENV VITE_APP_NAME=$VITE_APP_NAME
ENV VITE_ENABLE_ENTITY_PORTAL=$VITE_ENABLE_ENTITY_PORTAL
RUN npm run build

FROM base AS runner
ENV NODE_ENV=production
ENV PORT=3000

COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/server.ts ./server.ts
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/tsconfig.json ./tsconfig.json
COPY --from=build --chown=node:node /app/src/db ./src/db
COPY --from=build --chown=node:node /app/src/lib ./src/lib
COPY --from=build --chown=node:node /app/src/middleware ./src/middleware
COPY --from=build --chown=node:node /app/src/routes ./src/routes
COPY --from=build --chown=node:node /app/src/services ./src/services
COPY --from=build --chown=node:node /app/src/types ./src/types
COPY --from=build --chown=node:node /app/drizzle ./drizzle

RUN mkdir -p /app/storage/documents && chown -R node:node /app/storage

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health/ready >/dev/null 2>&1 || exit 1

CMD ["./node_modules/.bin/tsx", "server.ts"]