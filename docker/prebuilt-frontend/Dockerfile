# =============================================================================
# docker/prebuilt-frontend/Dockerfile
# Lightweight production image serving Angular static files already built on PC.
# =============================================================================
FROM nginxinc/nginx-unprivileged:1.27-alpine AS production

USER root
RUN rm -rf /usr/share/nginx/html/*

COPY --chown=101:101 html/ /usr/share/nginx/html/
COPY --chown=101:101 nginx.conf /etc/nginx/conf.d/default.conf

USER 101

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD wget -qO- http://127.0.0.1:8080/health || exit 1

CMD ["nginx", "-g", "daemon off;"]
