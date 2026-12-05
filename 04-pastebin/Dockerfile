FROM node:26-alpine AS base
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src src
USER node

FROM base AS test
COPY test test
CMD ["npm", "test"]

FROM base
ENV HOST=0.0.0.0
# Healthy once Postgres and storage are connected and the server listens.
HEALTHCHECK --interval=5s --timeout=2s --start-period=60s CMD wget -q -O /dev/null http://127.0.0.1:${PORT:-3000}/stats || exit 1
CMD ["node", "src/main.ts"]
