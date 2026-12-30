FROM node:20-alpine

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev && npm cache clean --force

COPY server.js cli.js ./
COPY lib ./lib
COPY public ./public

RUN mkdir -p /var/data && chown -R node:node /app /var/data

USER node

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4500 \
    DATA_DIR=/var/data

EXPOSE 4500

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/healthz" >/dev/null || exit 1

CMD ["node", "server.js"]
