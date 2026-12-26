# Production multi-stage Dockerfile for niviGate API & Web PWA
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    WEB_CONCURRENCY=4

# Run as non-root node user for container security
RUN addgroup -S nivigate && adduser -S nivigate -G nivigate && mkdir -p /app/data && chown -R nivigate:nivigate /app
COPY --from=deps --chown=nivigate:nivigate /app/node_modules ./node_modules
COPY --chown=nivigate:nivigate package.json ./
COPY --chown=nivigate:nivigate server ./server
COPY --chown=nivigate:nivigate public ./public

USER nivigate
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD sh -c 'wget -qO- "http://127.0.0.1:${PORT:-3000}/api/ready" || exit 1'

CMD ["node", "server/cluster.js"]
