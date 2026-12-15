FROM node:24-slim

# Codex CLI (signed in with a ChatGPT plan) does the corrections.
# ca-certificates: the slim image has no system CA store; Node bundles its own,
# but Codex (Rust) needs /etc/ssl/certs or every HTTPS request fails.
ARG CODEX_VERSION=0.177.4
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && npm install -g @openai/codex@${CODEX_VERSION} \
 && npm cache clean --force \
 && mkdir -p /data /codex \
 && chown node:node /data /codex

WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public

ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/data \
    CODEX_HOME=/codex \
    TZ=Europe/Berlin

USER node
EXPOSE 8080
VOLUME ["/data", "/codex"]

HEALTHCHECK --interval=60s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/index.html').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]
