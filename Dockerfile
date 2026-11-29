# Distribution image (design §11.1). Runs the MCP server over stdio:
#   docker run -i --rm -e FILEBROWSER_URL -e FILEBROWSER_TOKEN <image>
# Use -i (stdin) and never -t: a TTY corrupts the JSON-RPC stream.
# Settings come only from environment variables; the image holds no secrets.

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# --ignore-scripts: install scripts must not run (design §2.1).
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY LICENSE NOTICE ./
USER node
ENTRYPOINT ["node", "/app/dist/index.js"]
