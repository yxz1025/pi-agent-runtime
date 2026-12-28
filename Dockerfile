FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json tsconfig.json ./
RUN npm install
COPY src ./src
RUN npm run build

FROM node:22-alpine
WORKDIR /app
RUN apk add --no-cache docker-cli
ENV NODE_ENV=production
ENV RUNTIME_HOST=0.0.0.0
ENV RUNTIME_PORT=8787
ENV RUNTIME_DATA_DIR=/data
COPY package.json ./
RUN npm install --omit=dev
COPY --from=builder /app/dist ./dist
COPY skills ./skills
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:8787/healthz || exit 1
CMD ["node", "dist/cli.js"]
