FROM node:24-alpine AS dashboard
WORKDIR /web
COPY frontend/package*.json ./
RUN npm ci --include=dev
COPY frontend/index.html frontend/vite.config.js ./
COPY frontend/src ./src
RUN npm run build

FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY --from=dashboard /web/dist ./frontend/dist
ENV NODE_ENV=production SERVE_DASHBOARD=true
EXPOSE 3000
CMD ["node", "src/server.js"]
