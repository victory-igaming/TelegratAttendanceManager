# syntax=docker/dockerfile:1

ARG NODE_VERSION=24
FROM node:${NODE_VERSION}-slim AS base

LABEL fly_launch_runtime="Node.js"
WORKDIR /app
ENV NODE_ENV=production \
    npm_config_registry=https://registry.npmjs.org/ \
    npm_config_audit=false \
    npm_config_fund=false

FROM base AS build

# Native modules can use these tools when a prebuilt binary is unavailable.
# Avoid installing Debian's nodejs/node-gyp packages because the base image
# already supplies Node.js and npm.
RUN apt-get update -qq && \
    apt-get install --no-install-recommends -y python3 make g++ pkg-config ca-certificates && \
    rm -rf /var/lib/apt/lists/*

COPY package-lock.json package.json .npmrc ./
RUN npm ci --include=dev --foreground-scripts --loglevel=info

COPY . .
RUN npm run build
RUN npm prune --omit=dev

FROM base
COPY --from=build /app /app
EXPOSE 3000
CMD ["node", "dist/index.cjs"]
