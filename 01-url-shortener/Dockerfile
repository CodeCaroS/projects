FROM node:26-alpine
WORKDIR /app
RUN mkdir /data && chown node:node /data
COPY package.json ./
COPY src src
COPY public public
ENV HOST=0.0.0.0 DB_PATH=/data/links.db
USER node
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT ?? 3000}/`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "src/main.ts"]
