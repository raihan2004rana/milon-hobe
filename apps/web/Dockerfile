# Milon Hobe Web — Production Multi-Stage Dockerfile
# Non-root runtime, minimal Alpine base, no hardcoded secrets.
# Build from monorepo root: docker build -f apps/web/Dockerfile -t milon-hobe-web .

FROM node:22-alpine AS base
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@12.31.0 --activate

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/web/package.json ./apps/web/
RUN pnpm install --frozen-lockfile --filter @milon-hobe/web... --filter @milon-hobe/shared...

FROM deps AS build
ARG NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL}
ENV NODE_ENV=production
COPY packages/shared ./packages/shared
COPY apps/web ./apps/web
RUN pnpm --filter @milon-hobe/shared run build \
 && pnpm --filter @milon-hobe/web run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
RUN addgroup -S milonhobe && adduser -S milonhobe -G milonhobe

COPY --from=build --chown=milonhobe:milonhobe /app/package.json ./package.json
COPY --from=build --chown=milonhobe:milonhobe /app/node_modules ./node_modules
COPY --from=build --chown=milonhobe:milonhobe /app/packages/shared/package.json ./packages/shared/
COPY --from=build --chown=milonhobe:milonhobe /app/packages/shared/dist ./packages/shared/dist
COPY --from=build --chown=milonhobe:milonhobe /app/apps/web/package.json ./apps/web/
COPY --from=build --chown=milonhobe:milonhobe /app/apps/web/node_modules ./apps/web/node_modules
COPY --from=build --chown=milonhobe:milonhobe /app/apps/web/.next ./apps/web/.next
COPY --from=build --chown=milonhobe:milonhobe /app/apps/web/next.config.ts ./apps/web/next.config.ts

USER milonhobe
WORKDIR /app/apps/web
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["../../node_modules/.bin/next", "start", "-H", "0.0.0.0", "-p", "3000"]
