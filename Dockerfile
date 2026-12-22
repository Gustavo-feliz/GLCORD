FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-slim
ENV NODE_ENV=production DATA_DIR=/app/data
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD ["node", "-e", "fetch('http://localhost:'+(process.env.PORT||3000)+'/api/config').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
# A pasta montada costuma chegar com dono root: acerta o dono e só então roda, sem privilégio.
CMD ["sh", "-c", "mkdir -p /app/data && chown -R node:node /app/data && exec setpriv --reuid=node --regid=node --clear-groups node --disable-warning=ExperimentalWarning dist/server/index.js"]
