# syntax=docker/dockerfile:1.7
#
# Two stages: build the static site, then serve it via Caddy.
# Build context is the site repo with content/ pre-staged by deploy.sh.

FROM node:22-slim AS builder
WORKDIR /app

# Quartz pulls a few things at runtime (git for lastmod, ca-certs for fetch).
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .
RUN npx quartz build

# ─── Runtime ────────────────────────────────────────────────────────────────

FROM caddy:2-alpine
COPY --from=builder /app/public /srv
COPY deploy/Caddyfile /etc/caddy/Caddyfile
EXPOSE 80 443 443/udp
