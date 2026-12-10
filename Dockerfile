# Production image for the Handshake Send web app (Next.js UI + server relayer routes).
FROM node:22-slim
WORKDIR /app
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/aevum/package.json packages/aevum/
COPY web/package.json web/
COPY examples/package.json examples/
RUN pnpm install --frozen-lockfile --filter web...
COPY packages packages
COPY deployments deployments
COPY web web
RUN pnpm --filter web build
ENV NODE_ENV=production PORT=5000
EXPOSE 5000
USER node
CMD ["sh", "-c", "cd web && exec node_modules/.bin/next start -p ${PORT:-5000}"]
