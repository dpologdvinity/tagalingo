# syntax=docker/dockerfile:1
# Production image for Fly.io (see README "Deploy"). Three stages: build the app, install the
# production dependencies the migrate/seed tooling needs, then assemble a slim runtime.

FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
COPY src/lib/env-defaults.ts ./src/lib/env-defaults.ts
RUN npm ci
COPY . .
ENV NEXT_OUTPUT=standalone
# `build` runs `prisma generate` first; DATABASE_URL is not needed to build.
RUN npm run build

FROM node:24-slim AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
COPY src/lib/env-defaults.ts ./src/lib/env-defaults.ts
# Production dependencies include the prisma CLI (release_command), dotenv and tsx (seed).
RUN npm ci --omit=dev

FROM node:24-slim AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
# Full production node_modules first, then the traced standalone bundle on top of it.
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
# Read at runtime (course.yaml, verb tables) and by the seed.
COPY --from=build /app/content ./content
# Migrations and content load (release_command) and seed (`fly ssh console -C "npm run db:seed"`).
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/prisma.config.ts /app/package.json /app/tsconfig.json ./
COPY --from=build /app/src ./src
# `content:load` (release_command) runs scripts/load-content.ts.
COPY --from=build /app/scripts ./scripts
USER node
EXPOSE 3000
# Build id reported by /api/health: `fly deploy --build-arg APP_VERSION=$(git rev-parse --short HEAD)`.
# Left empty, the health route falls back to the package version.
ARG APP_VERSION=
ENV APP_VERSION=$APP_VERSION
CMD ["node", "server.js"]
