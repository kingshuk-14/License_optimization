FROM node:22-alpine AS build
WORKDIR /src/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend ./
# v1.5: the client report builder/renderer lives in /shared (also used by the MCP server)
COPY shared ../shared
RUN FRONTEND_OUT_DIR=dist npx vite build

FROM nginx:1.27-alpine
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/frontend/dist /usr/share/nginx/html
