# =============================================================================
# Stage 1 — BUILD
# Use the official Node LTS on Alpine for the smallest possible builder image.
# =============================================================================
FROM node:20-alpine AS builder

# Build-time argument so the same Dockerfile works for every environment.
# Override at build time:  docker build --build-arg API_URL=https://api.example.com
ARG API_URL=http://localhost:3000/api
ENV API_URL=${API_URL}

# Set a dedicated work directory
WORKDIR /app

# ── Dependency install (layer-cached unless package files change) ─────────────
# Copy only the manifest files first so Docker can cache the npm install layer
# independently of source-code changes.
COPY package.json package-lock.json* ./

# ci is faster and stricter than install; --legacy-peer-deps handles Angular
# Material peer-dep quirks in some setups.
RUN if [ -f package-lock.json ]; then npm ci --legacy-peer-deps; else npm install --legacy-peer-deps; fi

# ── Copy source ───────────────────────────────────────────────────────────────
COPY . .

# ── Inject runtime API URL into Angular environments ─────────────────────────
# sed replaces the placeholder token in environment.prod.ts so the build
# embeds the correct backend URL without modifying source files.
RUN sed -i "s|__API_URL__|${API_URL}|g" src/environments/environment.prod.ts

# ── Build for production ──────────────────────────────────────────────────────
# --output-path keeps the artifact in a predictable location.
RUN npx ng build --configuration production --output-path=/app/dist/smart

# =============================================================================
# Stage 2 — SERVE
# Discard the 1 GB+ Node image completely; copy only the compiled static files
# into a non-root Nginx Alpine image.
# =============================================================================
FROM nginxinc/nginx-unprivileged:1.27-alpine AS production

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
