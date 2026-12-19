FROM node:24-bookworm-slim
WORKDIR /mobile
RUN chown node:node /mobile
USER node
COPY --chown=node:node package.json package-lock.json .npmrc ./
RUN npm ci --no-audit --no-fund
COPY --chown=node:node . .
ENV BOGA_METRO_LOCATION=atlas BOGA_METRO_PORT=8081
CMD ["node", "scripts/preview-server.cjs"]
