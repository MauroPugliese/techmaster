# =============================================================================
# Stage 1 — DEPENDENCIES
# Use the official Node LTS on Alpine for the smallest possible builder image.
# =============================================================================
FROM node:24-alpine AS deps

ENV NG_CLI_ANALYTICS=false
WORKDIR /app

# ── Dependency install (layer-cached unless package files change) ─────────────
# Copy only the manifest files first so Docker can cache the npm install layer
# independently of source-code changes.
COPY package.json package-lock.json* ./

RUN npm ci

# =============================================================================
# DEV — live-reload server, used only by docker-compose.dev.yml
# =============================================================================
FROM deps AS dev
COPY . .
EXPOSE 4200
CMD ["npx", "ng", "serve", "--host", "0.0.0.0", "--port", "4200"]

# =============================================================================
# Stage 2 — BUILD
# =============================================================================
FROM deps AS builder

# Build-time argument so the same Dockerfile works for every environment.
# Override at build time:  docker build --build-arg API_URL=https://api.example.com/api
ARG API_URL=/api

COPY . .

# ── Inject runtime API URL into Angular environments ─────────────────────────
# sed replaces the placeholder token in environment.prod.ts so the build
# embeds the correct backend URL without modifying source files.
RUN sed -i "s|__API_URL__|${API_URL}|g" src/environments/environment.prod.ts

# ── Build for production ──────────────────────────────────────────────────────
RUN npx ng build --configuration production

# Only the compiled files, for build-for-nas.ps1:
#   docker build --target static --output <folder> frontend
FROM scratch AS static
COPY --from=builder /app/dist/smart /

# =============================================================================
# Stage 3 — SERVE
# Discard the 1 GB+ Node image completely; copy only the compiled static files
# into a non-root Nginx Alpine image.
# =============================================================================
FROM nginxinc/nginx-unprivileged:1.30-alpine AS production

USER root
# Remove default Nginx welcome files cleanly, then restore non-root ownership
RUN rm -rf /usr/share/nginx/html/*

# Copy the compiled Angular app from the builder stage
COPY --from=builder --chown=101:101 /app/dist/smart /usr/share/nginx/html

# Bring in our custom Nginx config (handles SPA deep-linking, gzip, security)
COPY --chown=101:101 nginx.conf /etc/nginx/conf.d/default.conf

USER 101

# Unprivileged Nginx listens on 8080 inside the container.
# docker-compose.yml maps host port 4200 (or 80 in prod) -> 8080.
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD wget -qO- http://127.0.0.1:8080/health || exit 1

# Run Nginx in the foreground so Docker can manage the process.
CMD ["nginx", "-g", "daemon off;"]
