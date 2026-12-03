FROM node:26-alpine AS base
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src src
USER node

FROM base AS test
COPY test test
COPY scripts scripts
CMD ["npm", "test"]

FROM base
ENV HOST=0.0.0.0
CMD ["node", "src/main.ts"]
