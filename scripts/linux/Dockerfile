ARG UBUNTU_VERSION=24.04
FROM node:24-bookworm-slim AS node
FROM ubuntu:${UBUNTU_VERSION} AS dependencies

COPY scripts/linux/install-dependencies.sh /tmp/msb-install-dependencies.sh
RUN bash /tmp/msb-install-dependencies.sh && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/ /usr/local/
RUN gem install fpm --no-document && useradd --create-home --uid 1001 --shell /bin/bash msb
ENV USE_SYSTEM_FPM=true
WORKDIR /work
COPY package.json package-lock.json ./
COPY scripts/prepare-terminal.js scripts/secure-dev.js ./scripts/
RUN npm ci

FROM dependencies AS app
RUN npm run secure:dev
COPY src ./src
COPY assets/icon.png ./assets/icon.png
COPY scripts ./scripts
COPY test ./test
COPY playwright.config.js ./
RUN chown -R msb:msb /work \
    && chown root:root node_modules/electron/dist/chrome-sandbox \
    && chmod 4755 node_modules/electron/dist/chrome-sandbox
USER msb
CMD ["dbus-run-session", "--", "bash", "scripts/linux/test-session.sh"]
