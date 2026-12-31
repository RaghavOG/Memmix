# Memmix knowledge server. Build from the repository root:
#   docker build -f deploy/knowledge/Dockerfile -t memmix-knowledge .
FROM node:24-slim AS build
WORKDIR /app
COPY . .
RUN corepack enable \
 && pnpm install --frozen-lockfile --filter "memmix..." \
 && pnpm build:packages

FROM node:24-slim
WORKDIR /app
COPY --from=build /app /app
RUN mkdir /data && chown node:node /data
USER node
ENV MEMMIX_HOME=/data
VOLUME /data
EXPOSE 4546
HEALTHCHECK CMD node -e "fetch('http://127.0.0.1:4546/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "packages/cli/dist/bin.js", "mcp", "--http", "--host", "0.0.0.0", "--port", "4546"]
