# MCP server (Streamable HTTP) for Claude and SAP-side agents. Build context = repo root.
FROM node:22-alpine
WORKDIR /app
COPY mcp/package*.json ./mcp/
RUN cd mcp && npm ci --omit=dev
COPY shared ./shared
COPY mcp/src ./mcp/src
WORKDIR /app/mcp
ENV MCP_TRANSPORT=http MCP_HOST=0.0.0.0 MCP_PORT=8765 MCP_REPORT_DIR=/data/reports NODE_ENV=production
RUN mkdir -p /data/reports && chown -R node:node /data
USER node
EXPOSE 8765
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8765/healthz || exit 1
CMD ["node_modules/.bin/tsx", "src/server.ts", "--http"]
