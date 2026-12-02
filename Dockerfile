FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080 DATABASE_PATH=/data/passdown.db
COPY package.json ./
COPY shared ./shared
COPY server ./server
COPY web ./web
COPY data/seed-recalls.json ./data/seed-recalls.json
COPY scripts ./scripts
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "--no-warnings", "server/index.mjs"]
