FROM node:26-alpine
WORKDIR /app
RUN mkdir /data && chown node:node /data
COPY package.json ./
COPY src src
COPY public public
ENV HOST=0.0.0.0 DB_PATH=/data/links.db
USER node
CMD ["node", "src/main.ts"]
