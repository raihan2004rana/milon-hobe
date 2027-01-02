# Milon Hobe API — Production Multi-Stage Dockerfile
# Non-root runtime, minimal Alpine base, no hardcoded secrets.
# Build from monorepo root: docker build -f apps/api/Dockerfile -t milon-hobe-api .

FROM node:22-alpine AS base
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@12.31.0 --activate

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
RUN pnpm install --frozen-lockfile --filter @milon-hobe/api... --filter @milon-hobe/shared...

FROM deps AS build
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api
RUN pnpm --filter @milon-hobe/shared run build \
 && pnpm --filter @milon-hobe/api run prisma:generate \
 && pnpm --filter @milon-hobe/api run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup -S milonhobe && adduser -S milonhobe -G milonhobe

COPY --from=build --chown=milonhobe:milonhobe /app/node_modules ./node_modules
COPY --from=build --chown=milonhobe:milonhobe /app/packages/shared/package.json ./packages/shared/
COPY --from=build --chown=milonhobe:milonhobe /app/packages/shared/dist ./packages/shared/dist
COPY --from=build --chown=milonhobe:milonhobe /app/apps/api/package.json ./apps/api/
COPY --from=build --chown=milonhobe:milonhobe /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=build --chown=milonhobe:milonhobe /app/apps/api/dist ./apps/api/dist
COPY --from=build --chown=milonhobe:milonhobe /app/apps/api/prisma ./apps/api/prisma
COPY --from=build --chown=milonhobe:milonhobe /app/apps/api/prisma.config.ts ./apps/api/prisma.config.ts
COPY --from=build --chown=milonhobe:milonhobe /app/apps/api/scripts ./apps/api/scripts

USER milonhobe
WORKDIR /app/apps/api
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.API_PORT || 4000) + '/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/main.js"]
