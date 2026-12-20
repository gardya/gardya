# Zero dependency: the image is Node.js plus our own sources, nothing from npm.
# Base image pinned by digest; Dependabot/Renovate moves it forward through a reviewed pull request.
FROM node:25-alpine@sha256:bdf2cca6fe3dabd014ea60163eca3f0f7015fbd5c7ee1b0e9ccb4ced6eb02ef4

LABEL org.opencontainers.image.title="gardya" \
      org.opencontainers.image.description="Household papers, subscriptions and deadlines for your AI assistant (MCP), with privacy rules enforced in code" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      org.opencontainers.image.source="https://github.com/gardya/gardya"

ENV NODE_ENV=production \
    GARDYA_HOST=0.0.0.0 \
    GARDYA_PORT=8765 \
    NODE_OPTIONS=--disable-warning=ExperimentalWarning

WORKDIR /app
COPY --chown=root:root package.json LICENSE ./
COPY --chown=root:root src ./src
COPY --chown=root:root config ./config
COPY --chown=root:root demo ./demo

# npm, corepack and yarn are never used at run time: remove them (and their CVEs) from the image
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg \
 && mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8765

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.GARDYA_PORT||8765)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

ENTRYPOINT ["node", "/app/src/cli.mjs"]
CMD ["serve", "--http", "--config", "/config/gardya.json"]
