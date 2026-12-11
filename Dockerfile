FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 BROKER_DB_PATH=/app/data/broker.sqlite
COPY --from=build /app/dist ./dist
COPY server ./server
COPY package*.json ./
RUN npm ci --omit=dev
COPY src/lib ./src/lib
COPY src/pdf/BrokerReportDocument.ts ./src/pdf/BrokerReportDocument.ts
RUN mkdir /app/data && chown node:node /app/data
USER node
EXPOSE 3000
CMD ["node", "server/index.mjs"]
