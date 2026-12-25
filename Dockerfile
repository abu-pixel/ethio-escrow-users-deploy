FROM node:22-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run lint && npm run build && npm run admin:build

FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV ADMIN_PORT=3001
ENV ETHIO_ESCROW_DATA_DIR=/app/data

COPY package*.json ./
RUN npm ci --omit=dev && mkdir -p /app/data

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-admin ./dist-admin
COPY --from=builder /app/server.ts ./server.ts
COPY --from=builder /app/admin-server.ts ./admin-server.ts
COPY --from=builder /app/src ./src
COPY --from=builder /app/public ./public



EXPOSE 3000 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/api/health >/dev/null || exit 1

# Run Users App on port 3000 (override CMD with ["npm", "run", "admin:start"] for standalone Admin service)
CMD ["npm", "start"]
