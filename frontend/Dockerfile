# =========================================================
# Stage 1: Builder (Vite + TypeScript production build)
# =========================================================
FROM node:22-bookworm-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY index.html tsconfig.json tsconfig.node.json vite.config.ts components.json ./
COPY src ./src

# Use relative /api path in production bundle so Nginx reverse proxy handles routing
ARG VITE_API_BASE_URL=/api
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}

RUN npm run build

# =========================================================
# Stage 2: Runtime (Nginx static SPA + reverse proxy)
# =========================================================
FROM nginx:alpine AS runner

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
