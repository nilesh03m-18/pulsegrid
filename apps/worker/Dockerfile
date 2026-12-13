FROM node:22-alpine AS base

RUN corepack enable

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json packages/shared/tsconfig.build.json ./packages/shared/
COPY packages/db/package.json packages/db/tsconfig.json packages/db/tsconfig.build.json ./packages/db/
COPY apps/worker/package.json apps/worker/tsconfig.json apps/worker/tsconfig.build.json ./apps/worker/

RUN pnpm install --frozen-lockfile --filter @pulsegrid/worker...

COPY packages/shared/src ./packages/shared/src
COPY packages/db/src ./packages/db/src
COPY packages/db/migrations ./packages/db/migrations
COPY apps/worker/src ./apps/worker/src

RUN pnpm --filter @pulsegrid/shared build && pnpm --filter @pulsegrid/db build && pnpm --filter @pulsegrid/worker build

ENV NODE_ENV=production

CMD ["node", "apps/worker/dist/index.js"]
