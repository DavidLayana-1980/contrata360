# syntax=docker/dockerfile:1

FROM node:22-alpine AS base
WORKDIR /app

FROM base AS deps
COPY package.json package-lock.json* bun.lock* ./
RUN npm ci --omit=dev 2>/dev/null || npm install --omit=dev

FROM base AS build
COPY package.json package-lock.json* bun.lock* ./
RUN npm ci 2>/dev/null || npm install
COPY . .
RUN npm run build

FROM base AS runner
ENV NODE_ENV=production
ENV PORT=3000

COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/server.ts ./server.ts
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/tsconfig.json ./tsconfig.json
COPY --from=build /app/src/db ./src/db
COPY --from=build /app/src/lib ./src/lib
COPY --from=build /app/src/middleware ./src/middleware
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/firebase-applet-config.json ./firebase-applet-config.json

RUN mkdir -p /app/storage/documents

EXPOSE 3000
CMD ["npx", "tsx", "server.ts"]