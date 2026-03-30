ARG NODE_VERSION=22.21.1
ARG N8N_VERSION=custom

FROM node:${NODE_VERSION}-alpine AS builder
RUN apk add --no-cache python3 build-base git && \
    npm install -g pnpm turbo
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile
RUN npx lezer-generator packages/@n8n/codemirror-lang-html/src/grammar/html.grammar -o packages/@n8n/codemirror-lang-html/src/grammar/parser.js
RUN pnpm build

# ==============================================================================
FROM node:${NODE_VERSION}-alpine AS base
RUN apk add --update --no-cache \
    tini su-exec cairo pango jpeg giflib librsvg graphicsmagick tzdata \
    postgresql-client postgresql-libs python3 py3-pip build-base \
    cairo-dev pango-dev jpeg-dev giflib-dev librsvg-dev pixman-dev \
    fontconfig-dev freetype-dev postgresql-dev git
RUN if ! getent group node >/dev/null 2>&1; then addgroup -g 1000 node; fi && \
    if ! id node >/dev/null 2>&1; then adduser -u 1000 -G node -s /bin/sh -D node; fi

# ==============================================================================
FROM base AS runtime
ARG N8N_VERSION
ARG N8N_RELEASE_TYPE=stable
ENV NODE_ENV=production \
    N8N_RELEASE_TYPE=${N8N_RELEASE_TYPE} \
    NODE_ICU_DATA=/usr/local/lib/node_modules/full-icu \
    SHELL=/bin/sh

WORKDIR /home/node

# CLI (main n8n package)
COPY --from=builder /app/packages/cli /usr/local/lib/node_modules/n8n

# External node_modules
COPY --from=builder /app/node_modules /usr/local/lib/node_modules/n8n/node_modules

# Internal monorepo packages (workspace dependencies)
COPY --from=builder /app/packages/core              /usr/local/lib/node_modules/n8n/node_modules/n8n-core
COPY --from=builder /app/packages/workflow          /usr/local/lib/node_modules/n8n/node_modules/n8n-workflow
COPY --from=builder /app/packages/nodes-base        /usr/local/lib/node_modules/n8n/node_modules/n8n-nodes-base
COPY --from=builder /app/packages/@n8n/nodes-langchain   /usr/local/lib/node_modules/n8n/node_modules/@n8n/n8n-nodes-langchain
COPY --from=builder /app/packages/@n8n/backend-common    /usr/local/lib/node_modules/n8n/node_modules/@n8n/backend-common
COPY --from=builder /app/packages/@n8n/backend-test-utils /usr/local/lib/node_modules/n8n/node_modules/@n8n/backend-test-utils
COPY --from=builder /app/packages/@n8n/db                /usr/local/lib/node_modules/n8n/node_modules/@n8n/db
COPY --from=builder /app/packages/@n8n/decorators        /usr/local/lib/node_modules/n8n/node_modules/@n8n/decorators
COPY --from=builder /app/packages/@n8n/config            /usr/local/lib/node_modules/n8n/node_modules/@n8n/config
COPY --from=builder /app/packages/@n8n/constants         /usr/local/lib/node_modules/n8n/node_modules/@n8n/constants
COPY --from=builder /app/packages/@n8n/errors            /usr/local/lib/node_modules/n8n/node_modules/@n8n/errors
COPY --from=builder /app/packages/@n8n/permissions       /usr/local/lib/node_modules/n8n/node_modules/@n8n/permissions
COPY --from=builder /app/packages/@n8n/di                /usr/local/lib/node_modules/n8n/node_modules/@n8n/di
COPY --from=builder /app/packages/@n8n/task-runner       /usr/local/lib/node_modules/n8n/node_modules/@n8n/task-runner
COPY --from=builder /app/packages/@n8n/api-types         /usr/local/lib/node_modules/n8n/node_modules/@n8n/api-types
COPY --from=builder /app/packages/@n8n/utils             /usr/local/lib/node_modules/n8n/node_modules/@n8n/utils
COPY --from=builder /app/packages/@n8n/imap              /usr/local/lib/node_modules/n8n/node_modules/@n8n/imap
COPY --from=builder /app/packages/@n8n/client-oauth2     /usr/local/lib/node_modules/n8n/node_modules/@n8n/client-oauth2
COPY --from=builder /app/packages/@n8n/syslog-client     /usr/local/lib/node_modules/n8n/node_modules/@n8n/syslog-client
COPY --from=builder /app/packages/@n8n/crdt              /usr/local/lib/node_modules/n8n/node_modules/@n8n/crdt
COPY --from=builder /app/packages/@n8n/extension-sdk     /usr/local/lib/node_modules/n8n/node_modules/@n8n/extension-sdk
COPY --from=builder /app/packages/@n8n/json-schema-to-zod /usr/local/lib/node_modules/n8n/node_modules/@n8n/json-schema-to-zod
COPY --from=builder /app/packages/extensions/insights    /usr/local/lib/node_modules/n8n/node_modules/@n8n/n8n-extension-insights

COPY docker/images/n8n/docker-entrypoint.sh /

RUN npm install -g npm@11.6.4 full-icu

RUN ln -s /usr/local/lib/node_modules/n8n/bin/n8n /usr/local/bin/n8n && \
    mkdir -p /home/node/.n8n && \
    chown -R node:node /home/node

RUN chmod +x /docker-entrypoint.sh

EXPOSE 5678/tcp
USER node
ENTRYPOINT ["tini", "--", "/docker-entrypoint.sh"]
LABEL org.opencontainers.image.title="n8n-custom" \
      org.opencontainers.image.description="Custom n8n with SQLite & PostgreSQL Support" \
      org.opencontainers.image.source="https://github.com/n8n-io/n8n" \
      org.opencontainers.image.url="https://n8n.io" \
      org.opencontainers.image.version=${N8N_VERSION}
